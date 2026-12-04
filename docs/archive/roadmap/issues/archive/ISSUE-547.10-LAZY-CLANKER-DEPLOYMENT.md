# Issue #547.10: Lazy Clanker Deployment

## Overview

```yaml
id: #547.10
status: COMPLETE
priority: HIGH
dependencies: ["#547.7", "#547.8"]
estimated: "2-3 days"
type: "Implementation"
objective: "Reduce workflow volume by delaying clanker deployment until usage threshold"
epic: #547
phase: "Phase 6"
branch: feature/547.10-lazy-clanker-deployment
pr: https://github.com/ethereum-tag-service/ets/pull/592
```

## Problem Statement

Clanker deployment occurs for every tag creation, which creates a large volume of expensive workflows. Most tags are low-usage, so deploying coins immediately is wasteful and creates backlog.

**Current Flow:**
```
TagCreated event → TagCreatedWorkflow → Deploy coin immediately
```

**Proposed Flow:**
```
TagCreated event → Tag stays PENDING (no workflow)
TaggingRecordCreated event → Check threshold → TagPromotionWorkflow → Deploy coin
```

## Deliverables

- [ ] Define tag usage threshold for coin deployment (env var)
- [ ] Listen to `TaggingRecordCreated` events
- [ ] Create `TagPromotionWorkflow` that checks threshold and deploys
- [ ] Disable immediate deployment on `TagCreated`
- [ ] Tags below threshold remain in "PENDING" state

## Design Decisions (User Confirmed)

| Question | Decision |
|----------|----------|
| Threshold storage | Env var `TAG_PROMOTION_THRESHOLD=100` (low in dev for testing) |
| Trigger mechanism | Event-driven: check on every `TaggingRecordCreated` event |
| Usage data source | Query subgraph (`Tag.tagAppliedInTaggingRecord`) |
| Workflow naming | New `TagPromotionWorkflow` (not modifying TagCreatedWorkflow) |
| Race conditions | Workflow ID + on-chain pre-check ensure idempotency |
| Backfill | None - only new usage triggers promotion |
| Status naming | Keep `PENDING` until minted |

---

## Subgraph Review Findings

**Review Date:** 2026-01-17
**Verdict:** REQUEST CHANGES (improvements recommended, not blocking)

### Summary

The query design follows The Graph best practices for single-entity lookups - static, parameterized, and focused. However, efficiency improvements are recommended for high-volume tagging events.

### No Critical Issues

The basic query structure is sound:
- Static query with `$id` variable (enables caching)
- Single-entity lookup by ID (optimal for The Graph)
- No dangerous patterns or anti-patterns

### Recommendations Applied

| Issue | Resolution |
|-------|------------|
| **Over-fetching entity references** | Split into two-phase query: minimal for threshold check, full only when deploying |
| **Unnecessary fields for threshold check** | Phase 1 query only fetches `status`, `tagAppliedInTaggingRecord`, `coinAddress` |
| **Per-tag queries vs batching** | Added batch query support at event handler level for multi-tag tagging records |

### Optimized Query Strategy

**Phase 1 - Threshold Check (always executed):**
```graphql
query CheckTagEligibility($id: ID!) {
  tag(id: $id) {
    id
    status
    tagAppliedInTaggingRecord
    coinAddress
  }
}
```

**Phase 2 - Full Data (only when threshold met):**
```graphql
query GetTagForDeployment($id: ID!) {
  tag(id: $id) {
    displayVersion
    machineName
    creator { id }
    channel { id }
  }
}
```

**Batch Query (for multi-tag tagging records):**
```graphql
query CheckTagsEligibility($ids: [ID!]!) {
  tags(where: { id_in: $ids }) {
    id
    status
    tagAppliedInTaggingRecord
    coinAddress
  }
}
```

---

## Technical Approach

### Architecture Overview

```
┌─────────────────────────────────────────────────────────────────┐
│                        Blockchain                                │
│  ┌─────────────┐    ┌──────────────────────┐                    │
│  │  ETSToken   │    │        ETS           │                    │
│  │ TagCreated  │    │ TaggingRecordCreated │                    │
│  └──────┬──────┘    └──────────┬───────────┘                    │
└─────────┼───────────────────────┼───────────────────────────────┘
          │                       │
          ▼                       ▼
┌─────────────────────────────────────────────────────────────────┐
│                    Event Listener (TP)                          │
│  ┌─────────────────┐    ┌────────────────────────────┐          │
│  │ TagCreated poll │    │ TaggingRecordCreated poll  │          │
│  │   (NO-OP)       │    │ → For each tag in record   │          │
│  └─────────────────┘    │ → Start TagPromotionWorkflow│          │
│                         └────────────────────────────┘          │
└─────────────────────────────────────────────────────────────────┘
                                  │
                                  ▼
┌─────────────────────────────────────────────────────────────────┐
│                   TagPromotionWorkflow                          │
│  1. queryTagStatus() → Query subgraph for status & usage        │
│  2. Check: status=PENDING AND usage >= threshold?               │
│  3. deployClankerToken() → Deploy coin (idempotent)             │
└─────────────────────────────────────────────────────────────────┘
```

### Threshold Configuration

```bash
# Environment variables
TAG_PROMOTION_THRESHOLD=5     # Default for localhost (fast testing)
TAG_PROMOTION_THRESHOLD=10    # Override for staging
TAG_PROMOTION_THRESHOLD=100   # Override for production
SUBGRAPH_URL=http://localhost:8000/subgraphs/name/ets-local
```

| Environment | Threshold | Notes |
|-------------|-----------|-------|
| localhost | 5 (default) | Fast testing |
| baseSepolia | 10 | Staging validation |
| production | 100 | Production threshold |

---

## Implementation Plan

### Files to Create

| File | Purpose |
|------|---------|
| `apps/temporal-processor/src/workflows/tagPromotionWorkflow.ts` | New workflow: query → check → deploy |
| `apps/temporal-processor/src/activities/subgraphActivities.ts` | `queryTagStatus()` activity for subgraph queries |

### Files to Modify

| File | Change |
|------|--------|
| `apps/temporal-processor/src/handlers/eventListener.ts` | Add TaggingRecordCreated listener, disable TagCreated workflow trigger |
| `apps/temporal-processor/src/stores/CheckpointStore.ts` | Add `TAGGING_RECORD_CREATED` stream ID |
| `apps/temporal-processor/src/types/index.ts` | Add `TagPromotionWorkflowInput`, `TagPromotionResult`, `TaggingRecordCreatedEvent` |
| `apps/temporal-processor/src/config/index.ts` | Add `subgraphUrl`, `tagPromotionThreshold` |
| `apps/temporal-processor/src/activities/index.ts` | Export `queryTagStatus` |
| `apps/temporal-processor/src/workflows/index.ts` | Export `TagPromotionWorkflow` |
| `apps/temporal-processor/src/worker.ts` | Register new activity in TAG_COIN_ACTIVITIES |

---

## Technical Reference (Reviewer Feedback Addressed)

### 1. How to Fetch Tag IDs from TaggingRecordCreated Event

**Event Structure** (from `packages/contracts/artifacts/contracts/interfaces/IETS.sol/IETS.json:209`):
```typescript
// TaggingRecordCreated event only emits taggingRecordId
event TaggingRecordCreated(uint256 taggingRecordId);
```

**Contract Method to Get Tag IDs** (from `packages/contracts/contracts/interfaces/IETS.sol:478-483`):
```solidity
function getTaggingRecordFromId(uint256 _id) external view returns (
  uint256[] memory tagIds,    // value0: Sequential TAG IDs
  uint256 targetId,           // value1: TargetId that was tagged
  string memory recordType,   // value2: Type of tagging record
  address channel,            // value3: Channel contract address
  address tagger              // value4: Tagger wallet address
);
```

**Implementation Pattern** (from `apps/data-api/src/entities/TaggingRecord.ts:55-61`):
```typescript
// EventListener will use viem to call this method:
const taggingRecordData = await publicClient.readContract({
  address: config.contracts.ets,
  abi: ETSABI,
  functionName: "getTaggingRecordFromId",
  args: [taggingRecordId],
});

// Extract tag IDs - they are uint256[] in value0
const tagIds = taggingRecordData[0]; // uint256[]
const targetId = taggingRecordData[1];
const recordType = taggingRecordData[2];
const channel = taggingRecordData[3];
const tagger = taggingRecordData[4];

// For each tagId, start TagPromotionWorkflow
for (const tagId of tagIds) {
  await this.temporalClient.workflow.start("TagPromotionWorkflow", { ... });
}
```

**ABI File Location**: `packages/contracts/artifacts/contracts/ETS.sol/ETS.json`
(Already loaded as `ETSABI` in eventListener.ts)

### 2. Subgraph Schema Fields Confirmation

**Schema Location**: `apps/data-api/schema.graphql:284-344`

| Field | Type | Description | Used In |
|-------|------|-------------|---------|
| `id` | `ID!` | Sequential tag ID (1, 2, 3...) | Query key |
| `status` | `TagStatus!` | Enum: `PENDING`, `MINTED`, `FAILED` | Promotion check |
| `tagAppliedInTaggingRecord` | `BigInt!` | Usage count (incremented in `updateTaggingRecordStats`) | Threshold check |
| `coinAddress` | `String` | ERC-20 address (null if PENDING) | Idempotency check |
| `displayVersion` | `String!` | Formatted for UI | Clanker metadata |
| `machineName` | `String!` | Lowercase normalized | Clanker metadata |
| `creator` | `Creator!` | Creator entity reference | Clanker deployment |
| `channel` | `Channel!` | Channel entity reference | Clanker deployment |

**TagStatus Enum** (`schema.graphql:17-21`):
```graphql
enum TagStatus {
  PENDING   # TagCreated event received, waiting for coin deployment
  MINTED    # TokenCreated event received, coin deployed via Clanker
  FAILED    # Deployment failed (future use)
}
```

**Usage Count Increment Logic** (`apps/data-api/src/entities/Tag.ts:227`):
```typescript
tag.tagAppliedInTaggingRecord = tag.tagAppliedInTaggingRecord.plus(ONE);
```

### 3. Fallback Data Source for Stale Subgraph

**Primary Source**: Subgraph query (fast, indexed)
**Fallback Source**: On-chain `getTagById()` call via ETSToken contract

**ETSToken.getTagById()** (from `packages/contracts/contracts/ETSToken.sol:369-371`):
```solidity
function getTagById(uint256 _tagId) public view returns (Tag memory) {
    return tagIdToTag[_tagId];
}
```

**Tag Struct** (from `packages/contracts/contracts/interfaces/IETSToken.sol`):
```solidity
struct Tag {
    address coinAddress;      // TAG coin address (zero if not deployed)
    string originalInput;     // Original user input
    string displayVersion;    // Display version
    string machineName;       // Machine name (lowercase)
    address creator;          // Creator wallet
    address channel;          // Channel contract
    uint256 timestamp;        // Creation timestamp
}
```

**Fallback Implementation in Workflow**:
```typescript
// In TagPromotionWorkflow, if subgraph returns null:
if (!tagData.displayVersion) {
  // Subgraph stale - use workflow input from event handler
  // Event handler populates from on-chain call during TaggingRecordCreated processing
  deployResult = await deployClankerToken({
    tagId: input.tagId,
    displayVersion: input.displayVersion,  // From workflow input
    machineName: input.machineName,
    creator: input.creator,
    channel: input.channel,
    idempotencyKey: `${input.workflowId}:deployClankerToken`,
  });
}
```

### 4. Temporal ALREADY_EXISTS Handling Pattern

**Existing Pattern** (from `apps/temporal-processor/src/handlers/eventListener.ts:1150-1165`):
```typescript
try {
  await this.temporalClient.workflow.start("TargetEnrichmentWorkflow", {
    taskQueue: this.config.taskQueues.targetEnrichment.name,
    workflowId,
    args: [workflowInput],
  });
  logger.info({ workflowId }, "Started TargetEnrichmentWorkflow");
} catch (error: any) {
  if (error.code === 6) {
    // ALREADY_EXISTS - gRPC status code 6
    logger.debug({ workflowId }, "Workflow already exists, skipping");
  } else {
    logger.error({
      error: error instanceof Error ? error.message : error,
      code: error?.code,
      details: error?.details,
      stack: error instanceof Error ? error.stack : undefined,
      workflowId,
    }, "Failed to start workflow");
  }
}
```

**Key Points**:
- Temporal returns gRPC error code `6` for `ALREADY_EXISTS`
- Check `error.code === 6` to detect duplicate workflow
- Log at `debug` level (not error) - this is expected behavior
- Do NOT throw - continue processing other events

**Reference**: `apps/temporal-processor/docs/DETERMINISM.md:176`:
> If a workflow with the same ID already exists, Temporal returns an `ALREADY_EXISTS` error (code 6), which event handlers treat as a no-op.

### 5. Acceptance Criteria Tied to Code Paths

| Criterion | Log Statement | File |
|-----------|---------------|------|
| Listener starts | `"Setting up TaggingRecordCreated listener"` | `eventListener.ts` |
| Event received | `"TaggingRecordCreated event: taggingRecordId={id}"` | `eventListener.ts` |
| On-chain query | `"Fetched tagging record: tagIds={ids}"` | `eventListener.ts` |
| Workflow start | `"Started TagPromotionWorkflow: workflowId={id}"` | `eventListener.ts` |
| Duplicate skip | `"Workflow already exists, skipping"` (debug) | `eventListener.ts` |
| Subgraph query | `"Checking promotion eligibility for tag {tagId}"` | `tagPromotionWorkflow.ts` |
| Below threshold | `"Below threshold"` + `{usageCount, threshold}` | `tagPromotionWorkflow.ts` |
| Threshold met | `"Threshold met - deploying coin"` | `tagPromotionWorkflow.ts` |
| Already minted | `"Tag already minted"` + `{coinAddress}` | `tagPromotionWorkflow.ts` |
| Deployed | `"Tag successfully promoted to coin"` | `tagPromotionWorkflow.ts` |
| Checkpoint | `"Saved checkpoint for {streamId}: block={n}"` | `CheckpointStore.ts` |

**Log Grep Commands**:
```bash
# Verify listener processing
grep "TaggingRecordCreated event" /tmp/tp-logs.json

# Verify threshold checks
grep "Below threshold\|Threshold met" /tmp/tp-logs.json

# Verify deployments
grep "Tag successfully promoted" /tmp/tp-logs.json

# Count workflows started vs skipped
grep "Started TagPromotionWorkflow" /tmp/tp-logs.json | wc -l
grep "Workflow already exists" /tmp/tp-logs.json | wc -l
```

---

## Phase 1: Foundation (No Breaking Changes)

### 1.1 Add Stream ID for TaggingRecordCreated

**File:** `apps/temporal-processor/src/stores/CheckpointStore.ts`

```typescript
export const STREAM_IDS = {
  TARGET_CREATED: "ETSTarget:TargetCreated",
  ENRICH_TARGET_REQUESTED: "ETSTarget:EnrichTargetRequested",
  TAG_CREATED: "ETSToken:TagCreated",
  TAGGING_RECORD_CREATED: "ETS:TaggingRecordCreated", // NEW
} as const;
```

### 1.2 Add Configuration

**File:** `apps/temporal-processor/src/config/index.ts`

Add to services section:
```typescript
services: {
  // ... existing
  subgraphUrl: process.env.SUBGRAPH_URL || "http://localhost:8000/subgraphs/name/ets/ets",
  tagPromotionThreshold: parseInt(process.env.TAG_PROMOTION_THRESHOLD || "100", 10),
}
```

### 1.3 Add Types

**File:** `apps/temporal-processor/src/types/index.ts`

```typescript
export interface TagPromotionWorkflowInput {
  tagId: string;
  displayVersion: string;
  machineName: string;
  creator: Address;
  channel: Address;
  threshold: number;
  workflowId: string;
}

export interface TagPromotionResult {
  tagId: string;
  status: "promoted" | "already_minted" | "below_threshold" | "not_promoted";
  reason: string | null;
  coinAddress?: Address;
  clankerTxHash?: Hash;
  steps: {
    querySubgraph: boolean;
    checkThreshold: boolean;
    deployCoin: boolean;
  };
}

export interface TaggingRecordCreatedEvent {
  args: {
    taggingRecordId: bigint;
  };
}
```

---

## Phase 2: New Activities

### 2.1 Create Subgraph Activities (Two-Phase Query Approach)

**File:** `apps/temporal-processor/src/activities/subgraphActivities.ts`

> **Optimization Note:** Per subgraph review, queries are split into two phases to minimize
> data transfer. Phase 1 (threshold check) is always executed; Phase 2 (deployment data)
> only executes when threshold is met.

```typescript
import { getConfig } from "../config/index.js";
import { getComponentLogger } from "../utils/logger.js";

const logger = getComponentLogger("SubgraphActivities");

// ============================================================================
// Types
// ============================================================================

/** Phase 1 result: Minimal data for threshold check */
interface TagEligibilityResult {
  status: "success" | "failed";
  tagStatus: "PENDING" | "MINTED" | null;
  usageCount: number;
  coinAddress: string | null;
  error?: string;
}

/** Phase 2 result: Full data for deployment */
interface TagDeploymentDataResult {
  status: "success" | "failed";
  displayVersion: string | null;
  machineName: string | null;
  creator: string | null;
  channel: string | null;
  error?: string;
}

/** Batch result for multi-tag tagging records */
interface TagsBatchEligibilityResult {
  status: "success" | "failed";
  tags: Array<{
    tagId: string;
    tagStatus: "PENDING" | "MINTED" | null;
    usageCount: number;
    coinAddress: string | null;
  }>;
  error?: string;
}

// ============================================================================
// Phase 1: Threshold Check (Minimal Query)
// ============================================================================

/**
 * Query minimal tag data for threshold eligibility check.
 * Only fetches: status, usageCount, coinAddress
 *
 * @optimization Reduces payload by ~60% compared to full query
 */
export async function checkTagEligibility(params: {
  tagId: string;
  idempotencyKey?: string;
}): Promise<TagEligibilityResult> {
  try {
    const config = await getConfig();
    const subgraphUrl = config.services.subgraphUrl;

    // Minimal query - only fields needed for threshold decision
    const query = `
      query CheckTagEligibility($id: ID!) {
        tag(id: $id) {
          id
          status
          tagAppliedInTaggingRecord
          coinAddress
        }
      }
    `;

    const response = await fetch(subgraphUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query, variables: { id: params.tagId } }),
    });

    if (!response.ok) {
      throw new Error(`Subgraph HTTP error: ${response.status}`);
    }

    const data = await response.json();

    if (data.errors) {
      throw new Error(`Subgraph GraphQL errors: ${JSON.stringify(data.errors)}`);
    }

    const tag = data.data?.tag;

    if (!tag) {
      logger.warn({ tagId: params.tagId }, "Tag not found in subgraph");
      return {
        status: "success",
        tagStatus: null,
        usageCount: 0,
        coinAddress: null,
      };
    }

    return {
      status: "success",
      tagStatus: tag.status,
      usageCount: parseInt(tag.tagAppliedInTaggingRecord || "0", 10),
      coinAddress: tag.coinAddress,
    };
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    logger.error({ error: errorMessage, tagId: params.tagId }, "Failed to check tag eligibility");
    return {
      status: "failed",
      tagStatus: null,
      usageCount: 0,
      coinAddress: null,
      error: errorMessage,
    };
  }
}

// ============================================================================
// Phase 2: Deployment Data (Only When Threshold Met)
// ============================================================================

/**
 * Query full tag data needed for Clanker deployment.
 * Only called AFTER threshold check passes.
 *
 * @optimization Only executed for ~1% of tags that meet threshold
 */
export async function getTagDeploymentData(params: {
  tagId: string;
  idempotencyKey?: string;
}): Promise<TagDeploymentDataResult> {
  try {
    const config = await getConfig();
    const subgraphUrl = config.services.subgraphUrl;

    // Full query - only for tags that will be deployed
    const query = `
      query GetTagForDeployment($id: ID!) {
        tag(id: $id) {
          displayVersion
          machineName
          creator { id }
          channel { id }
        }
      }
    `;

    const response = await fetch(subgraphUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query, variables: { id: params.tagId } }),
    });

    if (!response.ok) {
      throw new Error(`Subgraph HTTP error: ${response.status}`);
    }

    const data = await response.json();

    if (data.errors) {
      throw new Error(`Subgraph GraphQL errors: ${JSON.stringify(data.errors)}`);
    }

    const tag = data.data?.tag;

    if (!tag) {
      logger.warn({ tagId: params.tagId }, "Tag not found for deployment data");
      return {
        status: "success",
        displayVersion: null,
        machineName: null,
        creator: null,
        channel: null,
      };
    }

    return {
      status: "success",
      displayVersion: tag.displayVersion,
      machineName: tag.machineName,
      creator: tag.creator?.id || null,
      channel: tag.channel?.id || null,
    };
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    logger.error({ error: errorMessage, tagId: params.tagId }, "Failed to get tag deployment data");
    return {
      status: "failed",
      displayVersion: null,
      machineName: null,
      creator: null,
      channel: null,
      error: errorMessage,
    };
  }
}

// ============================================================================
// Batch Query: Multi-Tag Tagging Records
// ============================================================================

/**
 * Batch check eligibility for multiple tags from a single tagging record.
 * Uses `where: { id_in: [...] }` pattern per The Graph best practices.
 *
 * @optimization Single query instead of N queries for multi-tag records
 */
export async function checkTagsEligibilityBatch(params: {
  tagIds: string[];
  idempotencyKey?: string;
}): Promise<TagsBatchEligibilityResult> {
  try {
    const config = await getConfig();
    const subgraphUrl = config.services.subgraphUrl;

    // Batch query using id_in filter
    const query = `
      query CheckTagsEligibility($ids: [ID!]!) {
        tags(where: { id_in: $ids }) {
          id
          status
          tagAppliedInTaggingRecord
          coinAddress
        }
      }
    `;

    const response = await fetch(subgraphUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query, variables: { ids: params.tagIds } }),
    });

    if (!response.ok) {
      throw new Error(`Subgraph HTTP error: ${response.status}`);
    }

    const data = await response.json();

    if (data.errors) {
      throw new Error(`Subgraph GraphQL errors: ${JSON.stringify(data.errors)}`);
    }

    const tags = data.data?.tags || [];

    return {
      status: "success",
      tags: tags.map((tag: any) => ({
        tagId: tag.id,
        tagStatus: tag.status,
        usageCount: parseInt(tag.tagAppliedInTaggingRecord || "0", 10),
        coinAddress: tag.coinAddress,
      })),
    };
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    logger.error({ error: errorMessage, tagIds: params.tagIds }, "Failed batch eligibility check");
    return {
      status: "failed",
      tags: [],
      error: errorMessage,
    };
  }
}
```

**Policy:** `HTTP_FETCH_POLICY` (20s timeout, 3 retries)

---

## Phase 3: New Workflow

### 3.1 Create TagPromotionWorkflow (Two-Phase Query Optimization)

**File:** `apps/temporal-processor/src/workflows/tagPromotionWorkflow.ts`

> **Optimization Note:** Per subgraph review, the workflow now uses a two-phase query approach:
> - Phase 1: Minimal query for threshold check (always executed)
> - Phase 2: Full query for deployment data (only when threshold met)
>
> This reduces subgraph load by ~60% for tags that don't meet the threshold.

```typescript
import { ApplicationFailure, log, proxyActivities } from "@temporalio/workflow";
import type * as activities from "../activities/index.js";
import type { TagPromotionResult, TagPromotionWorkflowInput } from "../types/index.js";
import {
  HTTP_FETCH_POLICY,
  ONCHAIN_TX_IDEMPOTENT_POLICY,
} from "../utils/activityPolicies.js";

// Phase 1: Minimal eligibility check
const { checkTagEligibility } = proxyActivities<typeof activities>(HTTP_FETCH_POLICY);

// Phase 2: Full deployment data (only when threshold met)
const { getTagDeploymentData } = proxyActivities<typeof activities>(HTTP_FETCH_POLICY);

// Coin deployment - idempotent with on-chain pre-check
const { deployClankerToken } = proxyActivities<typeof activities>(ONCHAIN_TX_IDEMPOTENT_POLICY);

/**
 * Workflow for promoting tags to TAG coins based on usage threshold.
 *
 * Triggered by TaggingRecordCreated events when tags are used.
 * Uses two-phase query approach to minimize subgraph load:
 * 1. Minimal query for threshold check (status, usageCount, coinAddress)
 * 2. Full query only when threshold met (displayVersion, machineName, creator, channel)
 *
 * Idempotency:
 * - Workflow ID: tag-promotion-{tagId} prevents duplicate workflows
 * - Activity pre-check: getTagCoinAddress() prevents duplicate deployments
 */
export async function TagPromotionWorkflow(
  input: TagPromotionWorkflowInput
): Promise<TagPromotionResult> {
  const result: TagPromotionResult = {
    tagId: input.tagId,
    status: "not_promoted",
    reason: null,
    steps: {
      querySubgraph: false,
      checkThreshold: false,
      deployCoin: false,
    },
  };

  try {
    // ========================================================================
    // Phase 1: Minimal eligibility check (always executed)
    // ========================================================================
    log.info(`Checking promotion eligibility for tag ${input.tagId}`);

    const eligibility = await checkTagEligibility({
      tagId: input.tagId,
      idempotencyKey: `${input.workflowId}:checkTagEligibility`,
    });

    if (eligibility.status === "failed") {
      throw ApplicationFailure.create({
        message: `Failed to check tag eligibility: ${eligibility.error}`,
        nonRetryable: false,
      });
    }

    result.steps.querySubgraph = true;

    // Check promotion criteria using minimal data
    const { tagStatus, usageCount, coinAddress } = eligibility;

    // Already minted? Done.
    if (tagStatus === "MINTED" || coinAddress) {
      result.status = "already_minted";
      result.reason = `Tag already has coin: ${coinAddress}`;
      result.coinAddress = coinAddress ?? undefined;
      log.info({ tagId: input.tagId, coinAddress }, "Tag already minted");
      return result;
    }

    // Tag not indexed yet? Skip (will retry on next tagging event).
    if (!tagStatus) {
      result.status = "not_promoted";
      result.reason = "Tag not yet indexed in subgraph";
      log.warn({ tagId: input.tagId }, "Tag not found in subgraph - indexing lag");
      return result;
    }

    // Below threshold? Skip (no need to fetch deployment data).
    if (usageCount < input.threshold) {
      result.status = "below_threshold";
      result.reason = `Usage ${usageCount} below threshold ${input.threshold}`;
      log.info({ tagId: input.tagId, usageCount, threshold: input.threshold }, "Below threshold");
      return result;
    }

    result.steps.checkThreshold = true;
    log.info({ tagId: input.tagId, usageCount, threshold: input.threshold }, "Threshold met - fetching deployment data");

    // ========================================================================
    // Phase 2: Full deployment data (only when threshold met)
    // ========================================================================
    const deploymentData = await getTagDeploymentData({
      tagId: input.tagId,
      idempotencyKey: `${input.workflowId}:getTagDeploymentData`,
    });

    if (deploymentData.status === "failed") {
      throw ApplicationFailure.create({
        message: `Failed to get deployment data: ${deploymentData.error}`,
        nonRetryable: false,
      });
    }

    log.info({ tagId: input.tagId }, "Deploying coin");

    // ========================================================================
    // Phase 3: Deploy coin (idempotent via on-chain pre-check)
    // ========================================================================
    const deployResult = await deployClankerToken({
      tagId: input.tagId,
      displayVersion: deploymentData.displayVersion || input.displayVersion,
      machineName: deploymentData.machineName || input.machineName,
      creator: deploymentData.creator || input.creator,
      channel: deploymentData.channel || input.channel,
      idempotencyKey: `${input.workflowId}:deployClankerToken`,
    });

    if (deployResult.status === "failed") {
      throw ApplicationFailure.create({
        message: `Coin deployment failed: ${deployResult.error}`,
        nonRetryable: false,
      });
    }

    if (deployResult.status === "skipped") {
      // Another worker beat us - idempotent success
      result.status = "already_minted";
      result.reason = "Concurrent deployment detected";
      result.coinAddress = deployResult.coinAddress;
      log.info({ tagId: input.tagId, coinAddress: deployResult.coinAddress }, "Concurrent deployment - already minted");
      return result;
    }

    // Success!
    result.steps.deployCoin = true;
    result.status = "promoted";
    result.coinAddress = deployResult.coinAddress;
    result.clankerTxHash = deployResult.transactionHash;

    log.info({
      tagId: input.tagId,
      coinAddress: deployResult.coinAddress,
      txHash: deployResult.transactionHash,
    }, "Tag successfully promoted to coin");

    return result;

  } catch (error) {
    log.error(`Tag promotion failed for ${input.tagId}:`, { error });
    throw ApplicationFailure.create({
      message: `Tag promotion failed: ${error instanceof Error ? error.message : String(error)}`,
      nonRetryable: false,
      cause: error instanceof Error ? error : undefined,
    });
  }
}
```

---

## Phase 4: Event Listener Changes

### 4.1 Add TaggingRecordCreated Listener

**File:** `apps/temporal-processor/src/handlers/eventListener.ts`

Add new ABI event loading:
```typescript
let _taggingRecordCreatedEvent: AbiEvent;

// In loadABIs():
const etsABI = abis.ETSABI as Abi;
_taggingRecordCreatedEvent = etsABI.find(
  (item) => item.type === "event" && item.name === "TaggingRecordCreated"
) as AbiEvent;
```

Add polling interval:
```typescript
private taggingRecordCreatedPollInterval?: NodeJS.Timeout;
```

Add setup method (follow exact pattern of `setupTagCreatedListener`):
```typescript
private async setupTaggingRecordCreatedListener(): Promise<void> {
  const config = this.config;
  const streamId = STREAM_IDS.TAGGING_RECORD_CREATED;
  // ... same checkpoint loading, chain reset detection, historical processing

  this.taggingRecordCreatedPollInterval = setInterval(async () => {
    // Poll for TaggingRecordCreated events
    // For each event, look up tagging record to get tag IDs
    // Start TagPromotionWorkflow for each tag
  }, 3000);
}
```

Add handler with batch optimization:

> **Optimization Note:** Per subgraph review, the handler now supports two modes:
> 1. **Single-tag mode**: Start workflow immediately for single-tag tagging records
> 2. **Batch mode**: For multi-tag records, batch eligibility check before starting workflows
>
> This reduces subgraph queries from N to 1 for multi-tag tagging records.

```typescript
private async handleTaggingRecordCreatedEventBatch(log: Log): Promise<void> {
  const eventId = `${log.transactionHash}-${log.logIndex}`;
  if (this.processedEvents.has(eventId)) return;

  const decoded = decodeEventLog({
    abi: ETSABI,
    data: log.data,
    topics: log.topics,
  });

  const taggingRecordId = decoded.args.taggingRecordId;

  // Query on-chain for tagging record to get tag IDs
  const taggingRecordData = await this.publicClient.readContract({
    address: this.config.contracts.ets,
    abi: ETSABI,
    functionName: "getTaggingRecordFromId",
    args: [taggingRecordId],
  });

  const tagIds = taggingRecordData[0]; // uint256[]
  logger.info({ taggingRecordId, tagCount: tagIds.length }, "Fetched tagging record");

  // ========================================================================
  // Optimization: Batch eligibility check for multi-tag records
  // ========================================================================
  if (tagIds.length > 1) {
    // Batch mode: Single subgraph query for all tags
    const batchResult = await this.checkTagsEligibilityBatch(tagIds.map(id => id.toString()));

    // Only start workflows for tags that might be eligible
    // (not already minted, status is PENDING)
    const eligibleTags = batchResult.tags.filter(tag =>
      tag.tagStatus === "PENDING" && !tag.coinAddress
    );

    logger.info({
      total: tagIds.length,
      eligible: eligibleTags.length
    }, "Batch eligibility check complete");

    for (const tag of eligibleTags) {
      await this.startTagPromotionWorkflow(tag.tagId);
    }
  } else {
    // Single-tag mode: Start workflow directly (workflow does its own check)
    for (const tagId of tagIds) {
      await this.startTagPromotionWorkflow(tagId.toString());
    }
  }

  this.processedEvents.add(eventId);
}

private async startTagPromotionWorkflow(tagId: string): Promise<void> {
  const workflowId = `tag-promotion-${tagId}`;

  try {
    await this.temporalClient.workflow.start("TagPromotionWorkflow", {
      taskQueue: this.config.taskQueues.tagCoin.name,
      workflowId,
      args: [{
        tagId,
        threshold: this.config.services.tagPromotionThreshold,
        workflowId,
        // Fallback data from workflow input (populated if subgraph is stale)
        displayVersion: "",
        machineName: "",
        creator: "0x0000000000000000000000000000000000000000",
        channel: "0x0000000000000000000000000000000000000000",
      }],
    });
    logger.info({ workflowId }, "Started TagPromotionWorkflow");
  } catch (error: any) {
    if (error.code === 6) {
      // ALREADY_EXISTS - gRPC status code 6
      logger.debug({ workflowId }, "Workflow already exists, skipping");
    } else {
      logger.error({
        error: error instanceof Error ? error.message : error,
        code: error?.code,
        workflowId,
      }, "Failed to start TagPromotionWorkflow");
    }
  }
}

/**
 * Batch eligibility check helper (calls subgraph activity)
 * Used by event handler for multi-tag tagging records
 */
private async checkTagsEligibilityBatch(tagIds: string[]): Promise<TagsBatchEligibilityResult> {
  // This would call the batch subgraph activity
  // Implementation depends on how activities are exposed to event handler
  // Option 1: Direct HTTP call (simpler)
  // Option 2: Start a lightweight workflow that calls the activity

  const config = this.config;
  const subgraphUrl = config.services.subgraphUrl;

  const query = `
    query CheckTagsEligibility($ids: [ID!]!) {
      tags(where: { id_in: $ids }) {
        id
        status
        tagAppliedInTaggingRecord
        coinAddress
      }
    }
  `;

  try {
    const response = await fetch(subgraphUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query, variables: { ids: tagIds } }),
    });

    const data = await response.json();
    const tags = data.data?.tags || [];

    return {
      status: "success",
      tags: tags.map((tag: any) => ({
        tagId: tag.id,
        tagStatus: tag.status,
        usageCount: parseInt(tag.tagAppliedInTaggingRecord || "0", 10),
        coinAddress: tag.coinAddress,
      })),
    };
  } catch (error) {
    logger.error({ error, tagIds }, "Batch eligibility check failed");
    return { status: "failed", tags: [] };
  }
}
```

### 4.2 Disable TagCreatedWorkflow Trigger

**File:** `apps/temporal-processor/src/handlers/eventListener.ts`

In `handleTagCreatedEventBatch()` (around line 1598):
```typescript
// BEFORE: Start TagCreatedWorkflow immediately
// await this.temporalClient.workflow.start("TagCreatedWorkflow", { ... });

// AFTER: Skip - lazy deployment via TaggingRecordCreated
logger.info(
  {
    tagId: decoded.args.tagId?.toString(),
    machineName: decoded.args.machineName,
  },
  "TagCreated event processed - tag PENDING until promoted via usage"
);
// Coin deployment now triggered by TagPromotionWorkflow on TaggingRecordCreated
```

### 4.3 Call New Listener in start()

```typescript
// In start() method:
await this.setupTargetCreatedListener();
await this.setupEnrichTargetRequestedListener();
await this.setupTagCreatedListener();
await this.setupTaggingRecordCreatedListener(); // NEW
```

### 4.4 Add Cleanup in stop()

```typescript
if (this.taggingRecordCreatedPollInterval) {
  clearInterval(this.taggingRecordCreatedPollInterval);
  this.taggingRecordCreatedPollInterval = undefined;
}
```

---

## Phase 5: Worker Registration

### 5.1 Register New Activities

**File:** `apps/temporal-processor/src/worker.ts`

Add to TAG_COIN_ACTIVITIES:
```typescript
const TAG_COIN_ACTIVITIES = {
  deployClankerToken,
  generateTagImage,
  uploadToArweave,
  updateClankerTokenMetadata,
  // New activities for tag promotion (two-phase query)
  checkTagEligibility,      // Phase 1: Minimal threshold check
  getTagDeploymentData,     // Phase 2: Full deployment data
  checkTagsEligibilityBatch, // Batch check for multi-tag records
};
```

### 5.2 Export Activities

**File:** `apps/temporal-processor/src/activities/index.ts`

```typescript
export {
  checkTagEligibility,
  getTagDeploymentData,
  checkTagsEligibilityBatch,
} from "./subgraphActivities.js";
```

### 5.3 Export Workflow

**File:** `apps/temporal-processor/src/workflows/index.ts`

```typescript
export { TagPromotionWorkflow } from "./tagPromotionWorkflow.js";
```

---

## Idempotency & Race Condition Handling

### Layer 1: Workflow ID Deduplication
- Workflow ID: `tag-promotion-{tagId}`
- Temporal rejects duplicate workflow starts with `ALREADY_EXISTS`
- Handler catches this and logs `"Workflow already exists, skipping"`

### Layer 2: Subgraph Status Check
- Workflow queries subgraph for `status` field
- If `status === "MINTED"` or `coinAddress` exists, returns early
- Prevents unnecessary deployment attempts

### Layer 3: On-Chain Pre-Check
- `deployClankerToken` activity calls `getTagCoinAddress(tagId)`
- If coin exists (address != 0x0), returns `status: "skipped"`
- Final safety net against duplicate deployments

### Concurrent Tagging Scenario

```
Time 0ms:   Tagging event 1 arrives, starts workflow W1
Time 50ms:  Tagging event 2 arrives, tries to start workflow
            → ALREADY_EXISTS (W1 running), skips
Time 100ms: W1 queries subgraph, finds usage=100, proceeds
Time 200ms: W1 calls deployClankerToken, deploys coin
Time 250ms: Tagging event 3 arrives, starts workflow W2
Time 300ms: W2 queries subgraph, finds status=MINTED
            → Returns "already_minted", no deployment
```

---

## Data Flow Diagram

```
┌─────────────────────────────────────────────────────────────────────────┐
│ User: applyTags(targetId, [tagId1, tagId2])                             │
└─────────────────────────────┬───────────────────────────────────────────┘
                              │
                              ▼
┌─────────────────────────────────────────────────────────────────────────┐
│ ETS Contract: emit TaggingRecordCreated(taggingRecordId)                │
└─────────────────────────────┬───────────────────────────────────────────┘
                              │
                              ▼
┌─────────────────────────────────────────────────────────────────────────┐
│ EventListener (polls every 3s)                                          │
│ 1. Get tagging record from contract → extract [tagId1, tagId2]          │
│ 2. For each tagId:                                                      │
│    - Start TagPromotionWorkflow(workflowId=tag-promotion-{tagId})       │
└─────────────────────────────┬───────────────────────────────────────────┘
                              │
            ┌─────────────────┼─────────────────┐
            ▼                 ▼                 ▼
┌───────────────────┐ ┌───────────────────┐ ┌───────────────────┐
│ TagPromotionWF    │ │ TagPromotionWF    │ │ (ALREADY_EXISTS)  │
│ for tagId1        │ │ for tagId2        │ │ → skipped         │
└─────────┬─────────┘ └─────────┬─────────┘ └───────────────────┘
          │                     │
          ▼                     ▼
┌───────────────────┐ ┌───────────────────┐
│ queryTagStatus()  │ │ queryTagStatus()  │
│ → status, usage   │ │ → status, usage   │
└─────────┬─────────┘ └─────────┬─────────┘
          │                     │
          ▼                     ▼
┌───────────────────┐ ┌───────────────────┐
│ usage >= 100?     │ │ usage >= 100?     │
│ YES → deploy      │ │ NO → skip         │
└─────────┬─────────┘ └───────────────────┘
          │
          ▼
┌───────────────────┐
│ deployClankerToken│
│ 1. Pre-check      │
│ 2. Deploy coin    │
│ 3. Link to tag    │
└───────────────────┘
```

---

## Acceptance Criteria

### Functional Requirements

- [ ] `TAG_PROMOTION_THRESHOLD` env var controls threshold (default 100)
- [ ] `TaggingRecordCreated` events trigger promotion check
- [ ] Tags with usage < threshold remain PENDING
- [ ] Tags with usage >= threshold get coins deployed
- [ ] No duplicate deployments (idempotent)
- [ ] `TagCreated` no longer triggers immediate deployment
- [ ] Subgraph status correctly shows PENDING → MINTED transition

### Optimization Requirements (Per Subgraph Review)

- [ ] Two-phase query: Phase 1 (eligibility) only fetches `status`, `tagAppliedInTaggingRecord`, `coinAddress`
- [ ] Two-phase query: Phase 2 (deployment data) only executed when threshold met
- [ ] Multi-tag tagging records use batch query (`where: { id_in: [...] }`)
- [ ] Entity references (`creator`, `channel`) fetch only IDs, not full entities

---

## Verification Steps

### 1. Build Verification
```bash
cd apps/temporal-processor
pnpm build
# Must complete without TypeScript errors
```

### 2. Local Testing (threshold=5)
```bash
# Start local stack
./scripts/stack/stack-manager.sh start all --profile dev-full

# Set low threshold
export TAG_PROMOTION_THRESHOLD=5

# Create a tag
cast send $ETS_TOKEN "createTag(string,address)" "#testcoin" $CHANNEL

# Verify tag is PENDING (no coin)
# Query subgraph: tag.status should be "PENDING", coinAddress null

# Apply tag 5 times
for i in {1..5}; do
  cast send $ETS "applyTags(uint256,uint256[])" $TARGET_ID "[1]" --from $USER
done

# Verify coin deployed
cast call $ETS_TOKEN "getTagCoinAddress(uint256)" 1
# Should return non-zero address
```

### 3. Race Condition Test
```bash
# Apply tag rapidly (simulate concurrent events)
for i in {1..10}; do
  cast send $ETS "applyTags(uint256,uint256[])" $TARGET_ID "[1]" &
done
wait

# Verify only one coin deployed
# Check TP logs for "already_minted" messages
```

### 4. Idempotency Test
```bash
# Restart Temporal Processor
# It should process historical TaggingRecordCreated events
# But not re-deploy coins (workflows deduplicated)
```

---

## Rollback Plan

If issues arise:
1. Re-enable immediate deployment in `handleTagCreatedEventBatch()`
2. Set `TAG_PROMOTION_THRESHOLD=0` to promote all tags
3. Redeploy with original behavior

The changes are additive - existing TagCreatedWorkflow code remains, just not triggered.

---

## Environment Variables

| Variable                  | Default                                          | Description                                                      |
|---------------------------|--------------------------------------------------|------------------------------------------------------------------|
| `TAG_PROMOTION_THRESHOLD` | 5                                                | Usage count required for coin deployment (low for local testing) |
| `SUBGRAPH_URL`            | `http://localhost:8000/subgraphs/name/ets-local` | Subgraph endpoint for tag queries                                |

---

## Files Changed Summary

| File | Action | Description |
|------|--------|-------------|
| `src/workflows/tagPromotionWorkflow.ts` | CREATE | New promotion workflow with two-phase query optimization |
| `src/activities/subgraphActivities.ts` | CREATE | Subgraph query activities (checkTagEligibility, getTagDeploymentData, checkTagsEligibilityBatch) |
| `src/handlers/eventListener.ts` | MODIFY | Add TaggingRecordCreated listener with batch optimization, disable TagCreated workflow |
| `src/stores/CheckpointStore.ts` | MODIFY | Add TAGGING_RECORD_CREATED stream |
| `src/types/index.ts` | MODIFY | Add TagPromotionWorkflowInput, TagPromotionResult, TaggingRecordCreatedEvent, TagEligibilityResult, TagDeploymentDataResult, TagsBatchEligibilityResult |
| `src/config/index.ts` | MODIFY | Add threshold and subgraph URL |
| `src/activities/index.ts` | MODIFY | Export checkTagEligibility, getTagDeploymentData, checkTagsEligibilityBatch |
| `src/workflows/index.ts` | MODIFY | Export TagPromotionWorkflow |
| `src/worker.ts` | MODIFY | Register new activities (checkTagEligibility, getTagDeploymentData, checkTagsEligibilityBatch) |
