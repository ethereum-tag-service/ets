<!-- last-reviewed: 2026-04-01 -->
# Upgrade Guide

End-to-end procedure for deploying an ETS contract upgrade: fork test, testnet, mainnet. Includes UUPS proxy concepts and the ClankerAddressHelper redeployment runsheet.

> **For fresh deployments**: See [DEPLOYMENT-GUIDE.md](DEPLOYMENT-GUIDE.md).
>
> **For key roles and permissions**: See [KEY-MANAGEMENT.md](KEY-MANAGEMENT.md).

## Overview

```
PREPARE --> FORK TEST --> TESTNET DEPLOY --> MAINNET DEPLOY
   |            |              |                 |
validate    upgrade on      upgrade on        upgrade on
params      Anvil fork      Base Sepolia      Base Mainnet
compile     verify
            e2e test
```

## Pre-flight Checklist

Before starting any upgrade:

- [ ] Contracts compile: `cd packages/contracts && pnpm compile`
- [ ] Tests pass: `pnpm test`
- [ ] `.env` has `ETS_DEPLOYER_KEY`, `ETS_PLATFORM_KEY`, `ALCHEMY_API_KEY`
- [ ] Deployer has `DEFAULT_ADMIN_ROLE` on target network
- [ ] Deployer has sufficient ETH for gas (>= 0.01 ETH)
- [ ] Upgrade params file exists: `ignition/parameters/<network>-upgrade.json`
- [ ] Upgrade manifest exists: `scripts/deployment/upgrade-manifests/<name>.ts`

> **Upgrade-specific files**: Each upgrade has its own Ignition module, its own upgrade manifest, and its own section in the network's parameter file. The examples below use `mint-tag-coin` as a reference -- substitute your upgrade's files throughout.

There is one parameter file per network, `ignition/parameters/<network>-upgrade.json`, with one section per upgrade module, keyed by the module's name. `npx tsx scripts/deployment/generate-upgrade-params.ts <network>` writes the whole file from `ignition/deployments/chain-<id>/deployed_addresses.json`; do not edit it by hand. For a new upgrade, add its section to that script and run it. The script writes a section for every upgrade module it knows, so the sections of modules that were already applied (`ETSTokenMintUpgrade`, for example) also point at the live proxies and beacon.

### Required Environment Variables

| Variable | Purpose |
|----------|---------|
| `ETS_DEPLOYER_KEY` | Deployer private key (admin, upgrades) |
| `ETS_PLATFORM_KEY` | Platform operations key |
| `ALCHEMY_API_KEY` | Alchemy RPC access for forks |
| `BASESCAN_API_KEY` | Contract verification (testnet/mainnet only) |

## Phase 1: PREPARE

### 1.1 Validate Parameters

```bash
cd packages/contracts

# Offline validation (params vs deployments.ts)
npx tsx scripts/deployment/validate-upgrade-params.ts \
  ignition/parameters/baseSepolia-upgrade.json baseSepolia

# With on-chain checks (requires RPC)
npx tsx scripts/deployment/validate-upgrade-params.ts \
  ignition/parameters/baseSepolia-upgrade.json baseSepolia \
  --rpc https://base-sepolia.g.alchemy.com/v2/$ALCHEMY_API_KEY
```

**Expected output**: All checks pass. Any failure must be fixed before proceeding.

DevBuy-specific checks (when the upgrade adds DevBuy support):
- Ensure `clankerDevBuyExtension` is present in the upgrade parameters or chain config.
- Base Sepolia validation does not imply Base Mainnet readiness; plan a separate mainnet verification step.

### 1.2 Compile Contracts

```bash
pnpm compile
```

Verify artifacts exist for all contracts in your upgrade manifest.

### 1.3 Write / Review Manifest

If this is a new upgrade type, create a manifest in `scripts/deployment/upgrade-manifests/`:

```typescript
// scripts/deployment/upgrade-manifests/my-upgrade.ts
import type { UpgradeManifest } from "./types.js";

const manifest: UpgradeManifest = {
  name: "my-upgrade",
  description: "What this upgrade does",
  implementations: [{ name: "ETSToken" }],
  upgrades: [{ type: "proxy", proxyKey: "token", implementationName: "ETSToken" }],
};

export default manifest;
```

## Phase 2: FORK TEST

### 2.1 Start Anvil Fork

```bash
# Terminal 1: Start fork
pnpm anvil:fork:baseSepolia
```

Wait for `Listening on http://127.0.0.1:8545` before proceeding.

### 2.2 Run Upgrade

```bash
# Terminal 2: Execute upgrade (replace mint-tag-coin with your manifest name)
npx tsx scripts/deployment/upgrade-driver.ts mint-tag-coin
```

**Expected output**:
```
-- Pre-upgrade checks --
  ETSToken: 0x... (has bytecode)
  ETS: 0x... (has bytecode)

-- Deploying implementations --
  ETSToken: 0x... (gas: ...)

-- Executing upgrades --
  token upgraded (gas: ...)

-- Post-upgrade verification --
  ETSToken VERSION: 0.4.0
  totalTagsCreated: ... (existing state preserved)

Upgrade complete
```

### 2.3 Run Post-Upgrade Verification

```bash
npx tsx scripts/deployment/verify-upgrade.ts baseSepolia --rpc http://127.0.0.1:8545
```

Pay attention to:
- `totalTagsCreated` should match pre-upgrade value
- All proxy implementations should be non-zero
- Deployer should retain `DEFAULT_ADMIN_ROLE`

### 2.4 Run Feature E2E Test (if applicable)

```bash
# Requires fork still running
HARDHAT_NETWORK=baseSepolia npx hardhat test test/integration/mintTagCoin-e2e.test.ts --network forkBaseSepolia
```

### 2.5 Validate Subgraph (optional)

If the upgrade emits new events, start a local graph-node against the fork and verify new events are indexed.

## Phase 3: TESTNET DEPLOY (Base Sepolia)

### 3.1 Pre-deploy Checks

```bash
npx tsx scripts/deployment/validate-upgrade-params.ts \
  ignition/parameters/baseSepolia-upgrade.json baseSepolia \
  --rpc https://base-sepolia.g.alchemy.com/v2/$ALCHEMY_API_KEY
```

### 3.2 Deploy via Ignition

> **Note**: Ignition works on real networks but NOT on Anvil forks (OP gas estimation incompatibility). For forks, always use the upgrade driver.

```bash
HARDHAT_NETWORK=baseSepolia npx hardhat ignition deploy \
  ignition/modules/ETSTokenMintUpgrade.ts \
  --network baseSepolia \
  --parameters ignition/parameters/baseSepolia-upgrade.json
```

### 3.3 Verify Contracts

```bash
npx hardhat verify --network baseSepolia <new-implementation-address>
```

### 3.4 Post-Deploy Verification

```bash
npx tsx scripts/deployment/verify-upgrade.ts baseSepolia \
  --rpc https://base-sepolia.g.alchemy.com/v2/$ALCHEMY_API_KEY
```

DevBuy readiness check (if enabled):
- Confirm `getClankerDevBuyExtension()` returns the expected address.
- Run a DevBuy mint on Base Sepolia and confirm the extension executes.

### 3.5 Update deployments.ts

```bash
npx tsx scripts/build/generate-ignition-exports.ts
pnpm build
```

## Phase 4: MAINNET DEPLOY (Base)

Same flow as Phase 3 with:
- `base` environment instead of `baseSepolia`
- Production params file: `ignition/parameters/base-upgrade.json`
- `DEPLOYMENT_ID=production` or `DEPLOYMENT_ID=staging`
- Higher caution: wait for each transaction confirmation

> **DevBuy note**: Re-verify the DevBuy extension on Base Mainnet even if Base Sepolia validation passed.

```bash
HARDHAT_NETWORK=base DEPLOYMENT_ID=staging npx hardhat ignition deploy \
  ignition/modules/ETSTokenMintUpgrade.ts \
  --network base \
  --parameters ignition/parameters/base-upgrade.json
```

## Files Required Per Upgrade

Each upgrade needs these upgrade-specific files. Create them before starting the runsheet.

| File | Location | Purpose |
|------|----------|---------|
| Upgrade manifest | `scripts/deployment/upgrade-manifests/<name>.ts` | Declares implementations, proxy/beacon upgrades, init args, verification steps |
| Ignition module | `ignition/modules/<Name>Upgrade.ts` | Hardhat Ignition module for real network deploys (Phase 3+) |
| Parameter section (testnet) | `ignition/parameters/baseSepolia-upgrade.json`, section named after the module | Proxy addresses and init parameters for Base Sepolia. The file is shared by all upgrades and written by `generate-upgrade-params.ts` |
| Parameter section (mainnet) | `ignition/parameters/base-upgrade.json`, section named after the module | Proxy addresses and init parameters for Base Mainnet. Written the same way |
| E2E test (optional) | `test/integration/<feature>-e2e.test.ts` | End-to-end test that runs on fork after upgrade |

## Failure Modes and Recovery

### Upgrade transaction reverts

**Cause**: Deployer lacks admin role, insufficient gas, or wrong proxy address.

**Recovery**:
1. Check the error message for the specific revert reason
2. Verify admin role: `cast call <accessControls> "hasRole(bytes32,address)" 0x00...00 <deployer> --rpc-url <rpc>`
3. Check balance: `cast balance <deployer> --rpc-url <rpc>`
4. Re-run `validate-upgrade-params.ts` with `--rpc` flag

### State corruption after upgrade

**Cause**: Storage layout collision between old and new implementation.

**Detection**: `verify-upgrade.ts` will catch this -- `totalTagsCreated` or `getPlatformAddress()` will return wrong values.

**Recovery on fork**: Restart Anvil fork (state is ephemeral).

**Recovery on live network**: Deploy a fix implementation that corrects the storage layout, then upgrade again. UUPS proxies cannot be downgraded to a previous implementation once upgraded.

### Ignition fails on Anvil fork

**Cause**: Anvil doesn't implement the OP L1 gas oracle. Ignition's gas estimation fails with "gas required exceeds allowance: 130".

**Recovery**: Use the upgrade driver (`upgrade-driver.ts`) instead. It uses explicit gas limits that bypass the broken estimation.

### Beacon owner mismatch

**Recovery on fork**: The upgrade driver automatically impersonates the beacon owner via `anvil_impersonateAccount`.

**Recovery on live network**: The beacon owner must execute the upgrade, or transfer ownership first.

### Wrong implementation deployed

**Detection**: `verify-upgrade.ts` shows unexpected VERSION() or proxy implementation address.

**Recovery**: Deploy the correct implementation and upgrade again. Each upgrade is additive -- there's no "undo", only "upgrade to the right version".

## Quick Reference

| Command | Purpose |
|---------|---------|
| `npx tsx scripts/deployment/validate-upgrade-params.ts` | Pre-upgrade parameter validation |
| `npx tsx scripts/deployment/upgrade-driver.ts <manifest>` | Run upgrade on Anvil fork |
| `npx tsx scripts/deployment/verify-upgrade.ts` | Post-upgrade verification suite |
| `pnpm anvil:fork:baseSepolia` | Start Anvil fork |
| `HARDHAT_NETWORK=X npx hardhat ignition deploy ...` | Deploy on real network |

## Concepts

### UUPS Proxy Pattern

ETS contracts use the UUPS (Universal Upgradeable Proxy Standard) pattern. Key points:

- The proxy contract holds all state (storage) and delegates calls to an implementation contract
- Upgrades deploy a new implementation and call `upgradeTo()` on the proxy
- The proxy address never changes -- only the implementation behind it
- `upgradeToAndCall()` can atomically upgrade and run an initializer

### Storage Layout Safety

**Safe changes**:
- Adding state variables at the END
- Adding functions
- Adding events
- Changing function logic (not signatures)

**Dangerous changes (will corrupt data)**:
- Reordering state variables
- Removing state variables
- Changing variable types
- Modifying struct field order
- Removing struct fields

**Safe struct extension example**:
```solidity
// BEFORE
struct Tag {
    string originalInput;
    address creator;
    uint256 timestamp;
}

// AFTER -- SAFE (added at end)
struct Tag {
    string originalInput;
    address creator;
    uint256 timestamp;
    uint256 tagId;  // NEW field at end only
}
```

### Semantic Versioning for Contracts

Use semantic versioning in the VERSION constant:

- **0.0.x -> 0.0.y**: Bug fixes, no API changes
- **0.x.0 -> 0.y.0**: New features, backward compatible
- **0.x.y -> 1.0.0**: First stable release

For pre-1.0 contracts:
- Breaking changes: increment minor (0.1.0 -> 0.2.0)
- Features/fixes: increment patch (0.1.0 -> 0.1.1)

### Network Reference

| Network | Chain ID | Explorer | Deployments |
|---------|----------|----------|-------------|
| Base Sepolia | 84532 | https://sepolia.basescan.org | `ignition/deployments/chain-84532/` |
| Base Mainnet | 8453 | https://basescan.org | `ignition/deployments/chain-8453/` |
| Localhost | 31337 | -- | `ignition/deployments/chain-31337/` |

## Appendix: ClankerAddressHelper Redeployment

ClankerAddressHelper is **not upgradeable** -- it uses immutable constructor parameters. When changes are needed, you must redeploy and update all references.

### When to Redeploy

- Changing `originatingChainId` (e.g., wrong chain ID was set)
- Changing `clankerFactory` address
- Changing `defaultTokenAdmin` address
- Updating Clanker infrastructure addresses (hook, locker, MEV module)

### Prerequisites

- `ETS_DEPLOYER_KEY` in `.env.local` (deployer must have `DEFAULT_ADMIN_ROLE`)
- Owner access to ETSToken (to update clankerAddressHelper reference)

### Step-by-Step Redeployment

#### 1. Deploy New ClankerAddressHelper

**CRITICAL**: Always set `ORIGINATING_CHAIN_ID` explicitly!

```bash
cd packages/contracts
pnpm compile

# Base Sepolia
ORIGINATING_CHAIN_ID=84532 HARDHAT_NETWORK=baseSepolia npx hardhat ignition deploy \
  ignition/modules/ClankerAddressHelper.ts \
  --network baseSepolia \
  --deployment-id clanker-helper-v<N>

# Base Mainnet
ORIGINATING_CHAIN_ID=8453 HARDHAT_NETWORK=base npx hardhat ignition deploy \
  ignition/modules/ClankerAddressHelper.ts \
  --network base \
  --deployment-id clanker-helper-v<N>
```

#### 2. Update ETSToken Reference and Set Bytecode

```bash
NEW_HELPER=<address from step 1>
ETS_TOKEN_PROXY=$(cat ignition/deployments/chain-84532/deployed_addresses.json | \
  jq -r '."ETSTokenFork#ETSTokenProxy"')

# Update ETSToken's clankerAddressHelper reference
cast send $ETS_TOKEN_PROXY "setClankerAddressHelper(address)" $NEW_HELPER \
  --private-key $ETS_DEPLOYER_KEY \
  --rpc-url $RPC_URL_BASE_SEPOLIA

# Run configure-ets.ts to set bytecode on the new helper
HARDHAT_NETWORK=baseSepolia npx tsx scripts/deployment/configure-ets.ts
```

#### 3. Update deployed_addresses.json

Update the main deployment file (`chain-84532/deployed_addresses.json`) with the new ClankerAddressHelper address.

#### 4. Regenerate Exports

```bash
npx tsx scripts/build/generate-ignition-exports.ts
```

#### 5. Verify Deployment

```bash
cast call $NEW_HELPER "originatingChainId()" --rpc-url https://sepolia.base.org
cast call $NEW_HELPER "clankerFactory()" --rpc-url https://sepolia.base.org
cast call $NEW_HELPER "clankerTokenBytecode()" --rpc-url https://sepolia.base.org | head -c 100
cast call <ETS_TOKEN_PROXY> "clankerAddressHelper()" --rpc-url https://sepolia.base.org
```

#### 6. Restart Contract Consumers

Rebuild the contracts package and restart any running service that imports `@ethereum-tag-service/contracts/deployments` (for example the Channel API) so it resolves the new address. No protocol processor needs redeploying: TAG coins are minted onchain by `ETSToken.mintTagCoin`, which calls the Clanker factory configured in ETSToken storage.

#### 7. Test End-to-End

```bash
cd packages/ets-cli && pnpm build
pnpm ets tags apply "https://test.com" "#testcoin" --network baseSepolia
```

### Redeployment Checklist

- [ ] `ORIGINATING_CHAIN_ID` set correctly for target network
- [ ] New ClankerAddressHelper deployed
- [ ] ETSToken's `setClankerAddressHelper()` called with new address
- [ ] `configure-ets.ts` run (sets bytecode on new helper)
- [ ] `deployed_addresses.json` updated with new address
- [ ] Exports regenerated
- [ ] On-chain verification passed
- [ ] Contract consumers rebuilt and restarted
- [ ] End-to-end test passed
- [ ] Changes committed

## Appendix: Common Issues

### "Module validation failed - autogenerated future id already used"

Add unique ID to contract deployment in the Ignition module:
```typescript
const newImplementation = m.contract("ETSToken", [], {
  id: "ETSTokenImplementation",
});
```

### "Constructor expects 0 arguments but 1 were given"

UUPS proxies have empty constructors. Don't pass args:
```typescript
// Wrong
m.contract("ETSToken", [accessControlsAddress])
// Correct
m.contract("ETSToken", [])
```

### Scripts Use Wrong Address After Component Upgrade

When using a different Ignition module name for upgrades, Ignition creates a separate deployment folder. Scripts reading from `chain-{id}/` will use stale addresses. After deploying a v2 component, manually update `chain-{id}/deployed_addresses.json`.

### ClankerAddressHelper BytecodeNotSet Error

`configure-ets.ts` auto-detects empty bytecode and loads it from `external-bytecode/ClankerToken.bytecode.hex`. **Always run `configure-ets.ts` after deploying or upgrading ANY contract.**

```bash
HARDHAT_NETWORK=baseSepolia npx tsx scripts/deployment/configure-ets.ts
```

### Services Not Detecting New Events/Functions

Rebuild and restart:
```bash
cd packages/contracts && pnpm build
cd ../.. && pnpm install
# Restart services that consume contracts (Channel API, CLI, frontend)
```
