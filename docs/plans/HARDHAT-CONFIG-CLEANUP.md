# Plan: hardhat.config.ts Cleanup — Separate Chain Identity from Deployment Identity

## The Problem

`hardhat.config.ts` is 276 lines of tangled logic that conflates four distinct concepts:

1. **Chain** — the blockchain (Base Sepolia chainId 84532, Base Mainnet chainId 8453, localhost 31337)
2. **Transport** — how we connect (Alchemy RPC, Infura RPC, localhost:8545)
3. **Deployment Profile** — what credentials/mnemonic to use (staging, production, local dev)
4. **Execution Context** — what we're doing (fresh deploy, fork upgrade, unit test, verification)

These four concerns are smeared across `HARDHAT_NETWORK`, `ENVIRONMENT`, `DEPLOYMENT_ID`, `isBaseSepolia`, `isForkBaseSepolia`, `isStaging`, `isProduction`, `isLocal` — a web of boolean flags that interact in non-obvious ways.

### Concrete bugs this has caused:

1. **Wrong ETS Core proxy address** — `baseSepolia-upgrade.json` had `0x1999...` instead of `0x0AEE...` and nobody caught it because the config/param relationship is opaque.

2. **Fork config log lies** — `HARDHAT_NETWORK=forkBaseSepolia` logs "Network: localhost (31337)" because the display logic only checks `isBaseSepolia`, not `isForkBaseSepolia`. The actual network works correctly, but the log is wrong — misleading during debugging.

3. **Mnemonic selection is fragile** — `forkBaseSepolia` needs `STAGING_MNEMONIC` (same accounts as the real deployment). This works because `isForkBaseSepolia` is included in `isStaging`. But if you add a new fork network, you have to remember to add it to the boolean chain. Miss it and you silently get the wrong mnemonic.

4. **Duplicate `isBaseSepolia` declarations** — Declared at line 22 inside `getNetworkConfig()` AND again at line 67 in module scope. Different variables, same name, same logic — confusing.

5. **Six Solidity compiler versions** — 0.4.24, 0.6.12, 0.8.2, 0.8.7, 0.8.9, 0.8.12. Only 0.8.12 is used by ETS contracts. The others are for OpenZeppelin dependencies that should be resolved by Hardhat automatically.

## The Model

Codex's insight is correct: **chain, deploymentProfile, and transport are separate concepts**.

```
Chain:             Base Sepolia (84532) | Base Mainnet (8453) | Localhost (31337)
Transport:         Alchemy RPC          | Infura RPC          | localhost:8545
DeploymentProfile: staging              | production          | local
```

A **network** is a specific combination: `forkBaseSepolia` = chain(84532) + transport(localhost:8545) + profile(staging).

The current config derives profile from network name via boolean flags. The new model should make the mapping explicit and declarative.

## Proposed Structure

### File: `config/chains.ts`

```typescript
export interface ChainDefinition {
  chainId: number;
  name: string;
  chainType: "l1" | "op";
  blockExplorer?: string;
}

export const chains = {
  localhost: { chainId: 31337, name: "Localhost", chainType: "l1" },
  baseSepolia: { chainId: 84532, name: "Base Sepolia", chainType: "op", blockExplorer: "https://sepolia.basescan.org" },
  base: { chainId: 8453, name: "Base", chainType: "op", blockExplorer: "https://basescan.org" },
} as const satisfies Record<string, ChainDefinition>;
```

### File: `config/profiles.ts`

```typescript
export interface DeploymentProfile {
  label: string;
  mnemonicEnvVar: string;
  fallbackMnemonic?: string;  // only for local
}

export const profiles = {
  local: {
    label: "Local Development",
    mnemonicEnvVar: "LOCAL_MNEMONIC",
    fallbackMnemonic: "test test test test test test test test test test test junk",
  },
  staging: {
    label: "Staging",
    mnemonicEnvVar: "STAGING_MNEMONIC",
  },
  production: {
    label: "Production",
    mnemonicEnvVar: "PRODUCTION_MNEMONIC",
  },
} as const satisfies Record<string, DeploymentProfile>;
```

### File: `config/networks.ts`

Each Hardhat network is a declarative combination of chain + transport + profile:

```typescript
import { chains } from "./chains.js";
import { profiles } from "./profiles.js";

export interface NetworkDefinition {
  chain: keyof typeof chains;
  profile: keyof typeof profiles;
  rpcUrl: string | (() => string);  // string or lazy resolver for env vars
  label: string;
}

export const networks: Record<string, NetworkDefinition> = {
  // In-process test node
  hardhat: {
    chain: "localhost",
    profile: "local",
    rpcUrl: "in-process",
    label: "Hardhat (in-process)",
  },

  // External local node
  localhost: {
    chain: "localhost",
    profile: "local",
    rpcUrl: "http://127.0.0.1:8545",
    label: "Localhost",
  },

  // Anvil fork of Base Sepolia — same chain, same credentials, local transport
  forkBaseSepolia: {
    chain: "baseSepolia",
    profile: "staging",
    rpcUrl: "http://127.0.0.1:8545",
    label: "Fork: Base Sepolia",
  },

  // Anvil fork of Base Mainnet
  forkBase: {
    chain: "base",
    profile: "staging",  // forks use staging credentials
    rpcUrl: "http://127.0.0.1:8545",
    label: "Fork: Base Mainnet",
  },

  // Real Base Sepolia testnet
  baseSepolia: {
    chain: "baseSepolia",
    profile: "staging",
    rpcUrl: () => process.env.BASE_SEPOLIA_RPC_URL || `https://base-sepolia.g.alchemy.com/v2/${process.env.ALCHEMY_API_KEY}`,
    label: "Base Sepolia",
  },

  // Real Base Mainnet
  base: {
    chain: "base",
    profile: () => process.env.DEPLOYMENT_ID === "production" ? "production" : "staging",
    rpcUrl: () => process.env.PRODUCTION_RPC_URL || `https://base-mainnet.infura.io/v3/${process.env.INFURA_API_KEY}`,
    label: () => `Base Mainnet (${process.env.DEPLOYMENT_ID || "default"})`,
  },
};
```

### File: `config/resolve.ts`

Single function that resolves a network name to a complete configuration:

```typescript
export function resolveNetwork(networkName: string) {
  const net = networks[networkName];
  if (!net) throw new Error(`Unknown network: ${networkName}`);

  const chain = chains[net.chain];
  const profile = profiles[typeof net.profile === "function" ? net.profile() : net.profile];
  const rpcUrl = typeof net.rpcUrl === "function" ? net.rpcUrl() : net.rpcUrl;
  const label = typeof net.label === "function" ? net.label() : net.label;
  const mnemonic = process.env[profile.mnemonicEnvVar] || profile.fallbackMnemonic;

  return { chain, profile, rpcUrl, label, mnemonic, networkName };
}
```

### File: `hardhat.config.ts` (simplified)

```typescript
import * as dotenv from "dotenv";
import path from "node:path";
import type { HardhatUserConfig } from "hardhat/config";
import hardhatToolboxViem from "@nomicfoundation/hardhat-toolbox-viem";
import hardhatVerify from "@nomicfoundation/hardhat-verify";
import { chains } from "./config/chains.js";
import { networks, resolveNetwork } from "./config/resolve.js";

dotenv.config({ path: path.resolve(import.meta.dirname, "../../.env.local") });
dotenv.config({ path: path.resolve(import.meta.dirname, "../../.env") });

// Resolve active network (if specified)
const activeNetwork = process.env.HARDHAT_NETWORK;
if (activeNetwork && networks[activeNetwork]) {
  const resolved = resolveNetwork(activeNetwork);
  console.log(`🔧 ${resolved.label} | ${resolved.chain.name} (${resolved.chain.chainId}) | ${resolved.rpcUrl}`);
  if (!resolved.mnemonic) {
    console.warn(`⚠️  No mnemonic: set ${resolved.profile.mnemonicEnvVar} in .env`);
  }
}

// Build Hardhat network configs from our declarative definitions
function buildNetworks(): Record<string, any> {
  const result: Record<string, any> = {};
  for (const [name, net] of Object.entries(networks)) {
    const resolved = resolveNetwork(name);
    if (name === "hardhat") {
      result[name] = {
        type: "edr-simulated",
        chainType: resolved.chain.chainType,
        chainId: resolved.chain.chainId,
        accounts: resolved.mnemonic ? { mnemonic: resolved.mnemonic, count: 20 } : undefined,
      };
    } else {
      result[name] = {
        type: "http",
        chainType: resolved.chain.chainType,
        url: resolved.rpcUrl,
        chainId: resolved.chain.chainId,
        accounts: resolved.mnemonic ? { mnemonic: resolved.mnemonic, count: 20 } : undefined,
      };
    }
  }
  return result;
}

const config: HardhatUserConfig = {
  plugins: [hardhatToolboxViem, hardhatVerify],
  solidity: {
    npmFilesToBuild: [
      "@openzeppelin/contracts/proxy/ERC1967/ERC1967Proxy.sol",
      "@openzeppelin/contracts/proxy/beacon/BeaconProxy.sol",
      "@openzeppelin/contracts/proxy/beacon/UpgradeableBeacon.sol",
    ],
    compilers: [
      { version: "0.8.12", settings: { optimizer: { enabled: true, runs: 200 } } },
    ],
  },
  networks: buildNetworks(),
  verify: {
    etherscan: { apiKey: process.env.BASESCAN_API_KEY || "" },
  },
};

export default config;
```

## What This Fixes

| Problem | Before | After |
|---------|--------|-------|
| Fork logs wrong network | "localhost (31337)" for forkBaseSepolia | "Fork: Base Sepolia \| Base Sepolia (84532)" |
| Mnemonic selection fragile | Boolean flag chain across 3 functions | Declarative `profile: "staging"` per network |
| Adding a new network | Touch 5+ places (booleans, RPC, display, mnemonic) | Add one entry to `networks` |
| Duplicate `isBaseSepolia` | Two declarations in different scopes | Eliminated — no boolean flags |
| 276 lines of tangled logic | One file, everything interleaved | ~40 lines in config, rest in focused modules |
| Six Solidity compilers | Legacy versions for unused contracts | Single 0.8.12 (evaluate if others are truly needed) |

## Migration Steps

1. Create `config/` directory under `packages/contracts/`
2. Extract `chains.ts`, `profiles.ts`, `networks.ts`, `resolve.ts`
3. Rewrite `hardhat.config.ts` to use `buildNetworks()`
4. Update `deploy.ts` and `configure-ets.ts` to use `resolveNetwork()` instead of their own env detection
5. Verify all deployment targets still work: `pnpm test`, `pnpm deploy:localhost`, `pnpm deploy:fork:baseSepolia`
6. Audit Solidity compiler versions — remove any not needed by ETS contracts or their OZ deps
7. Update `CLAUDE.md` to document the new config model

## Risks

- **Hardhat 3 config API** — need to verify the `type`, `chainType`, `accounts` fields haven't changed from what we're using
- **Solidity compiler removal** — need to verify OZ deps don't require older compilers (likely they do for proxy contracts)
- **deploy.ts coupling** — the deploy script has its own environment detection logic that partially duplicates hardhat.config. Need to align both.

## Out of Scope

- SDK chain/transport/profile model (separate project, separate plan)
- Ignition module refactoring
- Deployment parameter validation (already done — `validate-upgrade-params.ts`)
