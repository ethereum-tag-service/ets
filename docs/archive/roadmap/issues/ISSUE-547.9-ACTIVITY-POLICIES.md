# Issue #547.9: Activity Policies

## Overview

```yaml
id: #547.9
status: IN_PROGRESS
priority: HIGH
dependencies: ["#547.7"]
estimated: "1 day"
type: "Implementation"
objective: "Standardize activity timeouts and retry policies across TP"
epic: #547
phase: "Phase 5"
branch: feature/547.9-activity-policies
started_date: 2026-01-16
```

## Problem Statement

Activities currently use inconsistent retry/timeout behavior. This leads to long tail failures, queue congestion, and unpredictable recovery behavior.

## Deliverables

- [ ] Default timeout policy per activity class (RPC, HTTP, on-chain tx)
- [ ] Bounded retry policies with exponential backoff
- [ ] Metrics for retry counts and timeouts

## Technical Approach

### Policy Matrix

| Activity Class | Start-to-Close | Retry | Notes |
|----------------|----------------|-------|-------|
| RPC reads | 10s | 3 attempts | Use short timeout |
| HTTP fetch | 20s | 3 attempts | SSRF safeguards |
| On-chain tx (idempotent) | 5m | 5 attempts | Must exceed internal retry loop |
| On-chain tx (non-idempotent) | 5m | 1 attempt | No retry (costs money or creates duplicates) |
| Pure computation | 30s | 3 attempts | Deterministic, safe to retry |

### Files to Modify

| File | Change |
|------|--------|
| `apps/temporal-processor/src/utils/activityPolicies.ts` | **NEW** - Centralized policy definitions |
| `apps/temporal-processor/src/workflows/tagCreatedWorkflow.ts` | Import policies from central config |
| `apps/temporal-processor/src/workflows/targetEnrichmentWorkflow.ts` | Import policies from central config |
| `apps/temporal-processor/src/workflows/farcasterTagWorkflow.ts` | Import policies from central config |
| `apps/temporal-processor/src/utils/idempotency.ts` | Add retry metrics logging |

## Acceptance Criteria

- [ ] All activities use standardized retry/timeout settings
- [ ] Activity failures stop within bounded time windows
- [ ] Metrics show retry counts and timeout rates
- [ ] Policy matrix applied to every activity class
- [ ] No activity uses implicit Temporal defaults

## Concrete Verification Steps

### 1. Static Analysis Verification

```bash
# Verify no implicit Temporal defaults remain
# Should return 0 results after implementation
grep -r "proxyActivities<typeof activities>({" apps/temporal-processor/src/workflows/*.ts | grep -v "activityPolicies"

# Verify all workflows import from activityPolicies
grep -l "from.*activityPolicies" apps/temporal-processor/src/workflows/*.ts
# Expected: tagCreatedWorkflow.ts, targetEnrichmentWorkflow.ts, farcasterTagWorkflow.ts
```

### 2. Build Verification

```bash
cd apps/temporal-processor
pnpm build
# Must complete without TypeScript errors
```

### 3. Runtime Verification (Manual Testing)

| Test Case | Activity | Expected Behavior | Verification |
|-----------|----------|-------------------|--------------|
| HTTP timeout | `fetchTargetMetadata` | Fails after 20s | Check logs for timeout after ~20s |
| Pure computation | `generateTagImage` | 3 retries max | Force failure, count retry log entries |
| Non-idempotent | `uploadToArweave` | Single attempt | Force failure, verify no retry |
| On-chain idempotent | `callEnrichTargetOnChain` | 5 retries with backoff | Force nonce error, verify 5 attempts |

### 4. Log Metrics Verification

```bash
# After running workflows, verify structured logs contain action field
grep -E '"action":"(retry|timeout|start|complete)"' /tmp/tp-logs.json

# Count retry events by activity
grep '"action":"retry"' /tmp/tp-logs.json | jq -r '.idempotencyKey' | sort | uniq -c
```

---

## Implementation Plan

### Phase 1: Create Centralized Activity Policies (utils/activityPolicies.ts)

Create a new file that defines standardized activity options by class.

```typescript
// apps/temporal-processor/src/utils/activityPolicies.ts

import type { ActivityOptions } from "@temporalio/workflow";

/**
 * Activity Policy Classes
 *
 * Each class defines timeout and retry behavior appropriate for its operation type.
 * All activities should use one of these policies - no implicit Temporal defaults.
 */

/**
 * RPC Read Operations
 * - Short timeout (10s) - RPC reads should be fast
 * - 3 retries with exponential backoff
 * - Examples: getTagCoinAddress, getTransactionCount
 */
export const RPC_READ_POLICY: ActivityOptions = {
  startToCloseTimeout: "10 seconds",
  retry: {
    initialInterval: "500ms",
    backoffCoefficient: 2,
    maximumAttempts: 3,
    maximumInterval: "5 seconds",
  },
};

/**
 * HTTP Fetch Operations
 * - Medium timeout (20s) - HTTP can be slow but shouldn't hang indefinitely
 * - 3 retries with exponential backoff
 * - Examples: fetchTargetMetadata, resolveFarcasterUser
 */
export const HTTP_FETCH_POLICY: ActivityOptions = {
  startToCloseTimeout: "20 seconds",
  retry: {
    initialInterval: "1 second",
    backoffCoefficient: 2,
    maximumAttempts: 3,
    maximumInterval: "10 seconds",
  },
};

/**
 * On-Chain Transaction Operations (Idempotent)
 * - Long timeout (2m) - transactions need time for confirmation
 * - 5 retries with exponential backoff + jitter for nonce conflicts
 * - Must have idempotency pre-check (e.g., getTagCoinAddress)
 * - Examples: deployClankerToken, callEnrichTargetOnChain
 */
export const ONCHAIN_TX_IDEMPOTENT_POLICY: ActivityOptions = {
  startToCloseTimeout: "2 minutes",
  retry: {
    initialInterval: "2 seconds",
    backoffCoefficient: 2,
    maximumAttempts: 5,
    maximumInterval: "30 seconds",
  },
};

/**
 * On-Chain Transaction Operations (Non-Idempotent)
 * - Long timeout (2m) - transactions need time for confirmation
 * - NO retries - operation costs money or creates duplicate state
 * - Examples: uploadToArweave, updateClankerTokenMetadata, applyTagsForUser
 */
export const ONCHAIN_TX_NON_IDEMPOTENT_POLICY: ActivityOptions = {
  startToCloseTimeout: "2 minutes",
  retry: {
    maximumAttempts: 1, // Single attempt only
  },
};

/**
 * Pure Computation Operations
 * - Medium timeout (30s) - CPU-bound operations
 * - 3 retries - deterministic, safe to retry
 * - Examples: generateTagImage
 */
export const PURE_COMPUTATION_POLICY: ActivityOptions = {
  startToCloseTimeout: "30 seconds",
  retry: {
    initialInterval: "1 second",
    backoffCoefficient: 2,
    maximumAttempts: 3,
    maximumInterval: "10 seconds",
  },
};

/**
 * Activity Classification Guide
 *
 * When adding a new activity, classify it based on:
 *
 * 1. Is it read-only (no side effects)?
 *    → Use RPC_READ_POLICY or HTTP_FETCH_POLICY
 *
 * 2. Does it modify on-chain state?
 *    → Does it have an idempotency pre-check?
 *      - Yes → ONCHAIN_TX_IDEMPOTENT_POLICY
 *      - No → ONCHAIN_TX_NON_IDEMPOTENT_POLICY
 *
 * 3. Is it pure computation (deterministic)?
 *    → PURE_COMPUTATION_POLICY
 *
 * 4. Does it cost money per call (Arweave, external APIs)?
 *    → ONCHAIN_TX_NON_IDEMPOTENT_POLICY (single attempt)
 */
```

### Phase 2: Update Workflows to Use Centralized Policies

#### tagCreatedWorkflow.ts

```typescript
import {
  ONCHAIN_TX_IDEMPOTENT_POLICY,
  ONCHAIN_TX_NON_IDEMPOTENT_POLICY,
  PURE_COMPUTATION_POLICY,
} from "../utils/activityPolicies.js";

// Idempotent: has on-chain pre-check
const { deployClankerToken } = proxyActivities<typeof activities>(ONCHAIN_TX_IDEMPOTENT_POLICY);

// Pure computation: deterministic output
const { generateTagImage } = proxyActivities<typeof activities>(PURE_COMPUTATION_POLICY);

// Non-idempotent: costs money / no pre-check
const { uploadToArweave, updateClankerTokenMetadata } = proxyActivities<typeof activities>(
  ONCHAIN_TX_NON_IDEMPOTENT_POLICY
);
```

#### targetEnrichmentWorkflow.ts

```typescript
import {
  HTTP_FETCH_POLICY,
  ONCHAIN_TX_IDEMPOTENT_POLICY,
} from "../utils/activityPolicies.js";

// HTTP read-only operation
const { fetchTargetMetadata } = proxyActivities<typeof activities>(HTTP_FETCH_POLICY);

// On-chain idempotent (event re-emission is OK)
const { callEnrichTargetOnChain } = proxyActivities<typeof activities>(ONCHAIN_TX_IDEMPOTENT_POLICY);
```

#### farcasterTagWorkflow.ts

```typescript
import {
  HTTP_FETCH_POLICY,
  ONCHAIN_TX_NON_IDEMPOTENT_POLICY,
} from "../utils/activityPolicies.js";

// HTTP read-only operation (Neynar API)
const { resolveFarcasterUser } = proxyActivities<typeof activities>(HTTP_FETCH_POLICY);

// Non-idempotent: creates on-chain tagging records
const { applyTagsForUser } = proxyActivities<typeof activities>(ONCHAIN_TX_NON_IDEMPOTENT_POLICY);
```

### Phase 3: Add Retry Metrics to Structured Logging

Enhance `idempotency.ts` to include retry context:

```typescript
// utils/idempotency.ts - Add retry action type

export type IdempotencyAction = "start" | "skip" | "complete" | "retry" | "timeout";

/**
 * Log activity lifecycle events with retry metrics
 *
 * @example Retry event
 * logIdempotencyAction(logger, key, "retry", {
 *   attempt: 2,
 *   maxAttempts: 3,
 *   error: "nonce conflict",
 *   retryDelayMs: 2000,
 * });
 *
 * @example Timeout event
 * logIdempotencyAction(logger, key, "timeout", {
 *   durationMs: 10500,
 *   timeoutMs: 10000,
 *   operation: "RPC read",
 * });
 */
export function logIdempotencyAction(
  logger: Logger,
  idempotencyKey: string,
  action: IdempotencyAction,
  context: Record<string, unknown> = {},
): void {
  // Add timestamp for metric derivation
  const enrichedContext = {
    ...context,
    idempotencyKey,
    action,
    timestamp: new Date().toISOString(),
  };

  // Use appropriate log level
  if (action === "retry" || action === "timeout") {
    logger.warn(enrichedContext, `Activity ${action}`);
  } else {
    logger.info(enrichedContext, `Activity ${action}`);
  }
}
```

### Phase 4: Update TransactionManager for Retry Metrics

Add retry metrics to `transactionManager.ts`:

```typescript
// In executeWithRetry, track attempt count
let attemptCount = 0;

while (Date.now() - startTime < opts.maxRetryTime) {
  attemptCount++;
  try {
    // ... existing logic ...
  } catch (error) {
    if (isRetryable) {
      logger.warn({
        ...options.contextInfo,
        attempt: attemptCount,
        maxRetryTime: opts.maxRetryTime,
        error: errorMessage,
        retryDelay,
        elapsedTime: Date.now() - startTime,
        action: "retry", // For metric extraction
      }, "Transaction retry");
      // ... existing backoff logic ...
    }
  }
}
```

### Metrics Emission Architecture

**Where retry/timeout events are logged:**

| Location | What It Logs | Activities Affected |
|----------|--------------|---------------------|
| `transactionManager.ts` | Retry attempts with `action: "retry"` | All on-chain activities using `executeWithRetry` |
| Temporal Worker (built-in) | Activity timeouts in worker logs | All activities |
| Activity code | `logIdempotencyAction(...)` with start/skip/complete | Activities with idempotencyKey param |

**Note on Temporal's retry handling**: Temporal handles activity-level retries (configured via `proxyActivities`) automatically. The worker logs retry attempts. Our `transactionManager.ts` handles *internal* retries within an activity (e.g., nonce conflicts during a single activity execution).

**Activities without idempotencyKey**: Activities like `generateTagImage` that don't pass `idempotencyKey` still benefit from Temporal's built-in retry logging. The `action: "retry"` field in `transactionManager.ts` provides additional visibility for on-chain operations.

---

## Complete Activity & Workflow Inventory

**Scope Verification**: All activities and workflows with explicit policy assignments.

### Workflow Files (3 operational + 1 index)

| File | Activities Used | Proxy Groups | Current Policies |
|------|-----------------|--------------|------------------|
| `tagCreatedWorkflow.ts` | `deployClankerToken`, `generateTagImage`, `uploadToArweave`, `updateClankerTokenMetadata` | 2 | 5m timeout, mixed retries |
| `targetEnrichmentWorkflow.ts` | `fetchTargetMetadata`, `callEnrichTargetOnChain` | 1 | 2m timeout, 3 retries |
| `farcasterTagWorkflow.ts` | `resolveFarcasterUser`, `applyTagsForUser` | 2 | 2m timeout, mixed retries |
| `index.ts` | N/A (re-exports) | N/A | N/A |

### Activity Files (6 operational + 1 index)

| File | Exported Activities | Used in Workflow |
|------|---------------------|------------------|
| `deployClankerActivity.ts` | `deployClankerToken` | tagCreatedWorkflow |
| `deployClankerDirectActivity.ts` | `deployClankerTokenDirect` | Internal only (called by deployClankerToken) |
| `imageActivities.ts` | `generateTagImage`, `uploadToArweave` | tagCreatedWorkflow |
| `metadataActivities.ts` | `updateClankerTokenMetadata` | tagCreatedWorkflow |
| `targetEnrichmentActivities.ts` | `fetchTargetMetadata`, `callEnrichTargetOnChain` | targetEnrichmentWorkflow |
| `tagcasterActivities.ts` | `resolveFarcasterUser`, `applyTagsForUser` | farcasterTagWorkflow |
| `index.ts` | N/A (re-exports) | N/A |

**Note**: `deployClankerTokenDirect` is NOT exported via `proxyActivities` - it's called internally by `deployClankerToken` when `CLANKER_MODE=direct`. No separate policy needed.

---

## Activity Classification Matrix

| Activity | File | Class | Policy | Timeout | Retries | Rationale |
|----------|------|-------|--------|---------|---------|-----------|
| `deployClankerToken` | deployClankerActivity.ts | On-chain (idempotent) | `ONCHAIN_TX_IDEMPOTENT_POLICY` | 5m | 5 | Has `getTagCoinAddress()` pre-check |
| `generateTagImage` | imageActivities.ts | Pure computation | `PURE_COMPUTATION_POLICY` | 30s | 3 | Deterministic output |
| `uploadToArweave` | imageActivities.ts | Non-idempotent | `ONCHAIN_TX_NON_IDEMPOTENT_POLICY` | 5m | 1 | Costs money, no pre-check |
| `updateClankerTokenMetadata` | metadataActivities.ts | Non-idempotent | `ONCHAIN_TX_NON_IDEMPOTENT_POLICY` | 5m | 1 | No getter to check state |
| `fetchTargetMetadata` | targetEnrichmentActivities.ts | HTTP fetch | `HTTP_FETCH_POLICY` | 20s | 3 | Read-only HTTP request |
| `callEnrichTargetOnChain` | targetEnrichmentActivities.ts | On-chain (idempotent) | `ONCHAIN_TX_IDEMPOTENT_POLICY` | 5m | 5 | Event re-emission acceptable |
| `resolveFarcasterUser` | tagcasterActivities.ts | HTTP fetch | `HTTP_FETCH_POLICY` | 20s | 3 | Read-only Neynar API |
| `applyTagsForUser` | tagcasterActivities.ts | Non-idempotent | `ONCHAIN_TX_NON_IDEMPOTENT_POLICY` | 5m | 1 | Creates on-chain records |

### RPC_READ_POLICY Note

`RPC_READ_POLICY` is defined for future use but currently **no activities use it**. Current RPC reads are embedded within activities as pre-checks (e.g., `getTagCoinAddress()` inside `deployClankerToken`), not as separate activities.

### Jitter Implementation Note

Temporal's retry policy does NOT include built-in jitter in the standard `ActivityOptions` API. The `backoffCoefficient` only controls exponential interval growth (e.g., 2s → 4s → 8s), not randomization. Jitter would require custom activity-level implementation if needed. For blockchain operations, our `transactionManager.ts` handles its own retry logic with exponential backoff.

---

## Implementation Order

1. **Create `utils/activityPolicies.ts`** - Define all policy constants
2. **Update `tagCreatedWorkflow.ts`** - Adopt centralized policies
3. **Update `targetEnrichmentWorkflow.ts`** - Adopt centralized policies
4. **Update `farcasterTagWorkflow.ts`** - Adopt centralized policies
5. **Enhance `utils/idempotency.ts`** - Add retry/timeout action types
6. **Enhance `utils/transactionManager.ts`** - Add attempt count to logs
7. **Build and verify** - Ensure TP compiles and starts correctly
8. **Test with forced failures** - Verify retry schedules match policy

---

## Metrics Extraction

With structured logs, retry metrics can be extracted via log queries:

```
# Count retries by activity
action="retry" | stats count by idempotencyKey

# Average retry delay
action="retry" | avg(retryDelayMs)

# Timeout rate by operation
action="timeout" | stats count by operation

# P95 activity duration
action="complete" | percentile(durationMs, 95)
```

---

## Rollback Plan

If issues arise:
1. Revert workflow files to inline policy definitions
2. Delete `utils/activityPolicies.ts`
3. Redeploy with previous timeout values

The centralized config is purely organizational - no behavioral change to Temporal's retry mechanism.
