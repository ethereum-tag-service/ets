<!-- last-verified: 2026-04-29 -->
# packages/contracts — Public Interface Specification

Smart contracts and TypeScript exports for the Ethereum Tag Service protocol.

**NPM package**: `@ethereum-tag-service/contracts`

## Stability

| Interface | Stability |
|-----------|-----------|
| Package exports (ABIs, deployments) | **Stable** — consumed by all services |
| Smart contract interfaces (IETS, IETSToken, etc.) | **Stable** — on-chain, upgrade via UUPS only |
| Deployment scripts | Internal |

## Package Exports

### @ethereum-tag-service/contracts/abis

Contract ABIs extracted from compiled Hardhat artifacts.

```typescript
import { ETSCoreABI } from "@ethereum-tag-service/contracts/abis";
import { getContractABI } from "@ethereum-tag-service/contracts/abis";
```

**Exported ABIs:**

| Export | Contract |
|--------|----------|
| `ETSAccessControlsABI` | Role-based access control |
| `ETSTokenABI` | TAG token management |
| `ETSTargetABI` | Target URI registry |
| `ETSCoreABI` | Core tagging records |
| `ETSChannelABI` | Channel proxy interface |
| `ETSChannelFactoryABI` | Channel deployment factory |
| `ChannelApiPolicyPluginABI` | Channel API policy singleton |
| `IChannelApiPolicyABI` | Channel API policy interface |

**Helper Function:**

```typescript
function getContractABI(contractName: string): Abi
// Accepts: "ETSAccessControls", "accessControls", "ETSToken", "token",
//          "ETSTarget", "target", "ETS", "ETSCore", "core",
//          "ETSChannel", "channel", "ETSChannelFactory", "channelFactory",
//          "ChannelApiPolicyPlugin", "channelApiPolicyPlugin",
//          "IChannelApiPolicy", "channelApiPolicy"
// Throws: Error if unknown contract name
```

### @ethereum-tag-service/contracts/deployments

Contract addresses indexed by environment.

```typescript
import { getDeployment, getContractAddress, getContractAddresses } from "@ethereum-tag-service/contracts/deployments";
```

**Types:**

```typescript
interface ContractAddresses {
  accessControls?: string;
  token?: string;
  target?: string;
  core?: string;
  channelFactory?: string;
  channelBeacon?: string;
  channelApiPolicy?: string;
  channelApiSettlementRouter?: string;
}

interface NetworkDeployment {
  chainId: number;
  name: string;
  contracts: ContractAddresses;
}
```

**Functions:**

| Function | Signature | Description |
|----------|-----------|-------------|
| `getDeployment` | `(environmentName: string) => NetworkDeployment \| undefined` | Get full deployment by environment |
| `getContractAddress` | `(environmentName: string, contractName: keyof ContractAddresses) => string \| undefined` | Get specific contract address |
| `getContractAddresses` | `(environmentName: string) => ContractAddresses \| undefined` | Get all addresses for environment |

**Environments:**

| Environment | Chain ID | Description |
|-------------|----------|-------------|
| `local` | 31337 | Localhost (placeholder) |
| `baseSepolia` | 84532 | Base Sepolia testnet |
| `staging` | 84532 | Staging (alias for baseSepolia) |
| `production` | 8453 | Base Mainnet (not yet deployed) |

**Behavioral Contracts:**

- `deployments` interface: Input environment name → output deterministic contract address mapping (or `undefined` when missing). No side effects (read-only).
- `abis` interface: Input optional contract name via `getContractABI` → output ABI JSON arrays suitable for viem/ethers. Throws on unknown contract names.

## Deployment Scripts

| Script | Target |
|--------|--------|
| `pnpm deploy:localhost` | Local Hardhat node |
| `pnpm deploy:fork:baseSepolia` | Forked Base Sepolia |
| `pnpm deploy:fork:base` | Forked Base Mainnet |
| `pnpm deploy:baseSepolia` | Base Sepolia testnet |
| `pnpm deploy:base:staging` | Base Mainnet (staging) |
| `pnpm deploy:base:production` | Base Mainnet (production) |

## Smart Contract Interfaces

### IETS (ETS Core)

Core contract for tagging records.

**Data Structures:**

```solidity
struct TaggingRecordRawInput {
    string targetURI;      // URI being tagged
    string[] tagStrings;   // Array of hashtags (e.g., ["#Love", "#Blue"])
    string recordType;     // Arbitrary type (e.g., "bookmark")
}

struct TaggingRecord {
    uint256[] tagIds;      // Sequential TAG IDs
    uint256 targetId;      // Target being tagged
    string recordType;     // Record type identifier
    address channel;       // Channel that created record
    address tagger;        // Address that initiated tagging
}

enum TaggingAction { APPEND, REPLACE, REMOVE }
```

**Write Functions (Channel-only):**

| Function | Description |
|----------|-------------|
| `createTaggingRecord(tagIds, targetId, recordType, tagger)` | Create new tagging record; reverts `TaggingRecordAlreadyExists` if the record exists |
| `getOrCreateTagId(tag, creator)` | Get or create TAG from string |
| `createTag(tag, creator)` | Create new TAG (reverts if exists) |
| `mintTagCoin(tagId, minter)` | Mint a TAG coin (payable; `msg.value > 0` requests DevBuy when configured) |
| `applyTagsWithRawInput(rawInput, tagger, channel)` | Apply tags from raw input |
| `replaceTagsWithRawInput(rawInput, tagger, channel)` | Replace entire tag set |
| `removeTagsWithRawInput(rawInput, tagger, channel)` | Remove tags from record (payable: an envelope owes `targetDataFee`) |
| `appendTags(taggingRecordId, tagIds, tagger)` | Append tags to existing record |
| `replaceTags(taggingRecordId, tagIds, tagger)` | Replace tags in existing record |
| `removeTags(taggingRecordId, tagIds, tagger)` | Remove tags from existing record |
| `setTargetDataFee(fee)` | Admin only: set the per-input target-data fee (emits `TargetDataFeeSet`) |

Every write function that takes a `channel` argument requires it to equal `msg.sender` (the executing channel) and reverts `ChannelNotCaller` otherwise, so record lookup and record creation always resolve the same composite key.

**Protocol fee per input (every write path).** `msg.value` must equal exactly `newTagCount × taggingFee + (targetDataVersion != 0 ? targetDataFee : 0)`, where `newTagCount` counts only tags the action adds. The target-data term applies to every raw-input action (APPEND including no-ops, REPLACE, REMOVE); precomputed-ID entry points carry no envelope and pay only the tagging term. Any mismatch, including ETH sent with a no-op, reverts `WrongFeeSupplied`. Both terms accrue to the platform treasury.

Every write function that takes a tag list, including the tagger escape hatch below, reverts `DuplicateTagInInput(tagId)` when one input names the same tag twice. The check runs on derived tag IDs, so case variants of one string (`#A`, `#a`) count as duplicates. Every precomputed-ID path that adds tags (`createTaggingRecord`, `applyTagsWithCompositeKey`, `appendTags`, `replaceTags`, `replaceTagsWithCompositeKey`) reverts `InvalidTagId` for an ID that names no existing tag, including 0; the escape hatch applies the same check to all three actions. Tag ID 0 is exempt from the duplicate check, and the exemption is reachable only on the channel remove paths: raw-input remove derives 0 for unknown tag strings, and removing an unknown ID is a no-op.

**Escape Hatch (Tagger-only):**

| Function | Description |
|----------|-------------|
| `taggerModifyTags(taggingRecordId, tagIds, action)` | Direct tagger modification (bypasses channel) |

**View Functions:**

| Function | Returns |
|----------|---------|
| `computeTaggingRecordIdFromRawInput(rawInput, channel, tagger)` | Unique record ID |
| `computeTaggingFee(taggingRecordId, tagIds, action)` | Fee in wei, tag count |
| `computeTaggingFeeFromRawInput(rawInput, channel, tagger, action)` | Protocol fee in wei (tag fee plus `targetDataFee` for a non-empty envelope), new tag count |
| `getTaggingRecordFromId(id)` | Full tagging record |
| `taggingRecordExists(taggingRecordId)` | Boolean |
| `taggingFee()` | Per-tag fee in wei |
| `targetDataFee()` | Per-input fee in wei for a non-empty target-data envelope |
| `totalDue(account)` | Accrued fees for account |

**Events:**

| Event | Emitted When |
|-------|--------------|
| `TaggingRecordCreated` | New tagging record created |
| `TaggingRecordUpdated` | Record modified (append/replace/remove) |
| `TaggingFeesAccrued` | Fees sent to treasury |
| `TargetDataFeeAccrued(treasury, channel, tagger, amount)` | Non-zero target-data fee accrued to treasury for one input |
| `TargetDataFeeSet` | Target-data fee changed |
| `TaggerSelfModified` | Tagger used escape hatch |

### IETSToken (TAG Token)

TAG token management with Clanker ERC-20 integration.

**Data Structure:**

```solidity
struct Tag {
    uint256 tagId;         // Sequential ID (1, 2, 3...)
    string originalInput;  // Exact user input ("#BiTCOin")
    string displayVersion; // Canonical display ("#Bitcoin")
    string machineName;    // Normalized ("bitcoin")
    address coinAddress;   // Clanker ERC-20 (address(0) if pending)
    address creator;       // Creator address
    address channel;       // Channel that created TAG
    uint256 timestamp;     // Creation timestamp
}
```

**Write Functions:**

| Function | Caller | Description |
|----------|--------|-------------|
| `getOrCreateTagId(tag, channel, creator)` | ETS Core | Get or create TAG |
| `createTag(tag, channel, creator)` | ETS Core | Create new TAG |
| `mintTagCoin(tagId, channel, minter)` | ETS Core | Mint a TAG coin (payable; `msg.value > 0` requests DevBuy when configured) |
| `setClankerDevBuyExtension(extension)` | Admin | Set DevBuy extension address (`address(0)` disables) |
| `setTagCoinAddress(tagId, coinAddress)` | Admin | Set deployed coin address (emergency fallback) |

**View Functions:**

| Function | Returns |
|----------|---------|
| `getClankerDevBuyExtension()` | DevBuy extension address (`address(0)` when disabled) |
| `tagExistsByString(tag)` | Boolean |
| `tagExistsById(tagId)` | Boolean |
| `tagExistsByCoinAddress(coinAddress)` | Boolean |
| `getTagIdByString(tag)` | Tag ID (0 if not found) |
| `getTagByString(tag)` | Tag struct |
| `getTagById(tagId)` | Tag struct |
| `getTagByCoinAddress(coinAddress)` | Tag struct |
| `getTagCoinAddress(tagId)` | Coin address |

**Events:**

| Event | Emitted When |
|-------|--------------|
| `TagCreated` | New TAG created |
| `TagCoinDeployed` | Coin address set after Clanker deployment |
| `ClankerDevBuyExtensionSet` | DevBuy extension address updated |

**Errors:**

| Error | Thrown When |
|-------|------------|
| `ClankerDevBuyNotConfigured` | `msg.value > 0` but DevBuy extension is unset |

### DevBuy v1 (Atomic Mint)

DevBuy is the optional, payable mint path that swaps ETH for TAG during Clanker deployment. This section freezes the v1 API shape and runtime expectations.

**Payable ABI surface (frozen):**

| Function | Notes |
|----------|-------|
| `IETSChannel.createAndMintTagCoin(string)` | Payable; `msg.value > 0` requests DevBuy |
| `IETSChannel.mintTagCoin(uint256)` | Payable; `msg.value > 0` requests DevBuy |
| `IETS.mintTagCoin(uint256,address)` | Payable; forwards ETH to ETSToken |
| `IETSToken.mintTagCoin(uint256,address,address)` | Payable; forwards ETH to Clanker deploy |

**Config surface (v1):**
- `clankerDevBuyExtension` lives on `ETSToken` and is the only DevBuy config value.
- `address(0)` disables DevBuy; no separate boolean flag in v1.

**Runtime-fixed values (v1):**
- `recipient` is always `_minter`.
- `extensionBps` is always `0`.
- `pairedTokenPoolKey` uses the canonical zero placeholder while paired token is WETH.
- `pairedTokenAmountOutMinimum` is `0`.

**Out of scope for v1:**
- Exact TAG-out guarantees.
- Multi-recipient allocation.

### IETSTarget (Target Registry)

URI-to-Target mapping and immutable target-data observations.

**Data Structure:**

```solidity
struct Target {
    string targetURI;   // Unique resource identifier
    address createdBy;  // Creator address
}
```

**Write Functions:**

| Function | Description |
|----------|-------------|
| `getOrCreateTargetId(targetURI)` | Get or create target |
| `createTarget(targetURI)` | Create new target |
| `observeTargetData(targetId, tagger, channel, attributionMode, targetDataVersion, targetData)` | Publish one immutable target-data observation (ETS Core only) |

**View Functions:**

| Function | Returns |
|----------|---------|
| `computeTargetId(targetURI)` | Target ID (hash of URI) |
| `targetExistsByURI(targetURI)` | Boolean |
| `targetExistsById(targetId)` | Boolean |
| `getTargetByURI(targetURI)` | Target struct |
| `getTargetById(targetId)` | Target struct |

**Events:**

| Event | Emitted When |
|-------|--------------|
| `TargetCreated` | New target created |
| `TargetDataObserved` | Immutable target-data observation emitted with its tagging input |

### IETSChannel (Channel Proxy)

Interface for tagging channels with plugin support.

**Write Functions (Public):**

| Function | Description |
|----------|-------------|
| `getOrCreateTagIds(tags[])` | Get or create TAGs |
| `createAndMintTagCoin(tag)` | Create (if needed) and mint TAG coin (payable) |
| `mintTagCoin(tagId)` | Mint TAG coin for existing tag (payable) |
| `deposit()` | Fund the channel with ETH for protocol and plugin fees (payable) |

#### Authorized request entry points (Channel API v1)

Authorized overloads accept a signed `AuthorizedTagRequest` plus an opaque execution payload and authorization bundle. They route through `ChannelApiPolicyPlugin.validateAndConsume` for envelope checks (request hash, policy revision, signer/submitter authorization, spend caps, EIP-3009 nonce probe when applicable) before invoking the underlying tagging path. Funding may be either router-funded (`Path A`) or sponsored (`Path B`); both are observed and gated by per-channel policy.

| Function | Signature | Description |
|----------|-----------|-------------|
| `quoteAuthorizedRequest` | `(AuthorizedTagRequest request, TagExecutionPayload payload) view returns (AuthorizedTagQuote)` | Deterministic fee/size envelope quote under current channel and ETS state. Read-only — does not consume the request hash. |
| `applyTags` (authorized) | `(AuthorizedTagRequest request, TagExecutionPayload payload, AuthorizationBundle auth) payable` | Apply tags via the unified authorized Channel API path. |
| `replaceTags` (authorized) | `(AuthorizedTagRequest request, TagExecutionPayload payload, AuthorizationBundle auth) payable` | Replace tags via the unified authorized Channel API path. |
| `removeTags` (authorized) | `(AuthorizedTagRequest request, TagExecutionPayload payload, AuthorizationBundle auth) payable` | Remove tags via the unified authorized Channel API path. |

**Stability:** _Stable — consumed by Channel API service, ChannelApiSettlementRouter, ets-cli, and future SDK consumers._ The request struct (`AuthorizedTagRequest`), payload struct (`TagExecutionPayload`), authorization bundle (`AuthorizationBundle`), and quote struct (`AuthorizedTagQuote`) are part of this stable surface. The `applyTagsAuthorized` / `replaceTagsAuthorized` / `removeTagsAuthorized` naming used in earlier drafts is **deprecated and not exported** — the shipped surface uses Solidity overloads of `applyTags` / `replaceTags` / `removeTags`.

**Legacy cutover:** The raw-input direct-call overloads (`applyTags(rawInput[])`, `replaceTags(rawInput[])`, `removeTags(rawInput[])`) and owner relay/best-effort functions (`applyTagsFor*`) are removed from the deployable `ETSChannel` ABI. Direct self-writes use the unified entry points with `IMPLICIT_SELF` attribution and an empty authorization bundle.

**Reverts (typed errors, all defined on `IETSChannel`):**

- Request shape: `UnsupportedRequestVersion`, `UnsupportedDelegationVersion`, `InvalidAction`, `InvalidAttributionModeClaim`
- Request binding: `RequestChannelMismatch`, `RequestActionMismatch`, `RequestChainIdMismatch`, `RequestExpired`, `InputsHashMismatch`
- Fee guard: `RequestFeeCeilingExceeded`, `InsufficientFunds`
- Authorization: `SignatureInvalid`, `SubmitterNotAuthorized`, `SubmitterExpired`, `SubmitterEmergencyDisabled`, `SignerNotAuthorized`, `SignerExpired`
- Delegation: `DelegationInvalid`, `DelegationExpired`, `DelegationEpochMismatch`
- Policy plumbing: `ChannelApiPolicyNotConfigured`, `ChannelApiPolicyCannotBeZero`
- Channel profile: `ChannelUrlTooLong(length, maxLength)`, `ChannelDescriptionTooLong(length, maxLength)`

The policy plugin layer (`IChannelApiPolicy`) may also raise its own typed errors (e.g. `UnauthorizedCaller`, `AuthorizationAlreadyUsed`, spend-cap exceeded) which surface to callers via `validateAndConsume`. See `IChannelApiPolicy.sol` for the full list.

ETS core enforces the Provenance Floor on all three authorized entry points, in both `quoteAuthorizedRequest` and the write: `applyTags` onto an existing record, `replaceTags`, and `removeTags` revert with `ProvenanceFloorViolated` (defined on `IETS`) when the request's attribution mode is weaker than the record's stored mode. Creating a new record has no floor to meet.

**Write Functions (Owner-only):**

| Function | Description |
|----------|-------------|
| `pause()` / `unpause()` | Pause/unpause channel |
| `changeOwner(newOwner)` | Transfer ownership |
| `withdrawETH(to, amount)` | Withdraw channel balance |
| `setChannelProfile(channelUrl, channelDescription)` | Set the channel URL and description together |

**Channel profile (ETSChannel `VERSION` 0.1.0):** a channel stores a URL and a description. `setChannelProfile` is callable only by the channel owner, including while the channel is paused. It replaces both values and emits one `ChannelProfileSet(string channelUrl, string channelDescription)` event carrying both. Lengths are counted in bytes: the URL is at most 200 (`MAX_CHANNEL_URL_BYTES`), the description at most 160 (`MAX_CHANNEL_DESCRIPTION_BYTES`). An empty string clears a value. The URL format is not validated onchain. A new channel starts with both values empty; `initialize` and `ETSChannelFactory.addChannel` do not take them.

The two getters and the setter are part of `IETSChannel`, so `type(IETSChannel).interfaceId` (`IID_IETSCHANNEL`) changed from `0x0d5a0160` to `0x1f519a5d` with this version. No ETS contract checks that id against a channel.

**Plugin Management (Owner-only):**

| Function | Description |
|----------|-------------|
| `installPlugin(plugin, hookType)` | Install plugin |
| `removePlugin(plugin)` | Remove plugin |
| `reorderPlugins(hookType, newOrder[])` | Reorder plugins |
| `setPluginsEnabled(enabled)` | Enable/disable all plugins |
| `setPluginConfig(plugin, config)` | Set plugin config |

**View Functions:**

| Function | Returns |
|----------|---------|
| `computeTaggingFee(rawInput, action)` | Protocol fee, plugin fee, total fee |
| `isPaused()` | Boolean |
| `getOwner()` | Owner address |
| `getChannelName()` | Channel name |
| `getChannelUrl()` | Channel URL; empty when not set |
| `getChannelDescription()` | Channel description; empty when not set |
| `getInstalledPlugins(hookType)` | Plugin addresses |
| `isPluginInstalled(plugin)` | Boolean |
| `pluginsEnabled()` | Boolean |

**Hook Types:**

| Type | Purpose |
|------|---------|
| `ACCESS_GATE` | Access control (deny/allow) |
| `FEE` | Additional fee calculation |
| `BEFORE` | Pre-action hook |
| `AFTER` | Post-action hook |

### IETSAccessControls (Access Control)

Role-based access control and channel registry.

**Roles:**

| Role | Purpose |
|------|---------|
| `DEFAULT_ADMIN_ROLE` | Full admin access |
| `CHANNEL_ADMIN_ROLE` | Channel administration |
| `SMART_CONTRACT_ROLE` | Contract-level access |
| `CHANNEL_FACTORY_ROLE` | Channel deployment |

**Write Functions (Admin-only):**

| Function | Description |
|----------|-------------|
| `setPlatform(platform)` | Set platform address |
| `registerChannel(channel, name, owner, creator)` | Register channel |
| `toggleChannelLock(channel)` | Pause/unpause channel |
| `setRoleAdmin(role, adminRole)` | Set role admin; the admins of `CHANNEL_FACTORY_ROLE` and `DEFAULT_ADMIN_ROLE` are locked to `DEFAULT_ADMIN_ROLE` (reverts `RoleAdminLocked`) |

**View Functions:**

| Function | Returns |
|----------|---------|
| `isAdmin(addr)` | Has DEFAULT_ADMIN_ROLE |
| `isChannel(addr)` | Is registered channel |
| `isChannelAndNotPaused(addr)` | Active channel |
| `isChannelByOwner(addr)` | Owns a channel |
| `getChannelAddressFromName(name)` | Channel address |
| `getChannelNameFromAddress(address)` | Channel name |
| `getPlatformAddress()` | Platform treasury |

## Dependencies

- Depends on Hardhat artifact outputs under `packages/contracts/artifacts/**` (ABI source of truth).
- Consumed by: `packages/ets-cli`, `packages/config`, and app services.

## Changed By

Update this spec when modifying:
- `contracts/interfaces/I*.sol` — contract interface changes
- `src/abis.ts` and `src/abi-data/` — ABI export additions/removals
- `src/deployments/` — new environments or address changes
- `ignition/modules/` — deployment module changes
