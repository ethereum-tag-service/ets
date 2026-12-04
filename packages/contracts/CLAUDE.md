<!-- last-reviewed: 2026-05-14 -->
# ETS Contracts - Claude Context

This file provides context for Claude Code when working with the contracts package.

## Overview

Smart contracts for the Ethereum Tag Service (ETS) - a decentralized tagging protocol. Uses Solidity 0.8.12, Hardhat 3, and Hardhat Ignition for deployments — with one compiler split: `contracts/ETS.sol` and `contracts/test/UUPSTesting.sol` (which imports it) compile with solc 0.8.28 / evmVersion cancun / viaIR because ETS Core's per-transaction target-data accumulator uses EIP-1153 transient storage (Base supports Cancun opcodes since Ecotone). See the overrides in `hardhat.config.ts`.

## Quick Reference

| Command | Purpose |
|---------|---------|
| `pnpm compile` | Compile contracts |
| `pnpm test` | Run contract tests |
| `pnpm deploy:localhost` | Deploy to local Hardhat node |
| `pnpm deploy:fork:baseSepolia` | Deploy to Anvil fork of Base Sepolia |
| `pnpm deploy:baseSepolia` | Deploy to real Base Sepolia |

## Deployment Targets

| Target | Command | Chain ID | Clanker |
|--------|---------|----------|---------|
| localhost | `pnpm deploy:localhost` | 31337 | MockClankerAddressHelper |
| fork:baseSepolia | `pnpm deploy:fork:baseSepolia` | 84532 | Real ClankerAddressHelper |
| fork:base | `pnpm deploy:fork:base` | 8453 | Real ClankerAddressHelper |
| baseSepolia | `pnpm deploy:baseSepolia` | 84532 | Real ClankerAddressHelper |
| base:staging | `pnpm deploy:base:staging` | 8453 | Real ClankerAddressHelper |
| base:production | `pnpm deploy:base:production` | 8453 | Real ClankerAddressHelper |

## Hardhat 3 Migration Context

**Critical changes from Hardhat 2:**
- Removed scope/subtask APIs - plugins create subtasks internally
- Custom code should use scripts instead of tasks
- Use Ignition fixtures for testing instead of hardhat-deploy
- Node v22 required for `pnpm test` in this package (Hardhat 3 requirement). The monorepo default is Node v20.19.4 (see root CLAUDE.md) — switch to v22 via fnm before running contract tests. Other pnpm commands in this package work on v20.

## Testing

```bash
# Run all tests (requires Node v22)
eval "$(fnm env)" && fnm use 22 && pnpm test

# Run specific test file
cd packages/contracts && pnpm hardhat test test/ETS.test.ts

# Solidity coverage for the A2A invariant test only (requires Node v22).
# Full-suite coverage does not work under Hardhat 3.0.3: instrumentation
# breaks custom-error decoding in other tests and the report step crashes.
pnpm coverage:invariants

# Verify deployments exist
ls ignition/deployments/chain-*/
```

## UUPS Contract Upgrades

**CRITICAL**: Set `HARDHAT_NETWORK` as environment variable prefix for live networks.

```bash
# WRONG - Uses default Hardhat accounts (no private keys configured)
npx hardhat ignition deploy ignition/modules/ETSAccessControlsUpgrade.ts \
  --network baseSepolia --parameters ignition/parameters/baseSepolia-upgrade.json

# CORRECT - Uses PK-based accounts from .env (ETS_DEPLOYER_KEY, etc.)
HARDHAT_NETWORK=baseSepolia npx hardhat ignition deploy \
  ignition/modules/ETSAccessControlsUpgrade.ts \
  --network baseSepolia \
  --parameters ignition/parameters/baseSepolia-upgrade.json
```

**Why this matters**: `hardhat.config.ts` uses `process.env.HARDHAT_NETWORK` to select the deployment profile:
- Without env var → Default Hardhat accounts
- With `HARDHAT_NETWORK=baseSepolia` → PK-based accounts from `.env` (`ETS_DEPLOYER_KEY`, `ETS_PLATFORM_KEY`)

**Upgrade workflow:**
```bash
pnpm compile
# Create/update parameters file with proxy address
HARDHAT_NETWORK=baseSepolia npx hardhat ignition deploy \
  ignition/modules/ETSAccessControlsUpgrade.ts \
  --network baseSepolia \
  --parameters ignition/parameters/baseSepolia-upgrade.json
npx hardhat verify --network baseSepolia <new-implementation-address>
cast call <proxy-address> "getPlatformAddress()" --rpc-url baseSepolia
```

## Fresh Fork / Clanker Integration Testing

Preferred full-stack Path A workflow:

```bash
./scripts/stack/stack-manager.sh start all --profile dev-full --fresh
```

That command starts the Base Sepolia Anvil fork, deploys fresh fork contracts, rebuilds package exports, funds local operators, starts graph-node and Channel API, and runs smoke verification.

Package-only workflow for focused contract testing with real Clanker on fork:

```bash
# Terminal 1: Start Anvil fork
pnpm anvil:fork:baseSepolia

# Terminal 2: Deploy
pnpm deploy:fork:baseSepolia
```

## Post-Deployment

`scripts/deployment/deploy.ts` rebuilds contract package exports automatically after successful local/fork deployments. If the build fails, the deployment command fails visibly because consumers would otherwise resolve stale addresses.

```bash
# Configure contracts (roles, linking, channels)
tsx scripts/deployment/configure-ets.ts

# Rebuild exports manually only when diagnosing package output
pnpm build
```

## Project Structure

```
packages/contracts/
├── contracts/           # Solidity source files
├── ignition/
│   ├── modules/        # Ignition deployment modules
│   └── parameters/     # Network-specific parameters
├── scripts/
│   ├── deployment/     # Deployment scripts
│   └── build/          # Build/export generation
├── test/               # Contract tests
└── hardhat.config.ts   # Hardhat configuration
```

## Ignition Module Patterns

- **Standard modules**: Use MockClankerAddressHelper (localhost)
- **Fork modules** (`*Fork.ts`): Reference real ClankerAddressHelper
- **Deployment IDs**: Fork deployments use `--deployment-id` for separate folders

## L2 Deployment Gotchas

**Ignition nonce collisions on L2**: On L2 chains (Base Sepolia, Base), Hardhat Ignition parallel batches cause nonce collisions (`HHE10404`). Chain all Ignition module deployments linearly using `after:` dependencies to ensure 1 transaction per batch.

**viem sequential writes need receipts**: When sending sequential contract write transactions on L2, always `await waitForTransactionReceipt` between calls. `writeContract` returns a tx hash but doesn't wait for confirmation — firing the next write immediately causes nonce collisions.

**Custom verify script for UUPS proxies**: Hardhat Ignition's `ignition verify` fails for UUPS proxy projects (can't resolve ERC1967Proxy imports, doesn't pass constructor args). Use `verify-contracts.ts` instead — it reads the Ignition journal for constructor args and skips proxies (Basescan auto-detects them).

## Etherscan/Basescan API

**IMPORTANT**: Use Etherscan v2 API for all chains:

```bash
# V2 API format (CORRECT) - Works for ALL chains
https://api.etherscan.io/v2/api?chainid=8453&module=contract&action=getabi&address=0x...&apikey=$BASESCAN_API_KEY

# Chain IDs: 1=Ethereum, 8453=Base, 84532=Base Sepolia
```

Do NOT use chain-specific domains like `api.basescan.org` (deprecated).

## Contract Exports Pattern

```typescript
// In contracts package
export { getContractAddresses } from "./deployments"
export { getContractABI } from "./abis"

// In consuming packages
import { getContractAddresses } from "@ethereum-tag-service/contracts/deployments"
import { ETSCoreABI } from "@ethereum-tag-service/contracts/abis"
```

## Wagmi CLI + Ignition Gap

Wagmi CLI doesn't support Hardhat Ignition natively. Solution:
- Custom export generation: `scripts/build/generate-ignition-exports.ts`
- Generates TypeScript exports from Ignition deployments

## Related Documentation

- [Public Interface Spec](./SPEC.md) - Stable interfaces, exported types, and contract ABIs
- [Contracts README](./README.md) - Installation and usage
- [Plugin Framework Guide](./contracts/channels/PLUGINS.md) - Channel plugin architecture and reference
- [Local Fork Stack-up](../../docs/development/LOCAL-FORK-STACKUP.md) - Path A fresh-stack runbook
- [Root CLAUDE.md](../../CLAUDE.md) - Project-wide context
- [Sequence Diagrams](../../docs/architecture/sequences/) - Architecture flows
