# Plan: User-Initiated Tag Coin Minting (`mintTagCoin`)

## Context

Currently, tag coin deployment is **processor-driven**: when a tag gains enough usage, the ETS Core Processor enqueues a `tag-promotion` job that deploys a Clanker ERC-20 token off-chain and calls `setTagCoinAddress()` on the contract. This is complex, fragile, and removes user agency.

We're replacing this with **user-initiated, channel-relayed minting**: any user can call `channel.mintTagCoin(tagId)` to atomically deploy a Clanker token for any unminted tag. This simplifies the architecture, aligns with permissionless principles, and creates incentives for channels, creators, and minters via Clanker LP fee splits.

A prior attempt at atomic Clanker deployment (commit `58ed2ee7`) embedded it in `createTag()`, but failed because batch tagging made multi-deployment prohibitively expensive. The new approach avoids this by making minting a **separate, single-tag function**.

**Phased launch:**
- Phase 1: LP fee splits only (`rewardRecipients` in Clanker `LockerConfig`). Admin-configurable BPS values.
- Phase 2 (future): Supply allocations via `ExtensionConfig`. Teased but not shipped.

## Naming Convention

| Concept | Term |
|---------|------|
| Function | `mintTagCoin` |
| State | `TOKENIZED` |
| Actor | minter |
| Event | `TagCoinMinted` |

---

## 1. Contract Changes

### 1.1 ETSToken.sol — Core Changes

**File**: `packages/contracts/contracts/ETSToken.sol`

**New state variables** (5 slots consumed from `__gap[50]` → `__gap[45]`):

Note: 5 addresses use 5 slots. `uint16 creatorRewardBps` packs into the last address slot.

```solidity
address public clankerFactory;       // Clanker factory contract
address public clankerHook;          // Uniswap V4 hook address
address public clankerPairedToken;   // WETH address
address public clankerLocker;        // LP locker contract
address public clankerMevModule;     // MEV protection module
uint16 public creatorRewardBps;      // Creator's share of LP fees (e.g., 8000 = 80%)
```

**Single admin config setter** (reduces governance tx overhead and avoids partial-config states):

```solidity
struct ClankerConfig {
    address factory;
    address hook;
    address pairedToken;
    address locker;
    address mevModule;
    uint16 creatorRewardBps;
}

function setClankerConfig(ClankerConfig calldata _config) external onlyAdmin {
    if (_config.factory == address(0)) revert AddressCannotBeZero();
    if (_config.hook == address(0)) revert AddressCannotBeZero();
    if (_config.pairedToken == address(0)) revert AddressCannotBeZero();
    if (_config.locker == address(0)) revert AddressCannotBeZero();
    if (_config.creatorRewardBps > 10000) revert InvalidBps();

    clankerFactory = _config.factory;
    clankerHook = _config.hook;
    clankerPairedToken = _config.pairedToken;
    clankerLocker = _config.locker;
    clankerMevModule = _config.mevModule;  // Can be address(0)
    creatorRewardBps = _config.creatorRewardBps;

    emit ClankerConfigSet(_config);
}
```

This replaces 6 individual setters. Atomically sets all config, preventing partial-config window.

**New function `mintTagCoin`**:

```solidity
function mintTagCoin(
    uint256 _tagId,
    address _channel,
    address _minter
) external nonReentrant whenNotPaused returns (address coinAddress) {
    if (_msgSender() != address(ets)) revert CallerIsNotETSCore(_msgSender());
    if (_tagId == 0 || _tagId > totalTagsCreated) revert InvalidTagId(_tagId);

    Tag storage tag = tagIdToTag[_tagId];
    if (tag.coinAddress != address(0)) revert CoinAddressAlreadySet(_tagId);

    // Validate full Clanker config (not just factory)
    _assertClankerConfigured();

    IClanker.DeploymentConfig memory config = _buildDeploymentConfig(tag, _channel);
    coinAddress = IClanker(clankerFactory).deployToken(config);

    // Safety checks on returned address (ported from setTagCoinAddress)
    if (coinAddress == address(0)) revert ClankerDeploymentFailed();
    if (coinAddressToTagId[coinAddress] != 0) revert CoinAddressAlreadyUsed(coinAddress, coinAddressToTagId[coinAddress]);

    tag.coinAddress = coinAddress;
    coinAddressToTagId[coinAddress] = _tagId;

    emit TagCoinMinted(_tagId, coinAddress, _minter, tag.creator, _channel);
}

function _assertClankerConfigured() private view {
    if (clankerFactory == address(0)) revert ClankerNotConfigured();
    if (clankerHook == address(0)) revert ClankerNotConfigured();
    if (clankerPairedToken == address(0)) revert ClankerNotConfigured();
    if (clankerLocker == address(0)) revert ClankerNotConfigured();
}
```

Note: `_minter` is passed explicitly from the channel layer (`msg.sender` at the channel level) rather than using `tx.origin`, which breaks with smart wallets, account abstraction, and relay flows.

**Internal helper `_buildDeploymentConfig`**: Constructs `IClanker.DeploymentConfig`:
- Token name: `"TAG Coin: {displayVersion}"`, symbol: `"${MACHINENAME}"`
- Salt: derived from tagId
- Token admin: `getPlatformAddress()`
- Context JSON: `{"interface":"ETS","platform":"Ethereum Tag Service","messageId":"<tagId>","id":"<machineName>"}`
- Rewards: creator gets `creatorRewardBps`, channel owner gets remainder (`10000 - creatorRewardBps`). When creator == channelOwner or creator == address(0), channel gets 100%. Build single-recipient arrays for sponsor/self-owner cases (skip zero-BPS recipients for gas savings).
- Pool config: Must match `deployClankerDirectActivity.ts` encoding — includes `poolData` and `lockerData` ABI-encoded bytes, not just tick/fee values. Reference lines 207, 235, 456 of that file for exact encoding.
- Extensions: empty array (Phase 1)
- Channel owner lookup: Use `IETSChannel(_channel).channelOwner()` or equivalent view function. Do NOT use `Ownable(_channel).owner()` — the `onlyChannel` modifier in ETS Core accepts addresses via `isChannel()` which includes `CHANNEL_ADMIN_ROLE` EOAs, not just channel contracts. Must handle the case where `_channel` is an EOA gracefully.

**`setTagCoinAddress()`**: Keep `onlyEventProcessor` modifier **initially** — the processor may still have in-flight `tag_promotion` jobs during the rollout window. Change to `onlyAdmin` only AFTER the processor is decommissioned (Step 6 in deployment). Mark `@deprecated` in natspec.

**Reference**: Current deployClankerActivity.ts (`apps/ets-core-processor/src/activities/deployClankerActivity.ts`) for reward logic, token naming, and context JSON format.

### 1.2 IETSToken.sol — Interface Updates

**File**: `packages/contracts/contracts/interfaces/IETSToken.sol`

- New event: `TagCoinMinted(uint256 indexed tagId, address indexed coinAddress, address minter, address creator, address mintChannel)`
- New errors: `ClankerNotConfigured()`, `ClankerDeploymentFailed()`, `InvalidBps()`
- New config event: `ClankerConfigSet(ClankerConfig config)`
- New struct: `ClankerConfig` (factory, hook, pairedToken, locker, mevModule, creatorRewardBps)
- New function: `mintTagCoin(uint256, address, address) external returns (address)`
- New function: `setClankerConfig(ClankerConfig calldata) external`
- Deprecate `TagCoinDeployed` event and `setTagCoinAddress` in natspec

### 1.3 ETS.sol — Relay Function

**File**: `packages/contracts/contracts/ETS.sol`

Add thin passthrough with `onlyChannel` (matches existing pattern at lines 134-322):

```solidity
function mintTagCoin(uint256 _tagId, address _minter) external onlyChannel returns (address coinAddress) {
    return etsToken.mintTagCoin(_tagId, _msgSender(), _minter);
}
```

Minter address is passed explicitly from the channel (where it's `msg.sender`). This supports smart wallets, account abstraction, and relay flows — unlike `tx.origin` which breaks in those contexts.

### 1.4 ETSChannel.sol — User-Facing Function

**File**: `packages/contracts/contracts/channels/ETSChannel.sol`

```solidity
function mintTagCoin(uint256 _tagId) external whenNotPaused nonReentrant returns (address coinAddress) {
    return ets.mintTagCoin(_tagId, msg.sender);
}
```

Anyone can call. `msg.sender` is passed as the minter for attribution. No plugin hooks for minting (Phase 1). Channel earns LP fees for facilitating.

### 1.5 IETS.sol / IETSChannel.sol — Interface Updates

Add `mintTagCoin` to both interfaces.

---

## 2. Subgraph Changes

### 2.1 Schema (`apps/data-api/schema.graphql`)

Tag entity additions:
```graphql
# New fields
minter: User                    # Who called mintTagCoin (tx.origin)
mintChannel: Channel            # Channel that relayed the mint

# TagStatus enum - add TOKENIZED
# Superseded by ets-zpdc.21: TagStatus is REGISTERED | TOKENIZED.
enum TagStatus {
  PENDING
  TOKENIZED    # New canonical status for minted tags
  MINTED       # Legacy — treated same as TOKENIZED
  FAILED
}
```

### 2.2 Subgraph YAML

Add `TagCoinMinted` event handler to ETSToken data source. Keep `TagCoinDeployed` for historical events.

### 2.3 Mappings (`apps/data-api/src/mappings/ETSToken.ts`)

New handler `handleTagCoinMinted`:
- Set `coinAddress`, `status = "TOKENIZED"`, `mintedAt`, `mintTxHash`
- Set `minter` and `mintChannel` from event params
- Create `TagByCoinAddress` lookup

**Migration note**: Existing handlers (`handleTagCoinDeployed` in ETSToken.ts, `handleTokenCreated` in ClankerFactory.ts, `setTagCoinAddress` in Tag.ts) all write `status = "MINTED"`. These MUST be updated to also write `"TOKENIZED"` so all tags use the same canonical status. The `MINTED` enum value stays in the schema for backward-compat queries but is no longer written by any handler. Update all existing write sites:
- `apps/data-api/src/entities/Tag.ts` line ~201
- `apps/data-api/src/mappings/ClankerFactory.ts` line ~110

### 2.4 Entity helper (`apps/data-api/src/entities/Tag.ts`)

Extend `setTagCoinAddress()` or add new function to accept minter/mintChannel params.

---

## 3. Processor Decommissioning

### Files to modify (remove tag_promotion flow):

| File | Change |
|------|--------|
| `apps/ets-core-processor/src/processor.ts` | Remove `handleTagPromotion` function, remove from `JOB_HANDLERS` |
| `apps/ets-core-processor/src/handlers/eventListener.ts` | Remove `handleTaggingRecordCreatedEvent`, `enqueueTagPromotion`, related watchers |
| `apps/ets-core-processor/src/activities/deployClankerActivity.ts` | **Delete** |
| `apps/ets-core-processor/src/activities/deployClankerDirectActivity.ts` | **Delete** |
| `apps/ets-core-processor/src/activities/contractReadActivities.ts` | Remove `checkTagEligibility`, `getTagDeploymentData` |
| `apps/ets-core-processor/src/types/index.ts` | Remove `TagPromotionWorkflowInput`, `TagPromotionResult`, eligibility types |
| `apps/ets-core-processor/src/config/index.ts` | Remove `tagPromotionThreshold` |

**Keep intact**: Target enrichment flow, event listener infrastructure (still needed for target events).

**Queue/checkpoint cleanup**: Before deploying the updated processor:
1. Wait for all in-flight `tag_promotion` jobs to complete or fail
2. Purge remaining `tag_promotion` jobs from the Postgres `jobs` table
3. Remove the `TaggingRecordCreated` checkpoint from `CheckpointStore` (prevents stale checkpoint errors on restart)
4. Verify no `tag_promotion` entries remain: `SELECT count(*) FROM jobs WHERE type = 'tag_promotion'`

---

## 4. Test Plan

### 4.1 Contract Tests

**New file**: `packages/contracts/test/ETSToken-MintTagCoin.test.ts`
- Happy path: create tag → mint via channel → verify coinAddress, event, reward config
- Reverts: nonexistent tag, already minted, Clanker not configured, caller not ETS Core
- Admin config: all setters, BPS validation
- Reward split: normal (creator + channel), sponsor (channel 100%)
- Cross-channel: create via channel A, mint via channel B
- Any-user-can-mint: non-owner EOA calls channel.mintTagCoin

**Mock**: Deploy `MockClankerFactory` implementing `IClanker.deployToken()` → returns deterministic address.

### 4.2 Subgraph Tests (Matchstick)

Add tests for `handleTagCoinMinted` in `apps/data-api/tests/`:
- Entity fields populated correctly
- Lookup entities created
- Backward compat: `handleTagCoinDeployed` still works

### 4.3 UUPS Upgrade Tests

**New file**: `packages/contracts/test/ETSToken-Upgrade.test.ts`
- Deploy current ETSToken implementation → create some tags → upgrade to new implementation
- Verify all existing tags still readable with correct data
- Verify storage layout: no slot collisions between old and new state variables
- Verify `setClankerConfig` works via `upgradeToAndCall` reinitializer
- Verify `mintTagCoin` works on upgraded proxy
- Verify `setTagCoinAddress()` still works with `EVENT_PROCESSOR_ROLE` during transition

### 4.4 Integration Test (Anvil fork)

On Base Sepolia fork with real Clanker:
1. Deploy upgraded contracts
2. Configure Clanker addresses via `setClankerConfig`
3. Create tag, mint tag coin, verify pool exists

---

## 5. Deployment Strategy

### UUPS Upgrade Order

1. **ETSToken** — Use `upgradeToAndCall` with a reinitializer that atomically sets Clanker config via `setClankerConfig()`. This avoids a partially-configured window between upgrade and config.
2. **ETS Core** — Add `mintTagCoin` relay with `onlyChannel`
3. **ETSChannel beacon** — Add user-facing `mintTagCoin` (all proxies get it via beacon)
4. **Subgraph redeploy** — New event handlers
5. **Drain processor queue** — Wait for in-flight `tag_promotion` jobs to complete. Purge any remaining stale jobs from the Postgres queue.
6. **Processor update** — Remove tag_promotion flow, deploy to Fly.io
7. **Post-decommission** — Upgrade ETSToken again to change `setTagCoinAddress()` from `onlyEventProcessor` to `onlyAdmin` (now safe since processor is gone)

**Critical sequencing**: Steps 5-6 MUST happen before step 7. The processor still uses `setTagCoinAddress()` with `EVENT_PROCESSOR_ROLE` until it's decommissioned. Changing the modifier early would break in-flight jobs.

### Backward Compatibility

- Existing MINTED tags keep their status and coinAddress
- `TagCoinDeployed` handler stays for historical events
- `setTagCoinAddress()` stays as `onlyEventProcessor` during transition, then `onlyAdmin` after processor decommission
- No data migration needed

### Required Upgrade Tests

- Deploy old proxy state → upgrade → verify storage layout unchanged (no slot collisions)
- Verify existing tags still readable after upgrade
- Verify `mintTagCoin` works on upgraded proxy
- Test `setClankerConfig` via reinitializer in `upgradeToAndCall`

---

## 6. Key Design Decisions

| Decision | Choice | Rationale |
|----------|--------|-----------|
| Where does `deployToken()` live? | ETSToken directly | Already manages tag↔coin linkage; no helper needed |
| Channel relay pattern | channel → ETS Core → ETSToken | Matches existing architecture for all operations |
| Tokenomics configurability | Single `setClankerConfig()` admin call | Atomic config, no partial-config window; locked per-tag at mint time |
| Tag struct changes | None — minter in event only | No on-chain utility for minter field; saves storage |
| Minter attribution | Explicit `_minter` param (msg.sender at channel) | Supports smart wallets, AA, relay flows — unlike tx.origin |
| `setTagCoinAddress()` fate | Keep `onlyEventProcessor` during transition, then `onlyAdmin` | Avoids breaking in-flight processor jobs |
| Pool/locker data encoding | Match `deployClankerDirectActivity.ts` exactly | Must include ABI-encoded `poolData` and `lockerData` bytes |
| Plugin hooks for minting | None (Phase 1) | Minting is separate from tagging; can add later |
| Upgrade strategy | `upgradeToAndCall` with reinitializer | Atomically sets Clanker config during upgrade |

---

## 7. Critical Files

| File | Action |
|------|--------|
| `packages/contracts/contracts/ETSToken.sol` | Major modification — add mintTagCoin, config vars, _buildDeploymentConfig |
| `packages/contracts/contracts/interfaces/IETSToken.sol` | Add events, errors, function signatures |
| `packages/contracts/contracts/ETS.sol` | Add mintTagCoin relay |
| `packages/contracts/contracts/interfaces/IETS.sol` | Add mintTagCoin signature |
| `packages/contracts/contracts/channels/ETSChannel.sol` | Add user-facing mintTagCoin |
| `packages/contracts/contracts/channels/interfaces/IETSChannel.sol` | Add mintTagCoin signature |
| `apps/data-api/schema.graphql` | Add minter, mintChannel fields; TOKENIZED status |
| `apps/data-api/src/mappings/ETSToken.ts` | Add handleTagCoinMinted handler |
| `apps/data-api/src/entities/Tag.ts` | Extend for new mint fields |
| `apps/ets-core-processor/src/processor.ts` | Remove tag_promotion handler |
| `apps/ets-core-processor/src/handlers/eventListener.ts` | Remove tagging record event watching |
| `apps/ets-core-processor/src/activities/deployClankerActivity.ts` | **Delete** |
| `apps/ets-core-processor/src/activities/deployClankerDirectActivity.ts` | **Delete** |
