<!-- last-verified: 2026-03-05 -->
# packages/config — Public Interface Specification

Unified configuration system for ETS monorepo.

**NPM package**: `@ethereum-tag-service/config`

## Stability

| Interface | Stability |
|-----------|-----------|
| `ETSConfig` class API | **Stable** — consumed by all services |
| Convenience functions (`getEnvironment`, `getNetwork`, etc.) | **Stable** |
| Type exports (`EnvironmentName`, `NetworkConfig`, etc.) | **Stable** |
| Chain/subgraph utilities | **Stable** |
| Internal config resolution logic | Internal |

## ETSConfig Class (Singleton)

```typescript
const config = ETSConfig.getInstance(options?: ConfigOptions);

// Methods
config.getEnvironment(): Environment
config.getEnvironmentName(): EnvironmentName
config.getNetwork(): NetworkConfig
config.getServices(): ServiceConfig
config.getWallet(): WalletConfig | undefined
config.getTestConfig(): TestConfig
config.getContracts(): Promise<ContractAddresses>
config.isFeatureEnabled(feature): boolean
config.logConfig(): void

// Static
ETSConfig.reset(): void  // Reset singleton (for testing)
```

## Convenience Functions

```typescript
function getEnvironment(options?: ConfigOptions): Environment
function getNetwork(options?: ConfigOptions): NetworkConfig
function getContracts(options?: ConfigOptions): Promise<ContractAddresses>
function getTestConfig(options?: ConfigOptions): TestConfig
function logEnvironment(env?: Environment): void
```

## Types

```typescript
type EnvironmentName = "local" | "baseSepolia" | "staging" | "production";

interface NetworkConfig {
  name: string;
  chainId: number;
  chain: Chain;
  rpcUrl: string;
  blockExplorer?: string;
  alchemyApiKey?: string;
  infuraApiKey?: string;
}

interface ContractAddresses {
  accessControls?: Address;
  core?: Address;
  token?: Address;
  target?: Address;
  channelFactory?: Address;
}

interface ServiceConfig {
  temporal?: { serverUrl: string; namespace: string; taskQueue: string; };
  subgraph?: { url: string; };
  offchainApi?: { url: string; };
  arweave?: { gateway: string; };
  ipfs?: { gateway: string; };
}

interface TestConfig {
  readOnly: boolean;
  requiresLocalStack: boolean;
  skipSlowTests: boolean;
  timeouts: { transaction: number; tagCreation: number; };
  validation: { checkHardhat: boolean; checkTemporal: boolean; checkSubgraph: boolean; };
}

interface ValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

enum ConfigPriority { DEFAULTS, ROOT_ENV, NETWORK_ENV, LOCAL_ENV, RUNTIME }
```

## Exported Utility Functions

**Environment/config loading:**
- `detectEnvironment`, `getEnvironmentConfig`, `loadEnvironmentVariables`, `mergeWithEnvironment`, `requireEnv`, `getEnv`

**Runtime mode helpers:**
- `isCI`, `isDevelopment`, `isProduction`, `isTest`

**Contract helpers:**
- `getContractConfig`, `validateContracts`, `requireContract`, `getContractABIs`

**Validation helpers:**
- `validateEnvVars`, `validateEnvironment`

## Chain Utilities

```typescript
type SupportedChainId = "8453" | "84532" | "31337";
const chains: Record<SupportedChainId, Chain>;  // base, baseSepolia, hardhat

function getChainById(chainId: SupportedChainId): Chain
function getExplorerUrl(chainId: SupportedChainId, type: "tx" | "address", hash: string): string
function getAlchemyRpcUrl(chainId: AlchemySupportedChainId): string
function getAlchemyRpcUrlById(chainId: AlchemySupportedChainId, alchemyKey: string): string
```

## Subgraph Utilities

```typescript
interface SubgraphConfig {
  url: string;
  name: string;
  versionLabel: string;
  isLocal: boolean;
}

interface SubgraphUrlOptions {
  version?: string;      // Specific version (e.g., "0.0.17")
  useLatest?: boolean;   // Use "latest" instead of pinned
  subgraphName?: string; // Override subgraph name
}

function getSubgraphUrl(environment: EnvironmentName, options?: SubgraphUrlOptions): string
function getSubgraphConfig(environment: EnvironmentName, options?: SubgraphUrlOptions): SubgraphConfig
function getTargetSubgraphVersion(environment: EnvironmentName): string
function getSubgraphName(environment: EnvironmentName): string
function getGraphStudioQueryKey(): string
```

**Subgraph Names:**

| Environment | Subgraph Name |
|-------------|---------------|
| `local` | `ets-local` |
| `baseSepolia` | `ets-base-sepolia-staging` |
| `staging` | `ets-base-sepolia-staging` |
| `production` | `ets-base-production` |

## Behavioral Contracts

- **Environment resolution**: Input optional override + runtime env (`ENVIRONMENT`, `NODE_ENV`, `HARDHAT_NETWORK`, `NETWORK`) → output normalized ETS environment.
- **Config loading**: Input config options and env files → output merged, typed configuration model. Side effects: loads env vars into process environment.
- **Contract resolution**: Input environment model → output contract address map and ABI map. Throws or returns empty data when deployments unavailable.
- **Validation**: Input environment objects or required env var names → output `{ valid, errors, warnings }`. No side effects.

## Dependencies

- Depends on `dotenv`, `zod`, `viem`.
- Depends on `@ethereum-tag-service/contracts` for runtime deployment/ABI lookup.
- Consumed by services and tooling across the ETS monorepo.

## Changed By

Update this spec when modifying:
- `src/config.ts` or `src/ETSConfig.ts` — class API or type changes
- `src/chains.ts` — new chain support
- `src/subgraph.ts` — subgraph URL patterns or version changes
- `src/index.ts` — new public exports
