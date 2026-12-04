# Issue #547.7: Temporal Determinism

## Overview

```yaml
id: #547.7
status: IN_PROGRESS
priority: HIGH
dependencies: []
estimated: "2-3 days"
type: "Implementation"
objective: "Enforce deterministic workflows and idempotent activities across TP"
epic: #547
phase: "Phase 3"
branch: feature/547.7-temporal-determinism
started_date: 2026-01-15
```

## Problem Statement

Temporal workflows must be deterministic. Today, workflows and activities can inadvertently use non-deterministic data (timestamps, random values, network calls), which risks replay failures and duplicate side effects.

## Deliverables

- [ ] Determinism review of all workflows
- [ ] Idempotency keys for all side-effecting activities
- [ ] Workflow-level guards for duplicate events
- [ ] Documentation for deterministic workflow patterns

---

## Source References

### Workflow Files (3 total)

| Workflow | File | Activity Calls | Workflow ID Pattern |
|----------|------|----------------|---------------------|
| TagCreatedWorkflow | `src/workflows/tagCreatedWorkflow.ts` | `deployClankerToken`, `generateTagImage`, `uploadToArweave`, `updateClankerTokenMetadata` | `tag-coin-${tagId}-${machineName}` |
| TargetEnrichmentWorkflow | `src/workflows/targetEnrichmentWorkflow.ts` | `fetchTargetMetadata`, `callEnrichTargetOnChain` | `target-enrichment-${targetId}` |
| FarcasterTagWorkflow | `src/workflows/farcasterTagWorkflow.ts` | `resolveFarcasterUser`, `applyTagsForUser` | `farcaster-tag-${castHash}` |

### Activity Files (6 total)

| Activity | File | Side Effects | Pre-Check Possible | Retry Safe |
|----------|------|--------------|-------------------|------------|
| `deployClankerToken` | `src/activities/deployClankerActivity.ts` | Deploys ERC-20 token, calls `setTagCoinAddress` | ✅ `ETSToken.getTagCoinAddress(tagId)` | ✅ Yes (pre-check) |
| `deployClankerTokenDirect` | `src/activities/deployClankerDirectActivity.ts` | Same as above (direct factory call) | ✅ Same | ✅ Yes (pre-check) |
| `generateTagImage` | `src/activities/imageActivities.ts` | None (pure computation) | N/A | ✅ Yes (pure) |
| `uploadToArweave` | `src/activities/imageActivities.ts` | Arweave upload (costs $) | ❌ No content-addressable lookup | ⚠️ Idempotent but costs |
| `updateClankerTokenMetadata` | `src/activities/metadataActivities.ts` | On-chain metadata update | ❌ ClankerToken has NO getters | ⚠️ Re-executes on retry |
| `fetchTargetMetadata` | `src/activities/targetEnrichmentActivities.ts` | None (read-only HTTP) | N/A | ✅ Yes (read-only) |
| `callEnrichTargetOnChain` | `src/activities/targetEnrichmentActivities.ts` | Emits `TargetEnriched` event | ⚠️ Naturally idempotent (emits same event) | ✅ Yes (idempotent) |
| `resolveFarcasterUser` | `src/activities/tagcasterActivities.ts` | None (read-only API) | N/A | ✅ Yes (read-only) |
| `applyTagsForUser` | `src/activities/tagcasterActivities.ts` | Creates tagging records | ⚠️ Workflow ID prevents duplicates | ⚠️ May duplicate records |

**Retry Safety Notes:**

- Activities with pre-checks (✅) will skip on retry if work already done
- Read-only activities (✅) are inherently safe to retry
- ⚠️ activities may re-execute side effects on retry but are acceptable (costs money or creates duplicate data)
- Workflow-level deduplication via deterministic workflow IDs is the primary protection

**Activity Retry Policy Recommendations:**

| Activity | Current | Recommended | Rationale |
|----------|---------|-------------|-----------|
| `deployClankerToken` | 3 attempts | 3 attempts ✅ | Pre-check makes retries safe |
| `generateTagImage` | 3 attempts | 3 attempts ✅ | Pure computation, safe to retry |
| `uploadToArweave` | 3 attempts | 1 attempt | Each retry costs money; prefer workflow-level retry |
| `updateClankerTokenMetadata` | 3 attempts | 1 attempt | No pre-check; prefer workflow-level retry |
| `applyTagsForUser` | 3 attempts | 1 attempt | May create duplicate records; prefer workflow-level retry |

**Implementation**: Configure non-idempotent activities with `maximumAttempts: 1` in their `proxyActivities` call. If the activity fails, the workflow can be manually retried or reset, which triggers the on-chain pre-check.

### Infrastructure Files

| Purpose | File | Pattern to Follow |
|---------|------|-------------------|
| Logging | `src/utils/logger.ts` | `getComponentLogger("ComponentName")` |
| ABIs | `@ethereum-tag-service/contracts/abis` | Import `ETSTokenABI`, `ETSTargetABI` |
| Types | `src/types/index.ts` | Add `workflowId` to input interfaces |
| Event Listener (ETS) | `src/handlers/eventListener.ts` | Lines 1130-1164 (TargetCreated), 1296-1335 (TagCreated) |
| Cast Processor (Farcaster) | `src/handlers/castProcessor.ts` | Lines 154-189 (FarcasterTagWorkflow dispatch) |

### ABI Location

ABIs are exported from `packages/contracts/src/abis.ts`:
```typescript
import { ETSTokenABI } from "@ethereum-tag-service/contracts/abis";
```

The `getTagCoinAddress` function exists in `ETSToken.sol` (line ~200). Use the existing `ETSTokenABI` export - do NOT create duplicate ABI definitions.

---

## Current State Analysis

### Determinism Review Results

**All 3 workflows are DETERMINISTIC** ✅

Evidence (reviewed code):
- `tagCreatedWorkflow.ts`: Lines 32-143 - Pure orchestration using `log.*` and `proxyActivities`
- `targetEnrichmentWorkflow.ts`: Lines 27-111 - Pure orchestration, no non-deterministic calls
- `farcasterTagWorkflow.ts`: Lines 33-122 - Pure orchestration

**No non-deterministic operations found:**
- ❌ No `Date.now()` or `new Date()` in workflows
- ❌ No `Math.random()`
- ❌ No direct HTTP/RPC calls (all delegated to activities)
- ❌ No global mutable state access

**Workflow IDs are deterministic** (generated from blockchain event data in `eventListener.ts`):
- Line 1296: `tag-coin-${decoded.args.tagId}-${decoded.args.machineName}`
- Line 1130: `target-enrichment-${decoded.args.targetId}`
- Line 1207: `target-enrichment-${(decoded.args as any).targetId}` (for EnrichRequested)

### Gaps to Address

1. **Activities lack idempotency key parameters** - No way to trace activity execution
2. **Activities don't check on-chain state before executing** - Risk of duplicate side effects
3. **ALREADY_EXISTS handling is minimal** - Only `logger.debug` on line 1151, 1239, 1322
4. **No documentation of determinism patterns**

---

## Implementation Plan

### Phase 1: Idempotency Key Infrastructure

#### 1.1 Create `idempotency.ts` utility

**File**: `apps/temporal-processor/src/utils/idempotency.ts`

```typescript
import type { Logger } from "pino";

/**
 * Idempotency key format: {workflowId}:{activityName}
 *
 * Example: "tag-coin-123-bitcoin:deployClankerToken"
 */
export function generateIdempotencyKey(workflowId: string, activityName: string): string {
  return `${workflowId}:${activityName}`;
}

/**
 * Log activity execution with idempotency key for observability.
 *
 * Log format: { idempotencyKey: "...", action: "start|skip|complete" }
 */
export function logIdempotencyAction(
  logger: Logger,
  idempotencyKey: string,
  action: "start" | "skip" | "complete",
  context?: Record<string, unknown>
): void {
  logger.info({ idempotencyKey, action, ...context }, `Activity ${action}`);
}
```

#### 1.2 Update workflow input types

**File**: `apps/temporal-processor/src/types/index.ts`

Add `workflowId` to each workflow input interface. Also fix `TargetEnrichmentWorkflowInput` to remove unused fields (current interface has `timestamp: Date` and `chainId` that aren't passed by event listener).

```typescript
// Line 4-11: Update TargetEnrichmentWorkflowInput
// NOTE: Remove unused timestamp/chainId fields OR pass them from eventListener
// Current eventListener.ts:1137-1142 only passes: targetId, targetURI, createdBy, blockNumber, transactionHash
export interface TargetEnrichmentWorkflowInput {
  targetId: string;
  targetURI?: string;
  createdBy?: Address;  // Currently passed but not in interface - ADD
  transactionHash: Hash;
  blockNumber: string;
  // REMOVE: chainId: number;   // Not passed by event listener
  // REMOVE: timestamp: Date;   // Not passed by event listener
  workflowId: string;  // NEW: For activity idempotency keys
}

// Line 13-24: Add to TagCreatedWorkflowInput (no changes to existing fields)
export interface TagCreatedWorkflowInput {
  tagId: string;
  originalInput: string;
  displayVersion: string;
  machineName: string;
  creator: Address;
  channel: Address;
  transactionHash: Hash;
  blockNumber: string;
  chainId: number;
  timestamp: string;
  workflowId: string;  // NEW: For activity idempotency keys
}

// Line 146-159: Add to FarcasterTagWorkflowInput (no changes to existing fields)
export interface FarcasterTagWorkflowInput {
  castHash: string;
  castUrl: string;
  authorFid: number;
  hashtags: ExtractedHashtag[];
  timestamp: string;
  tagcasterOperatorAddress: Address;
  workflowId: string;  // NEW: For activity idempotency keys
}
```

---

### Phase 2: Activity Idempotency (On-Chain Pre-Checks)

#### 2.1 `deployClankerToken` - Check if coin already set

**File**: `apps/temporal-processor/src/activities/deployClankerActivity.ts`

**Changes**:
1. Add `idempotencyKey?: string` parameter (line ~50)
2. Add on-chain pre-check using existing `ETSTokenABI` (before deployment)
3. Log idempotency key on start and skip/complete

```typescript
// Import from existing ABI exports
import { ETSTokenABI } from "@ethereum-tag-service/contracts/abis";
import { logIdempotencyAction } from "../utils/idempotency.js";

// Add to function parameters
export async function deployClankerToken(params: {
  tagId: string;
  displayVersion: string;
  machineName: string;
  creator: Address;
  channel: Address;
  idempotencyKey?: string;  // NEW
}): Promise<ClankerCoinDeploymentResult> {

  // Log activity start
  if (params.idempotencyKey) {
    logIdempotencyAction(logger, params.idempotencyKey, "start", { tagId: params.tagId });
  }

  // On-chain pre-check - use existing ETSTokenABI
  const existingCoinAddress = await publicClient.readContract({
    address: config.blockchain.contracts.etsToken,
    abi: ETSTokenABI,
    functionName: "getTagCoinAddress",
    args: [BigInt(params.tagId)]
  }) as Address;

  const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
  if (existingCoinAddress !== ZERO_ADDRESS) {
    if (params.idempotencyKey) {
      logIdempotencyAction(logger, params.idempotencyKey, "skip", {
        tagId: params.tagId,
        reason: "coin_already_deployed",
        coinAddress: existingCoinAddress
      });
    }
    // Return "skipped" status (already defined in ClankerCoinDeploymentResult type)
    // Callers should check status === "skipped" to know this was a no-op
    return {
      coinAddress: existingCoinAddress,
      transactionHash: undefined,  // No transaction when skipped
      status: "skipped",  // Explicit skip status, not "success"
    };
  }

  // ... existing deployment logic ...

  // On success, log complete
  if (params.idempotencyKey) {
    logIdempotencyAction(logger, params.idempotencyKey, "complete", {
      tagId: params.tagId,
      coinAddress: result.coinAddress
    });
  }
}
```

#### 2.2 `deployClankerTokenDirect` - Same pattern

**File**: `apps/temporal-processor/src/activities/deployClankerDirectActivity.ts`

Apply identical changes as 2.1.

#### 2.3 `callEnrichTargetOnChain` - Add idempotency logging only

**File**: `apps/temporal-processor/src/activities/targetEnrichmentActivities.ts`

```typescript
export async function callEnrichTargetOnChain(params: {
  targetId: string;
  metadata: ETSTargetMetadata;
  idempotencyKey?: string;  // NEW
}): Promise<EnrichmentEventResult> {

  if (params.idempotencyKey) {
    logIdempotencyAction(logger, params.idempotencyKey, "start", { targetId: params.targetId });
  }

  // NOTE: enrichTarget is naturally idempotent - emitting same event twice is acceptable
  // No pre-check needed. The workflow ID prevents duplicate workflows.

  // ... existing logic ...

  if (params.idempotencyKey) {
    logIdempotencyAction(logger, params.idempotencyKey, "complete", {
      targetId: params.targetId,
      txHash: result.transactionHash
    });
  }
}
```

#### 2.4 `applyTagsForUser` - Add idempotency logging only

**File**: `apps/temporal-processor/src/activities/tagcasterActivities.ts`

```typescript
export async function applyTagsForUser(params: {
  targetURI: string;
  tagStrings: string[];
  recordType: string;
  taggerAddress: Address;
  idempotencyKey?: string;  // NEW
}): Promise<ApplyTagsResult> {

  if (params.idempotencyKey) {
    logIdempotencyAction(logger, params.idempotencyKey, "start", {
      targetURI: params.targetURI,
      tagCount: params.tagStrings.length
    });
  }

  // NOTE: Workflow ID (castHash) prevents duplicate workflows
  // Contract allows duplicate tagging, but workflow-level dedup handles this

  // ... existing logic ...
}
```

#### 2.5 `uploadToArweave` - Add idempotency logging only

**File**: `apps/temporal-processor/src/activities/imageActivities.ts`

```typescript
export async function uploadToArweave(params: {
  pngBase64: string;
  tagString: string;
  idempotencyKey?: string;  // NEW (logging only)
}): Promise<ArweaveUploadResult> {

  if (params.idempotencyKey) {
    logIdempotencyAction(logger, params.idempotencyKey, "start", { tagString: params.tagString });
  }

  // NOTE: No pre-check possible for Arweave (no content-addressable lookup available)
  // Duplicate uploads are acceptable - workflow ID prevents duplicate workflows

  // ... existing logic ...
}
```

#### 2.6 `updateClankerTokenMetadata` - Add idempotency logging only (NO pre-check possible)

**File**: `apps/temporal-processor/src/activities/metadataActivities.ts`

**IMPORTANT**: ClankerToken contract has NO getter functions (only `updateImage` and `updateMetadata` setters).
This means we CANNOT perform an on-chain pre-check. See `metadataActivities.ts` line 19 comment.

The activity will re-execute on workflow replay, but this is acceptable because:

1. Workflow ID deduplication prevents duplicate workflows from starting
2. Re-setting the same image/metadata is idempotent (overwrites with same value)
3. Gas cost is the only downside of re-execution

```typescript
export async function updateClankerTokenMetadata(params: {
  coinAddress: Address;
  imageUri: string;
  websiteUrl: string;
  idempotencyKey?: string;  // NEW (logging only - no pre-check possible)
}): Promise<MetadataUpdateResult> {

  if (params.idempotencyKey) {
    logIdempotencyAction(logger, params.idempotencyKey, "start", { coinAddress: params.coinAddress });
  }

  // NOTE: No pre-check possible - ClankerToken has NO getter functions
  // Re-execution is acceptable (overwrites with same value, costs gas)

  // ... existing logic ...

  if (params.idempotencyKey) {
    logIdempotencyAction(logger, params.idempotencyKey, "complete", {
      coinAddress: params.coinAddress,
      imageTransactionHash: imageHash
    });
  }
}
```

---

### Phase 3: Workflow Updates

**IMPORTANT**: Update retry policies for non-idempotent activities to `maximumAttempts: 1`.

#### 3.0 Update activity retry policies

**File**: `apps/temporal-processor/src/workflows/tagCreatedWorkflow.ts` (lines 16-24)

```typescript
// Idempotent activities - safe to retry
const { deployClankerToken, generateTagImage } = proxyActivities<typeof activities>({
  startToCloseTimeout: "5 minutes",
  retry: {
    initialInterval: "1 second",
    backoffCoefficient: 2,
    maximumAttempts: 3,  // Safe due to pre-check or pure computation
    maximumInterval: "30 seconds",
  },
});

// Non-idempotent activities - single attempt only
const { uploadToArweave, updateClankerTokenMetadata } = proxyActivities<typeof activities>({
  startToCloseTimeout: "5 minutes",
  retry: {
    maximumAttempts: 1,  // No retry - costs money or no pre-check
  },
});
```

**File**: `apps/temporal-processor/src/workflows/farcasterTagWorkflow.ts` (lines 16-24)

```typescript
// Read-only activity - safe to retry
const { resolveFarcasterUser } = proxyActivities<typeof activities>({
  startToCloseTimeout: "2 minutes",
  retry: {
    initialInterval: "1 second",
    backoffCoefficient: 2,
    maximumAttempts: 3,  // Safe - read-only API call
    maximumInterval: "30 seconds",
  },
});

// Non-idempotent activity - single attempt only
const { applyTagsForUser } = proxyActivities<typeof activities>({
  startToCloseTimeout: "2 minutes",
  retry: {
    maximumAttempts: 1,  // No retry - may create duplicate tagging records
  },
});
```

#### 3.1 TagCreatedWorkflow - Pass idempotency keys

**File**: `apps/temporal-processor/src/workflows/tagCreatedWorkflow.ts`

**Changes at lines 49, 82, 93, 107**:

```typescript
export async function TagCreatedWorkflow(input: TagCreatedWorkflowInput): Promise<TagCreatedResult> {
  // ... existing result initialization ...

  try {
    // Step 1: Deploy (line 49)
    const clankerResult = await deployClankerToken({
      tagId: input.tagId,
      displayVersion: input.displayVersion,
      machineName: input.machineName,
      creator: input.creator,
      channel: input.channel,
      idempotencyKey: `${input.workflowId}:deployClankerToken`,  // NEW
    });

    // ... existing logic ...

    // Step 2: Generate image (line 82)
    const imageResult = await generateTagImage({
      tagString: input.originalInput,
      // No idempotencyKey needed - pure computation
    });

    // Step 3: Upload to Arweave (line 93)
    const uploadResult = await uploadToArweave({
      pngBase64: imageResult.pngBase64,
      tagString: input.originalInput,
      idempotencyKey: `${input.workflowId}:uploadToArweave`,  // NEW
    });

    // Step 4: Update metadata (line 107)
    const metadataResult = await updateClankerTokenMetadata({
      coinAddress: clankerResult.coinAddress,
      imageUri: uploadResult.arweaveUri,
      websiteUrl: explorerUrl,
      idempotencyKey: `${input.workflowId}:updateClankerTokenMetadata`,  // NEW
    });
  }
}
```

#### 3.2 TargetEnrichmentWorkflow - Pass idempotency keys

**File**: `apps/temporal-processor/src/workflows/targetEnrichmentWorkflow.ts`

**Changes at lines 43, 74**:

```typescript
export async function TargetEnrichmentWorkflow(input: TargetEnrichmentWorkflowInput): Promise<TargetEnrichmentResult> {
  // ... existing result initialization ...

  try {
    // Step 1: Fetch metadata (line 43) - no idempotency needed (read-only)
    const metadata = await fetchTargetMetadata({
      targetId: input.targetId,
      targetURI: input.targetURI || "",
    });

    // Step 2: Call enrichTarget on-chain (line 74)
    const eventResult = await callEnrichTargetOnChain({
      targetId: input.targetId,
      metadata: metadata,
      idempotencyKey: `${input.workflowId}:callEnrichTargetOnChain`,  // NEW
    });
  }
}
```

#### 3.3 FarcasterTagWorkflow - Pass idempotency keys

**File**: `apps/temporal-processor/src/workflows/farcasterTagWorkflow.ts`

**Changes at lines 53, 80**:

```typescript
export async function FarcasterTagWorkflow(input: FarcasterTagWorkflowInput): Promise<FarcasterTagWorkflowResult> {
  // ... existing result initialization ...

  try {
    // Step 1: Resolve user (line 53) - no idempotency needed (read-only)
    const userResult = await resolveFarcasterUser({
      fid: input.authorFid,
      fallbackAddress: input.tagcasterOperatorAddress,
    });

    // Step 2: Apply tags (line 80)
    const applyResult = await applyTagsForUser({
      targetURI: input.castUrl,
      tagStrings: tagStrings,
      recordType: "discovery",
      taggerAddress: userResult.ethAddress,
      idempotencyKey: `${input.workflowId}:applyTagsForUser`,  // NEW
    });
  }
}
```

---

### Phase 4: Event Listener & Cast Processor Updates

#### 4.1 Pass workflowId in workflow inputs

**Files to update:**

- `apps/temporal-processor/src/handlers/eventListener.ts` - TagCreated, TargetCreated workflows
- `apps/temporal-processor/src/handlers/castProcessor.ts` - FarcasterTagWorkflow

**eventListener.ts changes at lines 1302-1315, 1133-1145, 1220-1232**:

```typescript
// TagCreated (line 1302)
const workflowId = `tag-coin-${decoded.args.tagId}-${decoded.args.machineName}`;
await this.temporalClient.workflow.start("TagCreatedWorkflow", {
  taskQueue: this.config.temporal.taskQueue,
  workflowId,
  args: [{
    tagId: decoded.args.tagId?.toString() || "0",
    originalInput: decoded.args.originalInput,
    displayVersion: decoded.args.displayVersion,
    machineName: decoded.args.machineName,
    creator: decoded.args.creator,
    channel: decoded.args.channel,
    transactionHash: log.transactionHash,
    blockNumber: log.blockNumber?.toString() || "0",
    chainId: this.config.blockchain.chainId,
    timestamp: new Date(Number(decoded.args.timestamp) * 1000).toISOString(),
    workflowId,  // NEW: Pass for activity idempotency
  }],
});

// TargetEnrichment (line 1133)
const workflowId = `target-enrichment-${decoded.args.targetId}`;
await this.temporalClient.workflow.start("TargetEnrichmentWorkflow", {
  taskQueue: this.config.temporal.taskQueue,
  workflowId,
  args: [{
    targetId: decoded.args.targetId?.toString() || "0",
    targetURI: targetData.targetURI,
    createdBy: targetData.createdBy,
    blockNumber: log.blockNumber?.toString(),
    transactionHash: log.transactionHash,
    workflowId,  // NEW: Pass for activity idempotency
  }],
});
```

**castProcessor.ts changes at lines 158-171:**

```typescript
// FarcasterTagWorkflow dispatch (line 158-171)
const workflowId = `farcaster-tag-${castHash}`;  // Already exists at line 154

const input: FarcasterTagWorkflowInput = {
  castHash,
  castUrl,
  authorFid,
  hashtags,
  timestamp,
  tagcasterOperatorAddress: this.config.tagcasterOperatorAddress,
  workflowId,  // NEW: Pass for activity idempotency
};

await this.temporalClient.workflow.start("FarcasterTagWorkflow", {
  taskQueue: this.config.taskQueue,
  workflowId,
  args: [input],
});
```

#### 4.2 Structured ALREADY_EXISTS handling

**File**: `apps/temporal-processor/src/handlers/eventListener.ts`

**Changes at lines 1148-1164, 1236-1252, 1319-1335**:

Replace current pattern:
```typescript
// BEFORE (line 1148-1164)
} catch (error: any) {
  if (error.code === 6) {
    logger.debug({ workflowId }, "Workflow already exists, skipping");
  } else {
    logger.error({ ... }, "Failed to start workflow");
  }
}
```

With structured handling:
```typescript
// AFTER
import { WorkflowExecutionAlreadyStartedError } from "@temporalio/client";

} catch (error: unknown) {
  // Check for ALREADY_EXISTS (code 6 or typed error)
  const isAlreadyExists =
    error instanceof WorkflowExecutionAlreadyStartedError ||
    (error as any)?.code === 6;

  if (isAlreadyExists) {
    // Structured logging for duplicate detection
    logger.info({
      workflowId,
      eventId: `${log.transactionHash}-${log.logIndex}`,
      reason: "workflow_already_exists",
      workflow: "TagCreatedWorkflow",  // or appropriate workflow name
    }, "Duplicate workflow detected, skipping");

    // Note: Metrics can be added here when metrics system is implemented (#547.X)
    // metrics.workflowDuplicatesDetected.inc({ workflow: "TagCreatedWorkflow" });
  } else {
    logger.error({
      error: error instanceof Error ? error.message : error,
      code: (error as any)?.code,
      details: (error as any)?.details,
      stack: error instanceof Error ? error.stack : undefined,
      workflowId,
    }, "Failed to start workflow");
    throw error;
  }
}
```

Apply this pattern to all 3 workflow dispatch locations:
- Line 1148-1164 (handleTargetCreatedEvent)
- Line 1236-1252 (handleEnrichTargetRequestedEvent)
- Line 1319-1335 (handleTagCreatedEvent)

And the batch variants:
- Line 1450-1466 (handleTargetCreatedEventBatch)
- Line 1536-1552 (handleEnrichTargetRequestedEventBatch)
- Line 1617-1633 (handleTagCreatedEventBatch)

---

### Phase 5: Documentation

#### 5.1 Create `DETERMINISM.md`

**File**: `apps/temporal-processor/docs/DETERMINISM.md`

```markdown
# Temporal Determinism & Idempotency Patterns

This document describes the determinism and idempotency patterns used in the ETS Temporal Processor.

## Temporal Determinism Rules

Temporal workflows must be deterministic - the same inputs must produce the same execution path on replay.

### DO ✅

- Use `log.*` from `@temporalio/workflow` for logging
- Use `proxyActivities` to delegate all I/O to activities
- Derive workflow IDs from immutable input data (event IDs, transaction hashes)
- Pass all non-deterministic data (timestamps, random values) as workflow inputs

### DON'T ❌

- Call `Date.now()` or `new Date()` in workflow code
- Call `Math.random()` in workflow code
- Make HTTP/RPC calls directly in workflow code
- Access global mutable state

## Workflow ID Patterns

| Workflow | ID Pattern | Source |
|----------|------------|--------|
| TagCreatedWorkflow | `tag-coin-${tagId}-${machineName}` | Blockchain event |
| TargetEnrichmentWorkflow | `target-enrichment-${targetId}` | Blockchain event |
| FarcasterTagWorkflow | `farcaster-tag-${castHash}` | Farcaster Hub |

## Idempotency Key Format

Activities receive idempotency keys in format: `{workflowId}:{activityName}`

Example: `tag-coin-123-bitcoin:deployClankerToken`

## On-Chain Pre-Check Patterns

For activities with on-chain side effects:

```typescript
// Check if already done
const existing = await publicClient.readContract({ ... });
if (existing !== ZERO_ADDRESS) {
  logIdempotencyAction(logger, idempotencyKey, "skip", { reason: "already_exists" });
  return { status: "success", ... };
}

// Execute side effect
const result = await executeTransaction();

logIdempotencyAction(logger, idempotencyKey, "complete", { ... });
return result;
```

## Determinism Checklist

When reviewing workflows, verify:

- [ ] No `Date.now()`, `new Date()`, or time-based logic
- [ ] No `Math.random()` or randomness
- [ ] No direct HTTP/RPC calls (all in activities)
- [ ] No global mutable state access
- [ ] Workflow ID derived from deterministic inputs
- [ ] All activities have idempotency key parameter
- [ ] Side-effecting activities have pre-execution checks
```

---

## Implementation Checklist

### Files to Create
- [ ] `apps/temporal-processor/src/utils/idempotency.ts`
- [ ] `apps/temporal-processor/docs/DETERMINISM.md`

### Files to Modify

| File | Changes |
|------|---------|
| `src/types/index.ts` | Add `workflowId: string` to 3 interfaces; fix `TargetEnrichmentWorkflowInput` (remove unused fields) |
| `src/activities/deployClankerActivity.ts` | Add `idempotencyKey` param + on-chain pre-check (return `status: "skipped"`) |
| `src/activities/deployClankerDirectActivity.ts` | Add `idempotencyKey` param + on-chain pre-check (return `status: "skipped"`) |
| `src/activities/targetEnrichmentActivities.ts` | Add `idempotencyKey` param + logging (no pre-check - naturally idempotent) |
| `src/activities/tagcasterActivities.ts` | Add `idempotencyKey` param + logging (no pre-check - workflow dedup) |
| `src/activities/imageActivities.ts` | Add `idempotencyKey` param + logging (no pre-check for Arweave) |
| `src/activities/metadataActivities.ts` | Add `idempotencyKey` param + logging only (NO pre-check - contract has no getters) |
| `src/workflows/tagCreatedWorkflow.ts` | Split `proxyActivities` for retry policies; pass idempotency keys; handle `status: "skipped"` |
| `src/workflows/targetEnrichmentWorkflow.ts` | Pass idempotency keys (line 74) |
| `src/workflows/farcasterTagWorkflow.ts` | Split `proxyActivities` for retry policies; pass idempotency keys |
| `src/handlers/eventListener.ts` | Pass `workflowId` in args + structured ALREADY_EXISTS handling (6 locations) |
| `src/handlers/castProcessor.ts` | Pass `workflowId` in FarcasterTagWorkflowInput (line 158-165) |

---

## Acceptance Criteria

### Observable Outcomes

| Criterion | How to Verify |
|-----------|---------------|
| Workflows replay without errors | `REPLAY_FROM_BLOCK=X pnpm start` - check for non-deterministic errors in logs |
| Duplicate activities skip | Logs show `"action": "skip"` with `reason: "coin_already_deployed"` |
| Workflow IDs stable | Same event produces same workflow ID on restart |
| All activities have idempotency key | `grep -r "idempotencyKey" src/activities/` shows all 6 files |
| `deployClankerToken` skips if exists | Log: `action: "skip"` with `reason: "coin_already_deployed"`, returns `status: "skipped"` |
| `updateClankerTokenMetadata` logs only | Log: `action: "start"` and `action: "complete"` (no skip - contract has no getters) |
| ALREADY_EXISTS logged properly | Log: `Duplicate workflow detected` with `reason: "workflow_already_exists"` |
| FarcasterTagWorkflow wired | `grep "workflowId" src/handlers/castProcessor.ts` shows workflowId passed |

### Log Format Verification

Expected log entries after implementation:

```json
// Activity start
{"level":"info","idempotencyKey":"tag-coin-123-bitcoin:deployClankerToken","action":"start","tagId":"123"}

// Activity skip (duplicate)
{"level":"info","idempotencyKey":"tag-coin-123-bitcoin:deployClankerToken","action":"skip","tagId":"123","reason":"coin_already_deployed","coinAddress":"0x..."}

// Activity complete
{"level":"info","idempotencyKey":"tag-coin-123-bitcoin:deployClankerToken","action":"complete","tagId":"123","coinAddress":"0x..."}

// Workflow duplicate
{"level":"info","workflowId":"tag-coin-123-bitcoin","eventId":"0x...-0","reason":"workflow_already_exists","workflow":"TagCreatedWorkflow","msg":"Duplicate workflow detected, skipping"}
```

---

## Verification Steps

### 1. Replay Test

```bash
# Set replay block to an already-processed block
REPLAY_FROM_BLOCK=12345678 pnpm start

# Expected: No "non-deterministic" errors in logs
# Expected: ALREADY_EXISTS for workflows that were already run
```

### 2. Duplicate Event Test

```bash
# Manually trigger a duplicate event by reprocessing
# Check logs for:
grep '"action":"skip"' logs/temporal-processor.log
grep '"reason":"workflow_already_exists"' logs/temporal-processor.log
```

### 3. Idempotency Key Coverage

```bash
# Verify all activities have idempotency key parameter
grep -r "idempotencyKey" apps/temporal-processor/src/activities/

# Expected: 6 files with matches
```

### 4. On-Chain Pre-Check Test

```bash
# Deploy a tag, then trigger the workflow again
# Check logs for skip message:
grep '"reason":"coin_already_deployed"' logs/temporal-processor.log
```
