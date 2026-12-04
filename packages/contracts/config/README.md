<!-- last-reviewed: 2026-03-24 -->
# Hardhat Configuration Model

The Hardhat configuration is split into four declarative modules that separate **what chain** you're targeting, **what credentials** to use, **how to connect**, and **how to resolve** the combination at runtime.

## Why This Structure

The previous `hardhat.config.ts` was 276 lines of tangled boolean flags (`isBaseSepolia`, `isForkBaseSepolia`, `isStaging`, `isProduction`, `isLocal`) that conflated four distinct concepts. Adding a new network or changing credential handling meant touching 5+ places. This model makes each concern explicit and independently extensible.

## Architecture

```
hardhat.config.ts          ← 44 lines, imports buildNetworks() and logActiveNetwork()
    ↓
config/resolve.ts          ← resolves a network name → complete config (chain + profile + RPC + accounts)
    ↓
config/networks.ts         ← declares each Hardhat network as a combination of chain + profile + transport
    ↓         ↓
config/chains.ts     config/profiles.ts
(what chain)         (what credentials)
```

## The Four Modules

### `chains.ts` — What blockchain

Static chain definitions. Each entry declares a chain ID, name, chain type (L1 or OP Stack L2), and optional block explorer URL.

```typescript
export const CHAINS = {
  localhost:   { chainId: 31337, name: "Localhost",    chainType: "l1" },
  baseSepolia: { chainId: 84532, name: "Base Sepolia", chainType: "op", blockExplorer: "..." },
  base:        { chainId: 8453,  name: "Base",         chainType: "op", blockExplorer: "..." },
};
```

**To add a new chain**: Add an entry here. No other file needs to change unless you also need a new network.

### `profiles.ts` — What credentials

Deployment profiles define how accounts are sourced. Two modes:

| `accountSource` | Behavior |
|-----------------|----------|
| `"hardhat-defaults"` | Hardhat generates 20 default accounts (test mnemonic). Used only for the in-process `hardhat` network during tests. |
| `"private-keys"` | Reads 2 private keys from env vars (`ETS_DEPLOYER_KEY`, `ETS_PLATFORM_KEY`). Used for all real operations. |

All non-test profiles (`local`, `staging`, `production`) use the same env var names. The distinction between staging and production happens at the `.env.local` level on each machine, not in the profile definition — you never run both from the same machine simultaneously.

**To add a new profile**: Add an entry to `DEPLOYMENT_PROFILES`. If it uses different env var names, define new `keyEnvVars`.

### `networks.ts` — How to connect

Each Hardhat network is a declarative combination of chain + profile + transport + RPC URL:

```typescript
forkBaseSepolia: {
  chain: "baseSepolia",       // → chains.ts
  profile: "staging",         // → profiles.ts
  rpcUrl: "http://127.0.0.1:8545",
  label: "Fork: Base Sepolia",
  transport: "http",
}
```

**Dynamic resolution**: Some fields accept functions instead of static strings. The `base` network uses functions to resolve profile (staging vs production based on `DEPLOYMENT_ID`) and RPC URL (from env vars):

```typescript
base: {
  chain: "base",
  profile: resolveBaseProfile,   // (env) => env.DEPLOYMENT_ID === "production" ? "production" : "staging"
  rpcUrl: resolveBaseRpc,        // (env) => env.PRODUCTION_RPC_URL || `https://.../${env.INFURA_API_KEY}`
  label: resolveBaseLabel,
  transport: "http",
}
```

**To add a new network**: Add one entry here. Pick a chain, a profile, an RPC URL, and a transport type. That's it — `resolve.ts` and `hardhat.config.ts` handle the rest automatically.

### `resolve.ts` — Puts it all together

The resolution engine. Two main exports:

- **`buildNetworks()`** — Called by `hardhat.config.ts`. Iterates all networks, resolves each one, and produces the Hardhat `networks` config object. For `"private-keys"` profiles, reads PKs from env and passes them as `accounts: [pk1, pk2, pk3]`. For `"hardhat-defaults"`, omits `accounts` entirely (Hardhat provides its own 20 test accounts).

- **`logActiveNetwork()`** — Called once at config load. If `HARDHAT_NETWORK` is set, logs the resolved configuration (profile, chain, RPC, account status). Errors loudly if PKs are missing for a non-test profile.

**`resolveNetwork(name, env)`** is also exported for use by deployment scripts that need to inspect the resolved config without going through Hardhat's runtime.

## Account Resolution

When a profile has `accountSource: "private-keys"`:

1. `resolveAccounts()` reads the env vars specified in `keyEnvVars`
2. If any are missing, returns `{ accounts: undefined, missingKeys: ["ETS_DEPLOYER_KEY", ...] }`
3. `buildNetworks()` logs an error for missing keys but still produces the network entry (Hardhat needs all networks defined at config load, even if you won't use that network)
4. `logActiveNetwork()` also errors on missing keys when the active network requires them

The account array order matches the role mapping in `utils/accounts.ts`:
- `accounts[0]` → ETSAdmin (deployer)
- `accounts[1]` → ETSPlatform

## The `HARDHAT_NETWORK` Env Var

Hardhat has a subtlety: `process.env.HARDHAT_NETWORK` is only set when you use the env var prefix pattern, not the `--network` flag. This matters because the config file runs before Hardhat selects the network.

```bash
# CORRECT — HARDHAT_NETWORK is set during config load, PKs are resolved
HARDHAT_NETWORK=baseSepolia npx hardhat ignition deploy ...

# WRONG — HARDHAT_NETWORK is empty during config load, default accounts used
npx hardhat ignition deploy ... --network baseSepolia
```

The `logActiveNetwork()` function only fires when `HARDHAT_NETWORK` is set, which is by design — it means you get the configuration log exactly when it matters.

## Adding a New Network (Walkthrough)

Example: Adding a `forkBase` network for Anvil forks of Base Mainnet.

1. Chain already exists (`base` in `chains.ts`) — no change needed
2. Profile already exists (`staging` in `profiles.ts`) — forks use staging credentials
3. Add to `networks.ts`:

```typescript
forkBase: {
  chain: "base",
  profile: "staging",
  rpcUrl: "http://127.0.0.1:8545",
  label: "Fork: Base Mainnet",
  transport: "http",
},
```

4. Done. `buildNetworks()` automatically includes it. Use with `HARDHAT_NETWORK=forkBase`.

## Type Safety

All modules use `as const satisfies Record<string, T>` to get both:
- **Literal type inference** — `CHAINS.baseSepolia.chainId` is type `84532`, not `number`
- **Shape validation** — TypeScript errors if an entry is missing required fields

The `NetworkName`, `ChainName`, and `DeploymentProfileName` types are derived from the object keys, so adding a new entry automatically extends the union type.
