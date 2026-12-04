# T4AG — Mint + Pre-Purchase PRD

**Date**: 2026-03-30
**Status**: Research / Design / Base Sepolia Phase 1 Validated
**Context**: Designing the mint form UX for t4.ag (Tag Coin Minter)

## Design Reference

- Screenshots below are kept outside this repository.
- ENS registration page: `ens-register-t4ag.png`
- ENS homepage: `ens-home.png`
- ENS search states: `ens-search-t.png`, `ens-search-app.png`, `ens-search-t4ag.png`
- ENS profile page: `ens-profile-app.png`
- Design direction doc: `docs/plans/T4AG-DESIGN-DIRECTION.md`

## User Flow

1. User lands on t4.ag → hero page with centered search bar
2. Types a tag name → typeahead dropdown shows status (available / minted / too short / invalid)
3. Clicks an available tag → navigates to `/tag/[name]/mint`
4. **Mint form** (this PRD) — user configures and executes the mint
5. Success screen → trophy moment

## The Idea: Mint + Pre-Purchase

Inspired by the ENS registration form (which has +/- buttons for years of registration), the t4.ag mint form would let users **pre-purchase TAG coins** of the tag they are about to mint.

### UX Concept

- +/- buttons to increase/decrease a **target estimated TAG output** in client-defined increments
- Minimum: 0 (mint only, no purchase)
- Increment size is a UI concern, not a contract concern; examples could range from 25k to 1M+ TAG depending on quote usability
- Show estimated cost in ETH based on initial pool pricing
- Make clear that TAG output is an estimate shown by the client; on-chain execution remains ETH-in, not exact-TAG-out
- Single "Mint" or "Mint & Buy" CTA depending on whether amount > 0
- Price breakdown similar to ENS: coin cost, network fee, estimated total

### What Happens When a TAG Coin is Minted (Current Architecture)

1. User calls `ETSChannel.mintTagCoin(tagId)` — relays to `ETS.mintTagCoin()` → `ETSToken.mintTagCoin()`
2. `ETSToken` builds a `DeploymentConfig` and calls `ClankerFactory.deployToken()`
3. Clanker deploys an ERC-20 token and creates a **Uniswap V4 LP pool** (TAG/WETH pair)
4. Pool is initialized with dynamic fees via Clanker hook
5. Liquidity is locked in the Clanker locker contract
6. LP fee rewards are distributed: Creator 20%, Minter 20%, Channel 20%, Protocol 40%
7. Token is immediately tradeable on Uniswap V4 after deployment

### Key Contracts

| Contract | Role |
|----------|------|
| `ETSChannel` | User-facing entry point, calls ETS core |
| `ETS` (core) | Orchestrates mint flow |
| `ETSToken` | Builds DeploymentConfig, calls Clanker, stores coin address |
| `ClankerFactory` | Deploys ERC-20 + creates Uniswap V4 pool |
| Uniswap V4 Universal Router | Post-mint trading (WETH → TAG swaps) |

### Clanker Addresses (Base Sepolia)

- Factory: `0xE85A59c628F7d27878ACeB4bf3b35733630083a9`
- Hook: `0xE63b0A59100698f379F9B577441A561bAf9828cc`
- Locker: `0x824bB048a5EC6e06a09aEd115E9eEA4618DC2c8f`
- MEV Module: `0x71DB365E93e170ba3B053339A917c11024e7a9d4`

### Pool Parameters

- Paired token: WETH (`0x4200000000000000000000000000000000000006`)
- Fee: Dynamic (`0x800000`)
- Tick spacing: 200
- Liquidity range: -230400 to -120000 (~$27K to ~$1.5B market cap)
- Base fee: 1%, Max LP fee: 5%

## Problem: Atomic Mint + Buy is Not Currently Possible

The pool doesn't exist until the `mintTagCoin()` transaction completes. You can't swap tokens in a pool that hasn't been created yet. This means mint and buy are **two separate transactions** today.

## Solution Options

### Option A: Custom Wrapper Contract

A new contract that executes both operations in a single transaction:

1. Receives WETH from the user
2. Calls `channel.mintTagCoin(tagId)` → deploys coin + pool
3. Immediately calls Universal Router to swap WETH → TAG
4. Sends TAG tokens back to user

**Pros**: True atomic execution, one tx, one gas approval
**Cons**: Needs new contract deployed, ETSToken must allow wrapper as caller, complex gas estimation, new attack surface

### Option B: Smart Account Bundler (ERC-4337)

Use account abstraction to bundle two calls into one user operation:

1. UserOp 1: `channel.mintTagCoin(tagId)`
2. UserOp 2: `universalRouter.execute(swapCommands)`

**Pros**: No new contracts needed, uses existing infrastructure
**Cons**: Requires smart account wallet, not all users have one, adds wallet UX complexity

### Option C: Sequential with UX Sugar

Keep it as two transactions but make the UX seamless:

1. User configures amount on mint form
2. Clicks "Mint & Buy"
3. Tx 1: Mint (user signs)
4. App waits for confirmation, auto-prepares Tx 2
5. Tx 2: Swap (user signs)
6. Trophy screen shows combined result

**Pros**: No contract changes, works today, simple
**Cons**: Two wallet popups, user could bail after mint, small MEV window between txs

### Option D: Clanker ExtensionConfig (Future)

The Clanker `DeploymentConfig` struct has an `ExtensionConfig[]` array that is currently empty ("teased but not shipped"). This could eventually support initial token allocations at deploy time.

**Pros**: Cleanest solution, truly atomic, supported by protocol
**Cons**: Doesn't exist yet, depends on Clanker team roadmap

### Option E: Mint-Only (Simplest)

Don't offer pre-purchase at all. The mint form only mints. Users buy separately on Uniswap if they want tokens.

**Pros**: Simplest, no contract risk, matches current architecture
**Cons**: Misses the UX opportunity, less sticky, users must navigate to Uniswap

## Critical Finding: Clanker MEV Protection

**Source**: https://clanker.gitbook.io/clanker-documentation/references/core-contracts/v4/mev-modules

### Same-Block Buy is Blocked

**`ClankerMev2BlockDelay`** prevents swaps on newly deployed pools for **2 blocks** after deployment. This kills Options A and B:

- A wrapper contract cannot mint + swap in one tx — the swap will revert
- A bundler cannot execute both in the same block
- Even after 2 blocks, `ClankerMevDescendingFees` starts LP fees at up to **80%**, decaying parabolically over ~2 minutes

### MEV Modules Summary

| Module | Protection | Duration |
|--------|-----------|----------|
| `ClankerMev2BlockDelay` | Blocks all swaps for 2 blocks post-deploy | ~4-8 seconds |
| `ClankerMevDescendingFees` | Starting fee up to 80%, decays to normal | Up to 2 minutes |
| `ClankerSniperAuctionV2` | Auction + fee descent combo | Until auction ends |

All MEV modules self-disable or expire after 2 minutes. Liquidity adds are also restricted during MEV module operation.

## Critical Finding: Clanker Extensions ARE the Path

**Source**: https://clanker.gitbook.io/clanker-documentation/references/core-contracts/v4/extensions

### Extensions Can Allocate Supply at Deployment

Clanker extensions can request **up to 90% of total token supply** during deployment. The allocation is subtracted from initial pool liquidity.

```solidity
struct ExtensionConfig {
    address extension;    // must be factory-allowlisted
    uint256 msgValue;     // ETH sent to extension
    uint16 extensionBps;  // token supply portion (basis points)
    bytes extensionData;  // extension-specific data
}
```

### What Extensions Can Do

- Receive a portion of the token supply atomically at deployment
- Receive ETH via `msg.value`
- Perform actions on the deployed pool
- Examples from docs: "adding unlocked liquidity to the pool, distributing tokens, and making swaps on the deployed pool"

### Constraints

- Extension addresses **must be allowlisted by the Clanker team**
- Sum of all extension `msgValue` must equal total `msg.value` passed to `deployToken()`
- Clanker team reserves removal rights

### Implication for T4AG

A custom **ETS Minter Extension** could:
1. Be deployed and allowlisted by Clanker
2. Accept `extensionBps` (e.g., 500 = 5% of supply) + ETH from the minter
3. Atomically distribute tokens to the minter's address at deployment time
4. All within a single `mintTagCoin()` transaction

This would make pre-purchase truly atomic — no MEV risk, no second transaction, no 2-block delay. The minter gets tokens as part of the deploy.

## Updated Feasibility Assessment

| Option | Feasible? | Notes |
|--------|-----------|-------|
| A: Wrapper contract | **NO** | Blocked by ClankerMev2BlockDelay |
| B: Smart account bundler | **NO** | Same-block restriction applies |
| C: Sequential (2 txs) | **YES, with caveats** | Must wait 2+ blocks, high fees for ~2 min |
| D: Clanker Extension | **YES — preferred path** | Atomic, clean, but requires per-chain factory enablement / verification |
| E: Mint-only | **YES** | Simplest, always works |

## Revised Option F: Use `ClankerUniv4EthDevBuy` Extension (Recommended)

**Source**: https://clanker.gitbook.io/clanker-documentation/references/core-contracts/v4/extensions/clankeruniv4ethdevbuy

### `ClankerUniv4EthDevBuy` Already Exists

Clanker ships a **ready-made extension** for exactly this use case. It performs an ETH→token swap atomically during deployment, **before** the MEV module activates.

**How it works:**
1. Extension receives ETH via `msgValue` in `ExtensionConfig`
2. If paired token is WETH: swaps ETH → WETH → deployed token via the new pool
3. If paired token is not WETH: swaps ETH → WETH → paired token → deployed token
4. Tokens are sent to the specified `recipient` address
5. All happens inside `deployToken()` — single transaction, before MEV lock

**Extension data struct:**
```solidity
struct Univ4EthDevBuyExtensionData {
    PoolKey pairedTokenPoolKey;           // WETH<>paired token pool key
    uint128 pairedTokenAmountOutMinimum;  // slippage protection
    address recipient;                    // who receives the tokens
}
```

**Key detail**: Uses full `PoolKey` (not PoolID) — includes currency0, currency1, fee, tickSpacing, hooks.

**No custom extension needed** — we use Clanker's existing `ClankerUniv4EthDevBuy`. Base Sepolia phase 1 proved the current v4.0.0 factory path already executes it successfully; Base Mainnet still needs separate verification.

### Integration Path for ETS

1. **Make `mintTagCoin()` payable** — user sends ETH with the mint call
2. **Populate `ExtensionConfig[]`** in `ETSToken._buildDeploymentConfig()`:
   - `extension`: `ClankerUniv4EthDevBuy` address
   - `msgValue`: ETH amount the user wants to spend on tokens
   - `extensionBps`: 0 (DevBuy swaps from pool, doesn't take supply allocation)
   - `extensionData`: ABI-encoded `Univ4EthDevBuyExtensionData` with recipient = minter address
3. **Forward ETH** through the call chain: `ETSChannel → ETS → ETSToken → ClankerFactory`
4. Clanker deploys token, creates pool, runs DevBuy extension, then activates MEV module

### What This Means

- **No new contracts to write or audit** (just use Clanker's existing extension)
- **Base Sepolia is not blocked on Clanker coordination** — live direct-factory validation passed on 2026-03-30 against the current v4.0.0 factory path ETS uses
- **Truly atomic** — one tx, minter gets tokens before MEV lock activates
- **ETS changes are moderate** — make mint path payable, build extension config, forward ETH
- **Base Mainnet still needs separate verification** before assuming parity with Base Sepolia

## Codex Analysis (gpt-5.3-codex)

### Feasibility Confirmation

| Option | Codex Assessment |
|--------|-----------------|
| A: Wrapper | **Not feasible** — MEV 2-block lock + minter attribution bug (msg.sender = wrapper) |
| B: Bundler | **Not feasible** — same-block restriction applies to UserOps |
| C: Sequential | **Feasible today** — lowest risk, 2 sigs, wait 2+ blocks |
| D/F: Extension | **Best path** — `ClankerUniv4EthDevBuy` exists, runs before MEV module |
| E: Mint-only | **Trivially feasible** — weakest UX |

### Key Technical Details from Codex

- **Mint gas cost**: 4,386,886 gas observed on Base Sepolia (~$1-2)
- **Initial pool price**: ~9.87e-11 ETH/TAG → **~10.1 billion TAG per ETH**
  - 25,000 TAG ≈ 0.0000025 ETH (essentially free at launch prices)
  - Upper range (-120000 tick): ~6.15e-6 ETH/TAG
- **Correction**: "Pool doesn't exist until tx completes" was wrong. Within one EVM tx, later calls CAN use earlier state. The real blocker is the MEV module, not pool existence.
- **Clanker factory execution order**: extensions run first, then `initializeMevModule` — confirmed by Clanker source code
- **Alternative paths considered**: Permit2 (helps Option C UX, not atomicity), CREATE2 precompute (UI optimization only), custom MEV module (too invasive)

## Base Sepolia Phase 1 Validation (2026-03-30)

### Scope

- Validate only the live Clanker v4.0.0 factory path on Base Sepolia
- Use `ClankerFactory.deployToken()` directly with `ClankerUniv4EthDevBuy`
- Use `ETS_DEPLOYER_KEY` as the sender
- Do **not** route through ETS contracts yet

### Result

- **Tx**: `0xe43381075cd864fc914a3b5db26006d5c5e7f66abab04d29e68d16e6122d9d7d`
- **Block**: `39566237`
- **Gas used**: `4,557,376`
- **Token**: `0x8715eF2f65cc9A6d749509f34391B44CFed9C820`
- **Name / Symbol**: `ETS DevBuy P1 MNDM32EG` / `EDDM32EG`
- **Extension**: `0x691f97752E91feAcD7933F32a1FEdCeDae7bB59c`
- `TokenCreated.extensions` contained exactly the DevBuy extension
- `TokenCreated.extensionsSupply = 0`
- `EthDevBuy` emitted successfully for recipient `0x79ad5B204d8050A762925C093e90214AB8aCc262`
- **ETH spent in DevBuy**: `0.001`
- **Tokens bought**: `10,008,494.800605623569042673`
- Recipient `balanceOf` matched the `EthDevBuy.tokenAmount`
- `TokenCreated.poolHook`, `pairedToken`, `locker`, and `mevModule` all matched the Base Sepolia v4 config

### What This Proves

- On Base Sepolia, `ClankerUniv4EthDevBuy` is not just deployed; it is executable on the current v4.0.0 factory used by ETS
- The extension runs successfully during deployment and delivers bought tokens to the recipient atomically
- No additional Clanker coordination is required for **Base Sepolia** phase 1
- This does **not** validate the ETS mint path yet; it validates the underlying Clanker extension path only

### Important Nuance: v4.1.0 Allowlist vs v4.0.0 Factory Enablement

- The v4.1.0 `ClankerPoolExtensionAllowlist` is a separate contract and is **not** the gating mechanism for the current v4.0.0 factory path ETS uses today
- The Base Sepolia v4.0.0 factory at `0xE85A59c628F7d27878ACeB4bf3b35733630083a9` accepted and executed the DevBuy extension in a live transaction
- Base Mainnet still needs separate verification before assuming the same operational status

## ETS DevBuy Validation (Fork, Base Sepolia) (2026-03-30)

Fork context: Anvil fork of Base Sepolia at block `39571227` with ETSToken/ETS/ETSChannel upgraded and DevBuy extension set.

Mint-only + DevBuy flows (all via ETSChannel):

- `mintTagCoin` mint-only:
- Tx `0x95eb7c5f022a547ce434608711f49524a1b1c220a42f3a2fe212b0d4fe9f0b34`
- Block `39571248`
- Gas used `4,490,582`
- `TokenCreated.extensions = []`

- `mintTagCoin` + DevBuy:
- Tx `0xd574fbb47974fd2ffcd182b08a8dd6acd62a26d303ed1f0f711d506f40525664`
- Block `39571250`
- Gas used `5,009,606`
- `TokenCreated.extensions` included `0x691f97752E91feAcD7933F32a1FEdCeDae7bB59c`
- DevBuy log topic `0x74dba82203a486f524dc5d1931f82939c29eee6baf03b53fef9dc5a3031f9f3d`
- DevBuy log data `0x00000000000000000000000000000000000000000000000000038d7ea4c68000000000000000000000000000000000000000000000084761971e50b6e7fb4cf1`
- Minter balance after DevBuy `10008494800605623569042673` (token units)

- `createAndMintTagCoin` mint-only:
- Tx `0x932a0dacd246c7751ceb18a8947570d8ff625c484525c563390b5d958d90708e`
- Block `39571251`
- Gas used `4,766,672`
- `TokenCreated.extensions = []`

- `createAndMintTagCoin` + DevBuy:
- Tx `0x294f6efcc629d8929f3d100df5305abd474706f94bf584952e043e137414b19c`
- Block `39571252`
- Gas used `5,243,414`
- `TokenCreated.extensions` included `0x691f97752E91feAcD7933F32a1FEdCeDae7bB59c`
- DevBuy log topic `0x74dba82203a486f524dc5d1931f82939c29eee6baf03b53fef9dc5a3031f9f3d`
- DevBuy log data `0x00000000000000000000000000000000000000000000000000038d7ea4c68000000000000000000000000000000000000000000000084761971e50b6e7fb4cf1`
- Minter balance after DevBuy `10008494800605623569042673` (token units)

Gas comparison: DevBuy mints (5.01M, 5.24M) align with the PRD estimate (5-5.5M).

## ETS DevBuy Validation (Live Base Sepolia) (Pending)

Live validation is blocked: `ETSToken` at `0xaa450081c2243961FA51326aea8DEA3A385a92F1` does not yet expose `getClankerDevBuyExtension()` (reverts), so the live deployment appears not upgraded to the DevBuy-capable implementation. Upgrade ETSToken/ETS/ETSChannel on Base Sepolia before running the live mint.

## Open Questions

1. **Is the ticker always "TAG"?** — Or is it `TAG #tagname`? Check token naming in `ETSToken.mintTagCoin()`.
2. **Quantity selector step size** — This should be chosen in the client based on quote usability. At current launch pricing, 25K TAG is probably too small; larger or dynamic increments are more realistic.
3. **Slippage / quote communication** — For WETH-paired pools, the extension ignores `pairedTokenAmountOutMinimum`; the final WETH→TAG swap uses Clanker’s internal logic. The UI should frame TAG output as estimated, not guaranteed.
4. **PoolKey for WETH** — Resolved for Base Sepolia: a zeroed placeholder `pairedTokenPoolKey` worked because the paired token is already WETH. We should still decide whether to encode a canonical placeholder in ETS for readability.

## Launch Caveats (v1)

- **ETH-in only, estimated TAG-out.** The contract path accepts ETH and the client shows an estimated TAG output; exact TAG-out is not guaranteed in v1.
- **DevBuy is opt-in by payment.** `msg.value > 0` requests DevBuy and will revert if `clankerDevBuyExtension` is unset.
- **Per-chain verification required.** Base Sepolia validation does not imply Base Mainnet readiness; confirm the DevBuy extension is allowlisted and executable on mainnet before launch.

## Critical Path & Phased Delivery

### Phase 1: Ship Mint-Only UI (Now)
- Wireframe and build the mint form with mint-only CTA
- No contract changes needed
- Design the form layout to accommodate future pre-purchase UX (the +/- selector area can be added later)

### Phase 2: ETS Contract Upgrade (Next)
- Base Sepolia is **not** blocked on Clanker coordination based on the completed phase 1 direct-factory proof
- Make mint path payable across all 3 layers (ETSChannel → ETS → ETSToken)
- Build extension config in `_buildDeploymentConfig()` when `msg.value > 0`
- Encode `Univ4EthDevBuyExtensionData` with `recipient = _minter`
- Forward ETH: `deployToken{value: msg.value}(config)`
- Update interfaces, tests, deploy via UUPS upgrade
- Validate the same flow through ETS on Base Sepolia after the upgrade lands

### Phase 3: Atomic Mint + Buy (When Phase 2 Completes)
- Enable pre-purchase in the UI (+/- estimated TAG selector, ETH quote, price breakdown)
- Single tx: user sends ETH → mint + DevBuy → user receives TAG coins
- Trophy screen shows: "You minted #tag AND hold X TAG coins"

### Phase 4: Mainnet Readiness
- Re-verify `ClankerUniv4EthDevBuy` operational status on Base Mainnet
- If Base Mainnet is gated differently, coordinate with Clanker before launch
- Do not assume Base Sepolia status automatically carries over to production

### Fallback: Option C (If Extension Path Stalls)
- Sequential 2-tx flow: mint first, swap after 2-block delay
- Higher UX friction but no external dependencies
- Can be built with the same payable mint path from Phase 3

## Implementation Planning Assessment

### Is the Current PRD Enough to Create a Beads Epic?

**Not as originally written.** The earlier PRD had the right direction, but it was still missing enough implementation detail that the first child beads would have turned into discovery tasks.

**With the additions below, yes** — this PRD should now be sufficient to create:
- one epic for "ETS atomic mint + dev-buy support"
- a small set of contract, config, testing, and deployment child beads

### Why More Planning Was Needed

- The original plan did not enumerate all contract ABI surfaces that change when mint becomes payable
- It did not specify what should be configurable on-chain vs derived at runtime
- It did not define the expected behavior when ETH is sent but DevBuy is not configured
- It did not cover upgrade/configure scripts, parameter validation, or fork/live verification updates
- It did not separate Base Sepolia readiness from Base Mainnet readiness

## ETS Contract Implementation Plan

### Recommended v1 Design Decisions

1. **Mint remains permissionless.** `mintTagCoin()` and `createAndMintTagCoin()` stay permissionless; they simply become `payable`.
2. **ETH is optional.** `msg.value == 0` continues to mean mint-only.
3. **DevBuy is opt-in by payment.** `msg.value > 0` means the caller is requesting DevBuy during mint.
4. **Recipient is always the minter.** Do not make recipient configurable in v1; derive it from `_minter`.
5. **Extension supply allocation stays zero.** `extensionBps = 0` for DevBuy.
6. **No custom routing config in v1.** ETS currently uses WETH as the paired token on Base chains, so `pairedTokenPoolKey` can remain a canonical zeroed placeholder and `pairedTokenAmountOutMinimum` can remain `0`.
7. **Fail closed when ETH is sent but DevBuy is unavailable.** If `msg.value > 0` and DevBuy is not configured, revert. Do not silently mint without the buy.
8. **Keep Clanker pool config separate from DevBuy config.** Do not overload the existing `ClankerConfig` struct used for the mint-tag-coin upgrade. Add a separate config surface for DevBuy.
9. **Quantity-first UX lives in the client.** If the product wants a TAG-quantity selector, the client should convert that target into an ETH estimate. The contract path remains ETH-in and does not guarantee exact TAG-out in v1.

### Configurable Surfaces

#### On-chain Config

- `clankerDevBuyExtension`: address of `ClankerUniv4EthDevBuy`
- No separate `devBuyEnabled` flag in v1; `clankerDevBuyExtension != address(0)` is the enablement check
- Behavior when `msg.value > 0` and DevBuy is unavailable: explicit revert path

#### Runtime-Derived Values

- `recipient`: always `_minter`
- `msgValue`: always `msg.value`
- `extensionBps`: always `0`
- `pairedTokenPoolKey`: zeroed placeholder while `clankerPairedToken == WETH`
- `pairedTokenAmountOutMinimum`: `0` in v1

#### Per-Chain / Deployment Config

- Base Sepolia DevBuy extension address
- Base Mainnet DevBuy extension address
- Upgrade manifest / ignition parameter entries for the DevBuy extension
- Configure script support for setting the extension after upgrade

### Required Contract/API Changes

#### Contracts

1. **`ETSChannel.sol`**
   - Make `createAndMintTagCoin(string)` payable
   - Make `mintTagCoin(uint256)` payable
   - Forward `msg.value` to `ETS`

2. **`ETS.sol`**
   - Make `mintTagCoin(uint256,address)` payable
   - Forward `msg.value` to `ETSToken`

3. **`ETSToken.sol`**
   - Make `mintTagCoin(uint256,address,address)` payable
   - Add DevBuy config storage and admin setter
   - Build `ExtensionConfig[]` when `msg.value > 0`
   - Call `deployToken{value: msg.value}(deploymentConfig)`
   - Revert when ETH is sent but DevBuy is not configured

#### Interfaces / ABI Surfaces

1. **`IETSChannel.sol`**
   - `createAndMintTagCoin` becomes payable
   - `mintTagCoin` becomes payable

2. **`IETS.sol`**
   - `mintTagCoin` becomes payable

3. **`IETSToken.sol`**
   - `mintTagCoin` becomes payable
   - Add DevBuy config setter/getter declarations
   - Add event(s) for DevBuy config updates
   - Add custom error(s) for `msg.value > 0` but DevBuy unavailable / invalid

#### Test Helper Contracts

- `MockMinterWallet.sol` should gain a payable forwarding path if we want smart-wallet mint coverage with ETH
- `ETSChannelUpgradeTest.sol` interface stubs should be updated to match payable signatures

### Recommended On-Chain Config Shape

To keep the upgrade small and avoid modifying the existing `ClankerConfig` ABI shape:

```solidity
address public clankerDevBuyExtension;
```

Recommended admin surface:

```solidity
function setClankerDevBuyExtension(address _extension) external onlyAdmin;
function getClankerDevBuyExtension() external view returns (address);
event ClankerDevBuyExtensionSet(address extension);
error ClankerDevBuyNotConfigured();
```

This is deliberately narrow:
- enough for Base Sepolia and Base Mainnet WETH-paired deployments
- zero address cleanly disables DevBuy without a second boolean
- does not break the existing `ClankerConfig` upgrade flow
- leaves room for a later v2 config if ETS ever supports non-WETH paired routes

### Deployment / Upgrade / Configuration Surfaces

1. **Ignition module**
   - `packages/contracts/ignition/modules/ETSTokenMintUpgrade.ts`
   - add `clankerDevBuyExtension` parameter
   - initialize/set DevBuy config during upgrade

2. **Upgrade manifest**
   - `packages/contracts/scripts/deployment/upgrade-manifests/mint-tag-coin.ts`
   - either extend or create a new manifest specifically for DevBuy support
   - verify both `clankerFactory` and `clankerDevBuyExtension`

3. **Upgrade parameter validation**
   - `packages/contracts/scripts/deployment/validate-upgrade-params.ts`
   - validate non-zero extension address where required

4. **Post-deploy configuration**
   - `packages/contracts/scripts/deployment/configure-ets.ts`
   - set DevBuy extension on supported chains

5. **Chain config**
   - `packages/contracts/config/clanker.ts`
   - extend the chain config with DevBuy extension addresses

6. **Runbooks / docs**
   - deployment and upgrade docs must mention the new config surface and validation steps

### Testing Plan

#### Unit / Contract Tests

Update and extend:
- `packages/contracts/test/ETSToken-MintTagCoin.test.ts`
- `packages/contracts/test/ETSToken.test.ts`
- `packages/contracts/test/ETSChannel.test.ts`
- `packages/contracts/test/ETSToken-Upgrade.test.ts`
- `packages/contracts/test/ETSChannelBeaconUpgrade.test.ts`

Must cover:
- mint-only still works with `msg.value == 0`
- payable path forwards exact ETH across all layers
- deployment config contains the DevBuy extension when ETH is provided
- `extensionBps == 0`
- `msgValue == msg.value`
- recipient resolves to minter
- revert when ETH is sent but DevBuy extension is unset
- revert/behavior when Clanker factory reverts
- smart-wallet / relayed minter attribution still works

#### Integration / Fork Tests

Update and extend:
- `packages/contracts/test/integration/mintTagCoin-e2e.test.ts`
- `packages/contracts/scripts/e2e-mint-tag-coin.mjs`

Must cover:
- Base Sepolia fork mint-only path unchanged
- Base Sepolia fork mint+buy path through ETS succeeds
- Clanker `TokenCreated.extensions` includes DevBuy extension
- DevBuy event observed in receipt
- minted token balance lands on minter

#### Live Validation

- Base Sepolia direct-factory proof is complete
- After ETS upgrade work, do a live Base Sepolia proof through ETS
- Base Mainnet requires separate pre-launch verification

## Bead Decomposition

### Epic

`t4ag-atomic-mint-buy-devbuy`

### Suggested Child Beads

1. **Contract API and config design**
   - finalize payable signatures, config storage shape, errors, events

2. **Core contract implementation**
   - implement payable forwarding and DevBuy config in `ETSChannel`, `ETS`, `ETSToken`

3. **Unit and upgrade test coverage**
   - update mocks, ABI expectations, upgrade tests, mint-path tests

4. **Deployment and upgrade tooling**
   - update ignition module, manifests, params validation, configure script, chain config

5. **Fork and live verification**
   - update fork E2E, verify Base Sepolia through ETS, document results

6. **Docs and operator runbooks**
   - update PRD, upgrade notes, and deployment docs with new config requirements

### Dependencies / Sequencing

- Bead 1 should complete before Beads 2-4 are started in parallel
- Bead 2 blocks most of Bead 3
- Bead 4 can begin once the config shape is fixed
- Bead 5 depends on Beads 2-4
- Bead 6 can be updated incrementally but should finalize after Bead 5

## ETS Contract Changes Spec (Phase 2)

### Files to Modify

1. **`ETSChannel.sol`** — `mintTagCoin()`: add `payable`, forward `msg.value`
2. **`ETS.sol`** — `mintTagCoin()`: add `payable`, forward `msg.value`
3. **`ETSToken.sol`** — `mintTagCoin()`: add `payable`, forward `msg.value` to `deployToken()`
4. **`ETSToken.sol`** — `_buildDeploymentConfig()`: conditionally populate `extensionConfigs[]`
5. **`ETSToken.sol`** — Add new config: `clankerDevBuyExtension` address (admin-settable)
6. **`IETSToken.sol` / `IETS.sol` / `IETSChannel.sol`** — update payable signatures + new DevBuy config ABI
7. **Upgrade/config scripts** — ignition module, manifest, params validation, configure script, chain config
8. **Tests + helper contracts** — update mocks, helper wallets, E2E scripts

### New Storage Variables (ETSToken)

```solidity
address public clankerDevBuyExtension;  // ClankerUniv4EthDevBuy address
```

### Modified Functions

```solidity
// ETSChannel.sol
function mintTagCoin(uint256 _tagId) external payable whenNotPaused nonReentrant returns (address);

// ETS.sol
function mintTagCoin(uint256 _tagId, address _minter) public payable nonReentrant onlyChannel returns (address);

// ETSToken.sol
function mintTagCoin(uint256 _tagId, address _channel, address _minter)
    external payable nonReentrant whenNotPaused onlyETSCore returns (address);
```

### Extension Config Building (ETSToken._buildDeploymentConfig)

```solidity
// If user sent ETH and DevBuy is configured, add extension
IClanker.ExtensionConfig[] memory extensionConfigs;
if (msg.value > 0 && clankerDevBuyExtension != address(0)) {
    extensionConfigs = new IClanker.ExtensionConfig[](1);
    extensionConfigs[0] = IClanker.ExtensionConfig({
        extension: clankerDevBuyExtension,
        msgValue: msg.value,
        extensionBps: 0,  // DevBuy swaps from pool, doesn't take supply
        extensionData: abi.encode(
            Univ4EthDevBuyExtensionData({
                pairedTokenPoolKey: ZERO_POOL_KEY,    // v1: canonical placeholder because paired token is already WETH
                pairedTokenAmountOutMinimum: 0,       // v1: no caller-configurable min out
                recipient: _minter
            })
        )
    });
} else {
    extensionConfigs = new IClanker.ExtensionConfig[](0);
}
```

### Deploy Call

```solidity
// Change from:
coinAddress = IClanker(clankerFactory).deployToken(deploymentConfig);

// To:
coinAddress = IClanker(clankerFactory).deployToken{value: msg.value}(deploymentConfig);
```

### Gas Considerations

- Current mint: ~4.39M gas (~$1-2 on Base)
- With DevBuy extension: estimated +500K-1M gas for the swap
- Total: ~5-5.5M gas (~$1.50-3 on Base)

### Security Considerations

- ETH forwarding must be exact: `msg.value` at each layer must match
- No ETH should be retained by intermediate contracts
- If DevBuy fails (e.g., slippage), the entire mint tx reverts — user loses nothing
- Admin must set `clankerDevBuyExtension` correctly; wrong address = reverted mints with ETH

### Scope Boundaries for v1

Explicitly in scope:
- Base Sepolia and Base Mainnet WETH-paired DevBuy support
- Payable mint path
- On-chain configuration of DevBuy extension address
- Revert behavior when ETH is sent and DevBuy is unavailable

Explicitly out of scope:
- Arbitrary recipient selection
- Non-WETH paired-token routing config
- On-chain exact-output guarantees for a user-selected TAG amount
- Frontend slippage controls beyond showing estimated output / risk
- Sequential fallback UX implementation
- Mainnet go-live decision
