# Issue #547.11: Wallet Pool - Architecture Analysis

## Overview

```yaml
id: #547.11
status: IN_PROGRESS
priority: HIGH
dependencies: ["#547.9"]
estimated: "1-2 days"
type: "Implementation"
objective: "Increase throughput with a pool of wallets and round-robin assignment"
epic: #547
phase: "Phase 7"
branch: feature/547.11-wallet-pool
started_date: 2026-01-19
```

**Problem**: Single-wallet execution limits throughput due to nonce serialization. Each role (EventProcessor, Clanker, Tagcaster) needs multiple wallets for concurrent on-chain transactions.

**Current State**:
- Single mnemonic with positions 0-4
- Position 0: ETSAdmin (deployments, upgrades, settings)
- Position 1: ETSPlatform (revenue accrual)
- Position 2: ETSEventProcessor (high volume - target enrichment)
- Position 3: ETSClanker (throttled - coin deployment)
- Position 4: ETSTagcaster (high volume - Farcaster tagging)

---

## Current Wallet Infrastructure

### HD Wallet Derivation (`apps/temporal-processor/src/config/index.ts`)

```typescript
const derivePrivateKey = (mnemonic: string, position: number): Hex => {
  const seed = mnemonicToSeedSync(mnemonic);
  const hdKey = HDKey.fromMasterSeed(seed);
  const path = `m/44'/60'/0'/0/${position}`; // Standard Ethereum HD path
  const derivedKey = hdKey.derive(path);
  return `0x${Buffer.from(derivedKey.privateKey).toString("hex")}` as Hex;
};
```

### Nonce Management Strategy

**Design Decision**: Fresh RPC queries + exponential backoff (NOT NonceManager)

```typescript
// From src/utils/transactionManager.ts
const nonce = await publicClient.getTransactionCount({
  address: options.account,
  blockTag: "pending", // Include pending transactions
});
```

**Why?** NonceManager state can become stale during retries. Fresh queries are more reliable.

### Mutex-Based Serialization

Three independent mutexes - one per wallet:
- `deploymentMutex` - Clanker wallet (position 3)
- `enrichmentMutex` - EventProcessor wallet (position 2)
- `taggingMutex` - Tagcaster wallet (position 4)

**Key insight**: Different wallets can execute in parallel. Within each wallet, operations are serialized.

---

## Architecture Options for Wallet Pool

### Option 1: Dedicated Mnemonics Per Role

```
EVENTPROCESSOR_MNEMONIC → positions 0, 1, 2, ... (all enrichment wallets)
CLANKER_MNEMONIC → positions 0, 1, 2, ... (all coin deployment wallets)
TAGCASTER_MNEMONIC → positions 0, 1, 2, ... (all tagging wallets)
```

**Pros**:
- Independent scaling per role
- Independent rotation/compromise isolation
- Cleaner horizontal scaling (each worker type gets its mnemonic)
- Natural fit for role-based auto-scaling

**Cons**:
- 3x secrets management overhead
- More env vars, more complexity in config
- Initial setup more complex

### Option 2: Reserved Position Ranges (Single Mnemonic)

```
0-9:   Reserved (admin, platform, future)
10-19: ETSEventProcessor pool (10 wallets)
20-29: ETSClanker pool (10 wallets)
30-39: ETSTagcaster pool (10 wallets)
```

**Pros**:
- Single mnemonic, minimal config change
- Already have the infrastructure
- Simple mental model

**Cons**:
- Single point of compromise
- Arbitrary ranges feel brittle
- Harder to scale beyond initial allocation

### Option 3: Hybrid (Recommended for MVP)

```
Development/Staging: Single mnemonic with reserved ranges
Production: Dedicated mnemonics per role (when needed)
```

**Pros**:
- Simple for dev/staging
- Production-ready path when needed
- Minimal initial complexity

**Cons**:
- Environment-specific logic
- Config complexity increases later

---

## Wallet Pool Implementation Design

### Config Changes

```typescript
// New config structure
interface WalletPoolConfig {
  eventProcessor: {
    mnemonic?: string;          // Dedicated mnemonic (Option 1)
    startPosition?: number;     // Or range in shared mnemonic (Option 2)
    poolSize: number;           // Number of wallets in pool
  };
  clanker: { /* same */ };
  tagcaster: { /* same */ };
}
```

### WalletPool Class

```typescript
class WalletPool {
  private wallets: PrivateKeyAccount[];
  private mutexes: Map<Address, Mutex>;
  private currentIndex: number = 0;

  // Round-robin selection
  async acquireWallet(): Promise<{ account: PrivateKeyAccount; release: () => void }> {
    const wallet = this.wallets[this.currentIndex];
    this.currentIndex = (this.currentIndex + 1) % this.wallets.length;

    const mutex = this.mutexes.get(wallet.address)!;
    const release = await mutex.acquire();

    return { account: wallet, release };
  }
}
```

### Activity Integration

```typescript
// Before (single wallet)
const account = privateKeyToAccount(config.blockchain.clankerPrivateKey);
return await deploymentMutex.runExclusive(async () => { ... });

// After (wallet pool)
const { account, release } = await clankerWalletPool.acquireWallet();
try {
  return await executeDeployment(account, ...);
} finally {
  release();
}
```

---

## Fly.io Deployment Considerations

### Current State
- Single machine in SJC region
- DynamoDB checkpoint (completed in #547.2)
- Single-worker mode enforced

### Secrets Management

```bash
# Option 1: Multiple mnemonics
flyctl secrets set \
  EVENTPROCESSOR_MNEMONIC="..." \
  CLANKER_MNEMONIC="..." \
  TAGCASTER_MNEMONIC="..."

# Option 2: Single mnemonic + config
flyctl secrets set STAGING_MNEMONIC="..."
# Pool config via env vars or fly.toml
```

### Horizontal Scaling Path

1. **Wallet Pool** (this issue) - More wallets per worker
2. **Leader Election** (#547.4) - Coordinate event listening
3. **Multi-Region** (#547.6) - Geographic redundancy

---

## Decisions Made

1. **Architecture**: Option 2 - Reserved position ranges in single mnemonic
2. **Pool sizes**: 3 wallets for EventProcessor only (positions 10-12)
3. **Funding**: Manual monitoring + alerts (MVP)
4. **Scope limitation**: Only EventProcessor can use wallet pool due to:
   - Clanker: Must maintain single identity in Clanker ecosystem
   - Tagcaster: Channel owner authorization required (contract change needed)

### Position Allocation

```
Existing (unchanged):
  0: ETSAdmin
  1: ETSPlatform
  2: ETSEventProcessor (legacy single wallet)
  3: ETSClanker ← MUST STAY SINGLE (identifies ETS in Clanker ecosystem)
  4: ETSTagcaster ← MUST STAY SINGLE (Channel owner restriction)
  5-9: Reserved for future

New wallet pools:
  10-12: ETSEventProcessor pool (3 wallets)
```

**Important Constraints**:

1. **ETSClanker (position 3)**: Cannot use wallet pool - this address identifies ETS in the Clanker ecosystem. All TAG coin deployments must come from the same address.

2. **ETSTagcaster (position 4)**: Cannot use wallet pool - only the Channel owner can create tagging records on behalf of users. Would require smart contract changes to allow multiple operators.

**Result**: Wallet pooling only applies to:
- **ETSEventProcessor** - Target enrichment (high volume) ✓

**TODO (Future)**: Modify ETSChannel contract to support multiple authorized operators for Tagcaster wallet pooling.

---

## Files to Modify

| File | Change |
|------|--------|
| `apps/temporal-processor/src/config/index.ts` | Add wallet pool config |
| `apps/temporal-processor/src/utils/walletPool.ts` | NEW - WalletPool class |
| `apps/temporal-processor/src/activities/targetEnrichmentActivities.ts` | Use EventProcessor pool |

**Unchanged** (ownership constraints):
- `apps/temporal-processor/src/activities/deployClankerDirectActivity.ts` - Clanker identity
- `apps/temporal-processor/src/activities/deployClankerActivity.ts` - Clanker identity
- `apps/temporal-processor/src/activities/metadataActivities.ts` - Clanker identity
- `apps/temporal-processor/src/activities/tagcasterActivities.ts` - Channel owner only

---

## Implementation Plan

### Step 1: Create WalletPool utility
**File**: `apps/temporal-processor/src/utils/walletPool.ts`

**Dependencies** (exact import sources):
```typescript
// Wallet derivation - reuse existing helper from config
import { derivePrivateKey } from "../config/index.js"; // Export this function (currently private)

// Mutex - existing pattern from targetEnrichmentActivities.ts:17
import { Mutex } from "async-mutex";

// Logger - existing pattern from all activities/handlers
import { getComponentLogger } from "./logger.js";
const logger = getComponentLogger("WalletPool");

// Viem - create publicClient inline (pattern from handlers/eventRecovery.ts:56)
import { createPublicClient, http, formatEther, parseEther, type Address } from "viem";
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";

// Chain config - existing utility
import { getChain } from "./chainConfig.js";
```

**Mnemonic source** (how pool gets the mnemonic for derivation):
```typescript
// In walletPool.ts - get mnemonic from ETSConfig (same source as config/index.ts:142)
import { ETSConfig } from "@ethereum-tag-service/config";

// In WalletPool constructor:
const etsConfig = ETSConfig.getInstance();
const wallet = etsConfig.getWallet();
if (!wallet?.mnemonic) {
  throw new Error("Wallet pool requires mnemonic configuration");
}
// Use wallet.mnemonic with derivePrivateKey() for each position
```

**Module exports** (lifecycle and visibility):
```typescript
// Singleton instance - initialized lazily by initializeWalletPools()
let eventProcessorPool: WalletPool | null = null;

// Called from worker.ts after config load
export async function initializeWalletPools(config: Config): Promise<void> {
  const poolConfig = config.walletPools?.eventProcessor;
  if (poolConfig && poolConfig.poolSize > 0) {
    eventProcessorPool = new WalletPool(config, poolConfig);
    logger.info({ poolSize: poolConfig.poolSize }, "EventProcessor wallet pool initialized");
  } else {
    logger.info("EventProcessor wallet pool disabled (poolSize=0 or not configured)");
  }
}

// Exported for use in activities - returns null if pool disabled
export function getEventProcessorPool(): WalletPool | null {
  return eventProcessorPool;
}

// Helper to check if pool is enabled (convenience for activities)
export function isEventProcessorPoolEnabled(): boolean {
  return eventProcessorPool !== null;
}
```

**WalletPool class implementation**:
- Constructor taking config + pool config (startPosition, poolSize)
- `acquireWallet()` - round-robin selection with per-wallet mutex
- `isEnabled()` - returns true if pool is initialized
- `getPoolStatus()` - for monitoring/logging
- `checkBalances()` - balance monitoring (see Step 4)

**Logging requirement** (for "round-robin and logged" acceptance criterion):
```typescript
// In acquireWallet(), after selecting wallet:
logger.info({
  walletIndex: this.currentIndex,
  walletAddress: wallet.address,
  poolSize: this.wallets.length,
  action: "wallet-acquired",
}, "Acquired wallet from pool");
```

**Reference pattern - existing mutex usage** (`src/activities/targetEnrichmentActivities.ts:17`):
```typescript
import { Mutex } from "async-mutex";
const enrichmentMutex = new Mutex();
// Used with: enrichmentMutex.runExclusive(async () => { ... })
```

The wallet pool should create one Mutex per wallet address in its internal `Map<Address, Mutex>`.

### Step 2: Update config
**File**: `apps/temporal-processor/src/config/index.ts`

**Type extensions** (add to Config interface at line 56):
```typescript
// Add to existing Config interface (line 56-126)
export interface WalletPoolConfig {
  startPosition: number;
  poolSize: number;
}

export interface Config {
  // ... existing fields ...

  // Wallet pool configuration (#547.11)
  walletPools?: {
    eventProcessor: WalletPoolConfig;
  };
}
```

**Export `derivePrivateKey`** (line 129 - currently private, needs export):
```typescript
// Change from: const derivePrivateKey = ...
// To: export const derivePrivateKey = ...
export const derivePrivateKey = (mnemonic: string, position: number): Hex => {
  // ... existing implementation ...
};
```

**Add wallet pool config function** (after `getPrivateKeys()`, ~line 170):
```typescript
const getWalletPoolConfig = (): Config["walletPools"] => {
  const poolSize = Number.parseInt(process.env.EVENTPROCESSOR_POOL_SIZE || "0", 10);
  // poolSize=0 means disabled (backward compatible single-wallet mode)
  // poolSize>0 enables pool with wallets at positions 10, 11, 12, ...
  if (poolSize <= 0) return undefined;

  return {
    eventProcessor: {
      startPosition: 10,
      poolSize: Math.max(0, Math.min(poolSize, 10)), // Cap at 10 wallets
    },
  };
};
```

**Wire into config return** (in `createConfig()`, ~line 258):
```typescript
return {
  // ... existing fields ...
  walletPools: getWalletPoolConfig(),
};
```

**Default behavior**:
- `EVENTPROCESSOR_POOL_SIZE` unset or `0` → `walletPools` is `undefined`, use legacy single wallet (position 2)
- `EVENTPROCESSOR_POOL_SIZE=3` → `walletPools.eventProcessor` defined, use pool of 3 wallets (positions 10-12)

### Step 3: Update activities to use wallet pool
**File**: `src/activities/targetEnrichmentActivities.ts`

**Current pattern** (lines 104-129):
```typescript
return await enrichmentMutex.runExclusive(async () => {
  const privateKey = config.blockchain.eventProcessorPrivateKey;
  const account = privateKeyToAccount(privateKey as `0x${string}`);
  // ... transaction logic (lines 130-193)
});
```

**New pattern** (conditionally use pool if enabled):
```typescript
// Add imports at top (after line 6)
import { getEventProcessorPool, isEventProcessorPoolEnabled } from "../utils/walletPool.js";

// Replace the entire callEnrichTargetOnChain function body (lines 104-228):
export async function callEnrichTargetOnChain(params: {
  targetId: string;
  metadata: ETSTargetMetadata;
  idempotencyKey?: string;
}): Promise<EnrichmentEventResult> {
  const config = await getConfig();
  const pool = getEventProcessorPool();

  if (pool) {
    // Pool mode: acquire wallet, execute, release
    const { account, release } = await pool.acquireWallet();
    try {
      return await doEnrichTargetTransaction(account, config, params);
    } finally {
      release();
    }
  } else {
    // Legacy single-wallet mode: use mutex
    return await enrichmentMutex.runExclusive(async () => {
      const privateKey = config.blockchain.eventProcessorPrivateKey;
      if (!privateKey) {
        return { transactionHash: "0x0" as Hash, status: "failed", error: "No private key configured" };
      }
      const account = privateKeyToAccount(privateKey as `0x${string}`);
      return await doEnrichTargetTransaction(account, config, params);
    });
  }
}

// Extract transaction logic to helper (avoids duplication):
async function doEnrichTargetTransaction(
  account: PrivateKeyAccount,
  config: Config,
  params: { targetId: string; metadata: ETSTargetMetadata; idempotencyKey?: string }
): Promise<EnrichmentEventResult> {
  // Move existing logic from lines 130-227 here (wallet/public client creation,
  // metadata encoding, simulateContract, writeContract, waitForTransactionReceipt)
  // This is a pure refactor - no behavior change
}
```

**Note**: `doEnrichTargetTransaction` is a private helper within the same file - it extracts the transaction logic from the existing `callEnrichTargetOnChain` function to avoid code duplication between pool and legacy modes.

**NOT modified** (ownership constraints):
- `src/activities/deployClankerDirectActivity.ts` - Clanker identity
- `src/activities/deployClankerActivity.ts` - Clanker identity
- `src/activities/metadataActivities.ts` - Clanker identity
- `src/activities/tagcasterActivities.ts` - Channel owner only

### Step 4: Add balance monitoring
**File**: `apps/temporal-processor/src/utils/walletPool.ts`

**Integration point**: `apps/temporal-processor/src/worker.ts` (line 107, `startWorker()`)

Wire balance checks after config load, before workers start:
```typescript
// Add import at top of worker.ts
import { initializeWalletPools, getEventProcessorPool } from "./utils/walletPool.js";

// In startWorker(), after line 115 (const config = await getConfig();)
// Initialize wallet pools (no-op if poolSize=0)
await initializeWalletPools(config);

// Check balances on startup (only if pool is enabled)
const pool = getEventProcessorPool();
if (pool) {
  await pool.checkBalances();

  // Schedule periodic checks (every 10 minutes) - only if pool enabled
  setInterval(() => {
    pool.checkBalances().catch((err) => {
      logger.error({ error: err }, "Balance check failed");
    });
  }, 10 * 60 * 1000);
} else {
  logger.info("Wallet pool disabled - skipping balance monitoring");
}
```

**Null safety**: When pool is disabled (`EVENTPROCESSOR_POOL_SIZE=0` or unset):
- `initializeWalletPools()` logs "pool disabled" and returns
- `getEventProcessorPool()` returns `null`
- Balance check scheduling is skipped entirely
- Activities fall back to legacy single-wallet mode with mutex

**Balance check implementation** (in walletPool.ts):
```typescript
async checkBalances(): Promise<void> {
  const threshold = parseEther("0.01"); // 0.01 ETH warning threshold
  for (const wallet of this.wallets) {
    const balance = await publicClient.getBalance({ address: wallet.address });
    if (balance < threshold) {
      logger.warn({
        address: wallet.address,
        balance: formatEther(balance),
        threshold: "0.01 ETH",
      }, "Wallet balance below threshold");
    }
  }
}
```

### Step 5: Update environment template
**File**: `.env.template` (add to Section 6: Queue Partitioning)

```bash
# ========================================
# SECTION 6: Queue Partitioning (Optional)
# ========================================
# ...existing content...

# Wallet Pool Configuration (#547.11)
# Number of wallets in EventProcessor pool (positions 10-N)
# Set to 0 or omit to use legacy single-wallet mode
# EVENTPROCESSOR_POOL_SIZE=3
```

### Step 6: Fund new wallet positions
**Manual step** after deployment:
- Derive addresses for positions 10-12 (EventProcessor pool)
- Fund each with initial ETH (suggest 0.05 ETH each for staging)
- Total: 3 new wallets to fund

**Derivation script** (add to `scripts/wallet/`):
```bash
# Use existing HD wallet tooling to derive addresses
# Path: m/44'/60'/0'/0/10, m/44'/60'/0'/0/11, m/44'/60'/0'/0/12
```

---

---

## Plan Review (ets-plan-reviewer)

**Review 1 verdict**: REJECT

**Gaps identified (Review 1)**:
1. ~~Missing: Where to wire `checkBalances()` (file/entrypoint, scheduling mechanism)~~ → Resolved: `worker.ts:startWorker()`, use `setInterval`
2. ~~Missing: Config/env parsing pattern reference and default behavior~~ → Resolved: Follow `getPrivateKeys()` pattern, `poolSize=0` means disabled
3. ~~Missing: Existing mutex usage reference for alignment~~ → Resolved: `targetEnrichmentActivities.ts:17`, `Mutex` from `async-mutex`
4. ~~Missing: Updates to `.env.template`~~ → Resolved: Added Step 5 with exact content

**Review 2 verdict**: REJECT

**Gaps identified (Review 2)**:
1. ~~Missing: Wallet derivation helper reference~~ → Resolved: Export `derivePrivateKey` from `config/index.ts`
2. ~~Missing: Config types/exports for pool config~~ → Resolved: Add `WalletPoolConfig` interface, extend `Config` interface
3. ~~Missing: publicClient and logger sources~~ → Resolved: Added exact import sources in Step 1
4. ~~Missing: initializeWalletPools ownership/visibility~~ → Resolved: Added module exports section with lifecycle
5. ~~Missing: Logging requirement for round-robin~~ → Resolved: Added specific log message and fields

**Review 3 verdict**: REJECT

**Gaps identified (Review 3)**:
1. ~~Missing: Mnemonic source for pool derivation~~ → Resolved: Use `ETSConfig.getInstance().getWallet().mnemonic`
2. ~~Missing: Wallet pool API consistency~~ → Resolved: Use `getEventProcessorPool()` everywhere with null checks
3. ~~Missing: executeEnrichment() definition~~ → Resolved: Renamed to `doEnrichTargetTransaction()`, defined as private helper
4. ~~Missing: checkBalances() null safety~~ → Resolved: Guard with `if (pool)` before scheduling

**Review 4 verdict**: **APPROVE** ✓

**Summary**:
- Clarity: Specific files, imports, and code changes make execution straightforward
- Verifiability: Acceptance criteria and verification steps are concrete and observable
- Completeness: Covers config, activity integration, monitoring, and env updates with no blocking gaps
- Big Picture: Clear problem statement, decision rationale, and scoped rollout path

**Current status**: Plan approved - ready for implementation.

---

## Acceptance Criteria

- [ ] Multiple wallets can submit transactions concurrently
- [ ] No nonce collisions under load
- [ ] Wallet selection is round-robin and logged
- [ ] Pool sizes configurable via environment variables
- [ ] Balance warnings logged when wallets run low

---

## Verification Steps

1. Deploy to staging with 3-wallet pools
2. Trigger multiple concurrent TagCreated events
3. Verify logs show different wallet addresses being used
4. Confirm no nonce collision errors
5. Verify balance warning triggers when wallet is low
6. Run `/scripts/temporal/tp-metrics.sh` to monitor throughput improvement

---

## Step 7: Pool Wallet Role Assignment

**Problem**: Pool wallets need `EVENT_PROCESSOR_ROLE` on ETSAccessControls contract to call `enrichTarget()`. Without this role, transactions revert with `AccessDenied`.

**Solution**: Create `grant-pool-roles.ts` script to grant roles to pool wallets on existing deployments.

### File to Create

**File**: `packages/contracts/scripts/deployment/grant-pool-roles.ts`

### Implementation Plan

**Reference pattern**: `configure-ets.ts:225-242` (existing EVENT_PROCESSOR_ROLE grants)

```typescript
#!/usr/bin/env tsx
/**
 * Grant EVENT_PROCESSOR_ROLE to wallet pool addresses
 *
 * Usage:
 *   # Local Anvil fork:
 *   HARDHAT_NETWORK=baseSepolia npx hardhat run scripts/deployment/grant-pool-roles.ts --network forkBaseSepolia
 *
 *   # Live Base Sepolia:
 *   HARDHAT_NETWORK=baseSepolia npx hardhat run scripts/deployment/grant-pool-roles.ts --network baseSepolia
 */

// 1. Load deployed contract addresses (same pattern as configure-ets.ts)
// 2. Get ETSAccessControls contract instance
// 3. Get EVENT_PROCESSOR_ROLE hash
// 4. Derive pool wallet addresses from mnemonic (positions 10-N based on EVENTPROCESSOR_POOL_SIZE)
// 5. For each pool wallet:
//    - Check if already has role (skip if true)
//    - Grant role using adminAccount (ETSAdmin or ETSPlatform)
//    - Wait for transaction receipt
//    - Log success
```

**Key imports** (from configure-ets.ts):
```typescript
import hardhat from "hardhat";
import { getETSAccounts } from "../../utils/accounts.js";
import { HDKey } from "@scure/bip32";
import { mnemonicToSeedSync } from "@scure/bip39";
```

**Pool size detection**:
```typescript
// Read from env or default to 3
const poolSize = Number.parseInt(process.env.EVENTPROCESSOR_POOL_SIZE || "3", 10);
const startPosition = 10;
```

**Expansion procedure** (3 → 6 wallets):
1. Set `EVENTPROCESSOR_POOL_SIZE=6` in env
2. Run `grant-pool-roles.ts` - grants roles to positions 13, 14, 15 (10-12 already have roles)
3. Fund new wallets (manual - use faucet or transfer)
4. Update `apps/explorer/lib/status.ts` with new addresses (manual)
5. Restart Temporal Processor with `EVENTPROCESSOR_POOL_SIZE=6`

### Acceptance Criteria (Step 7)

- [ ] Script grants EVENT_PROCESSOR_ROLE to pool wallets
- [ ] Script skips wallets that already have the role (idempotent)
- [ ] Script works for both local Anvil and live networks
- [ ] Script reads pool size from EVENTPROCESSOR_POOL_SIZE env var
