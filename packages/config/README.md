# @ethereum-tag-service/config

> Unified configuration system for the ETS monorepo

## Overview

This internal package provides a single source of truth for all configuration across the ETS monorepo. It replaces scattered `.env` files with a unified, type-safe configuration system.

## Features

- 🔧 **Type-safe configuration** with TypeScript interfaces
- 🌍 **Three environments**: local, staging, production
- 🔄 **Automatic environment detection** from multiple sources
- 📦 **Contract address management** integrated with deployments
- ⚡ **Hierarchical configuration** with environment overrides
- ✅ **Validation** with Zod schemas
- 🔒 **Secure credential handling** with clear separation

## Installation

This is a private package available only within the monorepo:

```json
// In your package.json
"dependencies": {
  "@ethereum-tag-service/config": "workspace:*"
}
```

Then run `pnpm install` from the monorepo root.

## Basic Usage

```typescript
import { getEnvironment, getNetwork, getContracts } from "@ethereum-tag-service/config";

// Get current environment configuration
const env = getEnvironment();
console.log(env.displayName); // "Local Development"
console.log(env.network.chainId); // 31337

// Get network configuration
const network = getNetwork();
console.log(network.rpcUrl); // "http://localhost:8545"

// Get contract addresses
const contracts = await getContracts();
console.log(contracts.token); // "0x..."
```

## Environment Detection

The package automatically detects the environment from (in priority order):
1. `ENVIRONMENT` env variable
2. `NODE_ENV` env variable
3. `HARDHAT_NETWORK` env variable
4. `NETWORK` env variable
5. Defaults to `"local"`

### Environment Mappings

| Environment | Chain | Chain ID | Network Name |
|------------|-------|----------|--------------|
| `local` | Localhost | 31337 | localhost |
| `baseSepolia` | Base Sepolia | 84532 | baseSepolia |
| `staging` | Base Sepolia | 84532 | baseSepolia |
| `production` | Base Mainnet | 8453 | base |

## Configuration Hierarchy

Configuration is loaded in this order (later overrides earlier):

1. **Default values** (in code)
2. **Root `.env`** (shared configuration)
3. **Environment-specific** (`.env.staging`, `.env.production`)
4. **Local overrides** (`.env.local` - gitignored)
5. **Runtime variables** (process.env)

## API Reference

### Core Functions

#### `getEnvironment(options?)`
Get the complete environment configuration.

```typescript
const env = getEnvironment();
// or with override
const env = getEnvironment({ environment: "staging" });
```

#### `getNetwork(options?)`
Get network configuration for the current environment.

```typescript
const network = getNetwork();
console.log(network.chainId); // 31337
```

#### `getContracts(options?)`
Get contract addresses for the current environment.

```typescript
const contracts = await getContracts();
console.log(contracts.token); // ETSToken address
```

#### `getTestConfig(options?)`
Get test-specific configuration.

```typescript
const testConfig = getTestConfig();
console.log(testConfig.timeouts.transaction); // 5000
```

### Subgraph Functions

#### `getSubgraphUrl(environment, options?)`
Get the subgraph URL for an environment.

```typescript
const url = getSubgraphUrl("staging");
const latestUrl = getSubgraphUrl("staging", { useLatest: true });
const specificUrl = getSubgraphUrl("staging", { version: "0.0.17" });
```

#### `getSubgraphConfig(environment, options?)`
Get full subgraph configuration including name and version label.

```typescript
const config = getSubgraphConfig("staging");
// { url, name, versionLabel, isLocal }
```

#### `getTargetSubgraphVersion(environment)`
Get the current target version for an environment.

```typescript
const version = getTargetSubgraphVersion("staging"); // "0.0.16"
```

### Validation

#### `validateEnvironment(env)`
Validate an environment configuration.

```typescript
import { validateEnvironment } from "@ethereum-tag-service/config";

const validation = validateEnvironment(env);
if (!validation.valid) {
  console.error(validation.errors);
}
```

#### `validateEnvVars(required)`
Check for required environment variables.

```typescript
import { validateEnvVars } from "@ethereum-tag-service/config";

const validation = validateEnvVars(["ALCHEMY_API_KEY", "MNEMONIC"]);
if (!validation.valid) {
  throw new Error(`Missing: ${validation.errors.join(", ")}`);
}
```

### Utility Functions

#### `logEnvironment(env?)`
Pretty-print environment configuration.

```typescript
import { logEnvironment } from "@ethereum-tag-service/config";
logEnvironment(); // Logs current environment
```

#### `isCI()`, `isDevelopment()`, `isProduction()`, `isTest()`
Check execution context.

```typescript
import { isCI, isDevelopment } from "@ethereum-tag-service/config";

if (isCI()) {
  // Running in CI environment
}
```

### Class Usage

For more control, use the `ETSConfig` class:

```typescript
import { ETSConfig } from "@ethereum-tag-service/config";

const config = ETSConfig.getInstance();

// Check feature flags
if (config.isFeatureEnabled("tagCoins")) {
  // TAG coins feature is enabled
}

// Log full configuration
config.logConfig();
```

## TypeScript Types

The package exports all configuration types:

```typescript
import type {
  Environment,
  EnvironmentName,
  NetworkConfig,
  ContractAddresses,
  ServiceConfig,
  TestConfig,
  WalletConfig
} from "@ethereum-tag-service/config";
```

## Testing

Different configurations for testing:

```typescript
// Unit tests (local)
const env = getEnvironment({ environment: "local" });

// Integration tests (staging)
const env = getEnvironment({ environment: "staging" });

// E2E tests (production read-only)
const env = getEnvironment({ environment: "production" });
```

## Migration Guide

### From scattered .env files:

**Before:**
```typescript
// In a consuming service
require('dotenv').config();
const chainId = process.env.CHAIN_ID;
const rpcUrl = process.env.RPC_URL;
```

**After:**
```typescript
import { getEnvironment } from "@ethereum-tag-service/config";

const env = getEnvironment();
const { chainId, rpcUrl } = env.network;
```

### From hardcoded values:

**Before:**
```typescript
const ALCHEMY_KEY = "your-alchemy-key";
const rpcUrl = `https://base-sepolia.g.alchemy.com/v2/${ALCHEMY_KEY}`;
```

**After:**
```typescript
import { getNetwork } from "@ethereum-tag-service/config";

const network = getNetwork();
const rpcUrl = network.rpcUrl; // Already includes API key
```

### For contract addresses:

**Before:**
```typescript
import { getContractAddresses } from "@ethereum-tag-service/contracts/deployments";
const addresses = getContractAddresses("localhost");
```

**After:**
```typescript
import { getContracts } from "@ethereum-tag-service/config";

const contracts = await getContracts(); // Auto-detects environment
```

## Environment Variables

### Required Variables

Set these in your `.env.local` (gitignored):

```bash
# Operational account keys (required for deploys and upgrades)
ETS_DEPLOYER_KEY=0x...   # Contract deployment + admin
ETS_PLATFORM_KEY=0x...   # Platform operations + fee collection

# API Keys
ALCHEMY_API_KEY="your-alchemy-key"

# Legacy (pool/test wallets only — positions 3+)
# STAGING_MNEMONIC="your staging mnemonic phrase"
```

### Account Resolution

**Operational accounts** (deployer, platform) use individual private keys set via `ETS_DEPLOYER_KEY` and `ETS_PLATFORM_KEY`. These are loaded by `packages/contracts/config/profiles.ts` and passed to Hardhat as the `accounts` array.

**Pool/test wallets** (positions 3+) still derive from `STAGING_MNEMONIC` via the legacy config package wallet configuration. This mnemonic is optional — only needed if running wallet pool or test scripts that use HD-derived positions.

**Local tests** use Hardhat's built-in default accounts (no env vars needed).

### Optional Overrides

```bash
# Override detected environment
ENVIRONMENT=staging

# Override RPC URLs
RPC_URL=http://localhost:8545
STAGING_RPC_URL=https://custom-rpc.example.com

# Temporal configuration
TEMPORAL_SERVER_URL=localhost:7233
TEMPORAL_CLOUD_URL=cloud.tmprl.cloud:7233
```

## Subgraph Configuration

The config package manages subgraph URLs with version pinning for safe deployments.

### Basic Usage

```typescript
import { getSubgraphUrl, getSubgraphConfig } from "@ethereum-tag-service/config";

// Get URL for current environment (uses pinned target version)
const url = getSubgraphUrl("staging");
// → https://api.studio.thegraph.com/query/87165/ets-base-sepolia-staging/version/v0.0.16

// Get full configuration
const config = getSubgraphConfig("staging");
// → { url, name: "ets-base-sepolia-staging", versionLabel: "v0.0.16", isLocal: false }

// Use "latest" (not recommended for production)
const latestUrl = getSubgraphUrl("staging", { useLatest: true });

// Use explicit version (for testing new deployments)
const testUrl = getSubgraphUrl("staging", { version: "0.0.17" });
```

### Target Versions

Each environment has a pinned "target version" - the blessed version that consumers should use:

| Environment | Target Version |
|-------------|----------------|
| local | dev |
| baseSepolia | 0.0.16 |
| staging | 0.0.16 |
| production | 0.0.16 |

Target versions are defined in `src/subgraph.ts` and updated after verifying a new deployment is stable.

### Environment Variable Overrides

Override target versions without code changes (useful for testing):

```bash
# Test a new staging deployment
SUBGRAPH_VERSION_STAGING=0.0.17 pnpm start

# Available overrides:
SUBGRAPH_VERSION_BASE_SEPOLIA=0.0.17
SUBGRAPH_VERSION_STAGING=0.0.17
SUBGRAPH_VERSION_PRODUCTION=0.0.17
```

### Upgrade Workflow

1. **Deploy new subgraph** via data-api (bumps `data-api/src/version.ts`). The version needs its entry in `apps/data-api/CHANGELOG.md` first; the deploy stops without it ([DEPLOYMENT-GUIDE.md, "Subgraph Schema Changes"](../../docs/deployment/DEPLOYMENT-GUIDE.md#subgraph-schema-changes))
2. **Test** with env var override: `SUBGRAPH_VERSION_STAGING=0.0.17`
3. **Verify** the new deployment is fully indexed and working
4. **Update** `TARGET_VERSIONS` in `src/subgraph.ts`
5. **Commit + deploy** consumers to use the new version

### Why Not "Latest"?

Using `version/latest` in production is risky because:
- After deploying, "latest" only points to the new version once indexing completes
- During indexing, "latest" still points to the previous version
- You want explicit control over when consumers switch versions

Pinning to specific versions ensures predictable behavior and coordinated upgrades.

## Security Notes

⚠️ **IMPORTANT**:

- Never commit `.env.local` or any file with real credentials
- Production mnemonics should use secure key management
- API keys should be kept secret and rotated regularly
- Use read-only mode for production testing

## Development

```bash
# Build the package
cd packages/config
pnpm build

# Test usage
node test-basic.js

# Test with different environment
ENVIRONMENT=staging node test-basic.js
```

## Troubleshooting

### Environment not detected correctly

Check environment variables in priority order:

```bash
echo $ENVIRONMENT
echo $NODE_ENV
echo $HARDHAT_NETWORK
echo $NETWORK
```

### Contract addresses not loading

Ensure contracts are deployed:

```bash
cd packages/contracts
pnpm deploy:localhost
```

### Missing environment variables

Check validation:

```typescript
import { validateEnvVars } from "@ethereum-tag-service/config";

const result = validateEnvVars(["ALCHEMY_API_KEY"]);
console.log(result.errors); // Shows what's missing
```

## Support

This is an internal package for the ETS monorepo. For issues or questions, contact the ETS development team.

---

*Part of the [Ethereum Tag Service](https://ets.xyz) monorepo*