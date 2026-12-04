<!-- last-reviewed: 2026-03-24 -->
# ETS Contracts

Smart contracts for Ethereum Tag Service - a composable tagging protocol for Web3.

## Installation

```bash
pnpm install @ethereum-tag-service/contracts
```

## Package Exports

### `./deployments` - Contract Addresses

```typescript
import {
  getContractAddresses,
  getContractAddress,
  getChannelApiSettlementConfig,
} from "@ethereum-tag-service/contracts/deployments";

// Get all addresses for an environment
const addresses = getContractAddresses("local"); // "baseSepolia", "staging", "production"

// Get a specific address
const coreAddress = getContractAddress("staging", "core");

// Get the chain-pinned Channel API settlement constants for Base / Base Sepolia
const settlement = getChannelApiSettlementConfig(8453);
```

### `./abis` - Contract ABIs

```typescript
import { ETSCoreABI, ETSTokenABI, ETSAccessControlsABI } from "@ethereum-tag-service/contracts/abis";

// Or by name
import { getContractABI } from "@ethereum-tag-service/contracts/abis";
const abi = getContractABI("ETSToken");
```

## Development

### Prerequisites

- Node.js v22+ (via nvm)
- pnpm v10.14.0+

### Local Development

```bash
# Terminal 1: Start Hardhat node
pnpm hardhat node

# Terminal 2: Deploy
pnpm deploy:localhost
```

### Fork Testing

Fork deployments use real chain IDs so contracts behave exactly as on mainnet.

```bash
# Terminal 1: Start Anvil fork
pnpm anvil:fork:baseSepolia

# Terminal 2: Deploy to fork
pnpm deploy:fork:baseSepolia
```

### Deployment Targets

| Target | Command |
|--------|---------|
| localhost | `pnpm deploy:localhost` |
| fork:baseSepolia | `pnpm deploy:fork:baseSepolia` |
| fork:base | `pnpm deploy:fork:base` |
| baseSepolia | `pnpm deploy:baseSepolia` |
| base:staging | `pnpm deploy:base:staging` |
| base:production | `pnpm deploy:base:production` |

### Post-Deployment

```bash
# Configure contracts (roles, linking, channels)
tsx scripts/deployment/configure-ets.ts

# Generate TypeScript exports
pnpm build
```

### Build Process

```bash
pnpm compile  # Compile contracts (generates artifacts/)
pnpm build    # Bundle TypeScript exports
```

`pnpm build` runs:
1. `generate-ignition-exports.ts` → generates `src/deployments.ts` from Ignition deployments
2. `tsup` → bundles `deployments.ts` + `abis.ts` to `dist/`

Note: ABIs are extracted from Hardhat artifacts, so `pnpm compile` must run first.

## Channel Plugin Framework

ETS channels support a pluggable hook system for customizing access control, fees, content filtering, and post-action side effects.

See the [Channel Plugin Framework documentation](./contracts/channels/PLUGINS.md) for the full architecture guide, plugin reference, and instructions for building custom plugins.

## Channel API Mental Model

The phrase "Channel API" can mean different things. For channel owners and integrators, the clean model is to separate three layers:

### 1. The channel contract interface

This is the channel's actual onchain API.

- It includes the channel's unified authorized write surface, including implicit-self writes.
- It can be called by wallets, apps, backend services, or other contracts.
- It exists whether or not you use any ETS-hosted infrastructure.

If an app already knows how to build and submit the unified channel request envelope, it does not need to know anything about the ETS-hosted API.

### 2. The Channel API policy layer

This is the ruleset for the standardized authorized-write path.

- It controls whether API-mediated execution is enabled for a channel.
- It controls which funding modes and attribution modes are accepted.
- It controls signer trust, router submitter trust, request caps, spend caps, and policy revision freshness.

This layer does not replace the channel contract. It governs one standardized way of using it.

### 3. The ETS-hosted Channel API (planned, not yet built)

A future ETS-operated offchain service that will speak the authorized-write protocol for you.

- It will quote requests.
- It will validate obvious failures early.
- It will submit transactions.
- It will track operation status and finality.

It is optional. It is one client of the channel's authorized-write interface, not the definition of the channel itself. As of this writing it is a roadmap concept, not deployed infrastructure. The onchain `ChannelApiSettlementRouter` is a related-but-distinct artifact (an onchain front for USDC sponsored writes), not this offchain service.

## How To Reason About It

For a channel owner:

- "My channel API" should usually mean the programmable interface of my channel contract.
- "The ETS Channel API" should mean ETS's standardized authorized-write protocol, plus the optional ETS-hosted service that uses it.

For a third-party consumer:

- If you want the lowest-level primitive, integrate with the channel contract's unified authorized write functions directly.
- If you want a managed experience, integrate with the ETS-hosted API.
- If you want custom operations, you can build your own service against the same contract surface.

## Coupling

The channel contract and the ETS-hosted API are related, but they are not inherently the same thing.

- They are coupled at the protocol level when you use the authorized-write flow.
- They are not coupled operationally: a channel does not need the ETS-hosted API to be usable.
- Enabling the Channel API does not mean ETS becomes the only way to write to a channel.

That distinction matters for communications. A better framing is:

- Every channel has its own contract interface.
- ETS defines a standard authorized-write framework for channels.
- ETS may also operate a hosted API service for that framework.

## Recommended Language

To avoid blurring concerns, prefer these terms in docs and product copy:

- "channel contract interface" for the channel's real onchain API
- "Channel API policy" for the per-channel rules that govern authorized writes
- "ETS authorized-write protocol" for the standardized signed-request model
- "ETS-hosted Channel API" for the optional ETS-operated service

Avoid using "Channel API" by itself when the distinction matters.
