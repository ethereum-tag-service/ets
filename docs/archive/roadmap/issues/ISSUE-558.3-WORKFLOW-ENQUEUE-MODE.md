# Issue #558.3: FarcasterTagWorkflow Update (Enqueue Mode)

## Overview

```yaml
id: #558.3
status: NOT_STARTED
priority: HIGH
dependencies: ["#558.2"]
estimated: "1 day"
type: "Implementation"
objective: "Update FarcasterTagWorkflow to enqueue jobs instead of direct submission"
epic: #558
phase: "Phase 3"
branch: feature/558.3-workflow-enqueue-mode
```

## Problem Statement

Currently, `FarcasterTagWorkflow` processes each Farcaster cast by:
1. Resolving fid → tagger address
2. Extracting tags and targetURI
3. Submitting transaction directly to the channel contract

This "1 cast → 1 tx" model limits throughput. To enable batching, the workflow should instead enqueue a TagJob and exit, delegating submission to the batcher workflow.

## Deliverables

- [x] Refactor FarcasterTagWorkflow to build TagJob
- [x] Call `enqueueTagJob(job)` activity
- [x] Add conditional path (feature flag controls batching vs direct mode)
- [x] Maintain workflow idempotency via `farcaster-tag-{castHash}` workflowId
- [x] Add feature flag for gradual rollout (`FARCASTER_BATCHING_ENABLED`)

## Technical Approach

### Current Workflow (Before)

```typescript
// apps/temporal-processor/src/workflows/FarcasterTagWorkflow.ts

export async function FarcasterTagWorkflow(params: FarcasterTagParams): Promise<void> {
  const { castHash, fid, text, embeds } = params;

  // Step 1: Resolve tagger address
  const tagger = await proxyActivities<FarcasterActivities>().resolveFidToAddress(fid);

  // Step 2: Extract tags
  const tags = extractHashtags(text);

  // Step 3: Build target URI
  const targetURI = buildFarcasterCastURI(fid, castHash);

  // Step 4: Submit transaction directly
  await proxyActivities<TaggingActivities>().submitTaggingTransaction({
    tagger,
    targetURI,
    tags,
    recordType: 'CAST',
  });
}
```

### Updated Workflow (After)

```typescript
// apps/temporal-processor/src/workflows/FarcasterTagWorkflow.ts

import { proxyActivities, workflowInfo } from '@temporalio/workflow';
import type { FarcasterActivities, BatchTaggingActivities } from '../activities';

const farcasterActivities = proxyActivities<FarcasterActivities>({
  startToCloseTimeout: '30s',
});

const batchActivities = proxyActivities<BatchTaggingActivities>({
  startToCloseTimeout: '10s',
});

export interface FarcasterTagParams {
  castHash: string;
  fid: number;
  text: string;
  embeds: string[];
  timestamp?: string;
}

export async function FarcasterTagWorkflow(params: FarcasterTagParams): Promise<void> {
  const { castHash, fid, text, embeds, timestamp } = params;

  // Step 1: Resolve tagger address
  const tagger = await farcasterActivities.resolveFidToAddress(fid);
  if (!tagger) {
    // No verified address - skip silently
    return;
  }

  // Step 2: Extract and normalize tags
  const tags = extractHashtags(text);
  if (tags.length === 0) {
    // No hashtags - nothing to do
    return;
  }

  // Step 3: Build target URI
  const targetURI = buildFarcasterCastURI(fid, castHash);

  // Step 4: Build TagJob
  const job: TagJobInput = {
    jobId: castHash,        // castHash is the natural idempotency key
    castHash,
    fid,
    tagger,
    targetURI,
    recordType: 'CAST',
    tags,
    tagCount: tags.length,
  };

  // Step 5: Enqueue job and exit (let batcher handle submission)
  await batchActivities.enqueueTagJob(job);

  // Workflow completes immediately - batcher will handle the rest
}

function extractHashtags(text: string): string[] {
  const pattern = /#(\w+)/g;
  const matches = text.matchAll(pattern);
  const tags = [...matches].map(m => m[1].toLowerCase());
  return [...new Set(tags)]; // Dedupe
}

function buildFarcasterCastURI(fid: number, castHash: string): string {
  return `https://warpcast.com/${fid}/${castHash}`;
}
```

### New Activity: enqueueTagJob

```typescript
// apps/temporal-processor/src/activities/batchTagging.ts

import { tagJobStore } from '../stores';

export interface TagJobInput {
  jobId: string;
  castHash: string;
  fid: number;
  tagger: string;
  targetURI: string;
  recordType: string;
  tags: string[];
  tagCount: number;
}

export async function enqueueTagJob(job: TagJobInput): Promise<boolean> {
  return await tagJobStore.enqueue(job);
}

export type BatchTaggingActivities = {
  enqueueTagJob: typeof enqueueTagJob;
};
```

### Workflow Idempotency

The workflow already uses `farcaster-tag-{castHash}` as its workflowId, ensuring:
- Duplicate cast events don't create duplicate workflows
- Workflow restart doesn't create duplicate jobs (same workflowId)
- TagJob store upsert provides second-layer idempotency

```typescript
// In event listener / workflow starter
const workflowId = `farcaster-tag-${castHash}`;
await workflowClient.start(FarcasterTagWorkflow, {
  workflowId,
  taskQueue: 'ets-farcaster',
  args: [{ castHash, fid, text, embeds }],
});
```

### Feature Flag for Rollout

```typescript
// apps/temporal-processor/src/config/index.ts

export const config = {
  // ...existing config...

  farcasterTagging: {
    // When true, enqueue jobs for batcher. When false, submit directly.
    useBatching: process.env.FARCASTER_BATCHING_ENABLED === 'true',
  },
};
```

```typescript
// In workflow
if (config.farcasterTagging.useBatching) {
  await batchActivities.enqueueTagJob(job);
} else {
  // Legacy: direct submission
  await taggingActivities.submitTaggingTransaction({...});
}
```

### Files to Modify

| File | Change |
|------|--------|
| `apps/temporal-processor/src/workflows/FarcasterTagWorkflow.ts` | Refactor to enqueue mode |
| `apps/temporal-processor/src/activities/index.ts` | Export BatchTaggingActivities |
| `apps/temporal-processor/src/config/index.ts` | Add batching feature flag |
| `apps/temporal-processor/src/worker.ts` | Register new activities |

### Files to Create

| File | Purpose |
|------|---------|
| `apps/temporal-processor/src/activities/batchTagging.ts` | enqueueTagJob activity |

## Acceptance Criteria

- [x] FarcasterTagWorkflow builds TagJob from cast data
- [x] Workflow calls `enqueueTagJob` and exits (when batching enabled)
- [x] Direct submission preserved as fallback (feature flag OFF)
- [x] Workflow idempotency maintained via workflowId
- [x] Feature flag allows gradual rollout
- [x] Build passes, TagJobStore tests pass
- [x] No regression in cast processing (legacy path preserved)

## Dependencies

- **#558.2 TagJob Store**: Required for `enqueueTagJob` activity

## Notes

- Workflow completion is now much faster (just enqueue, no tx wait)
- Actual tagging happens asynchronously via batcher
- Users may notice slight delay vs. immediate tagging (acceptable tradeoff)
- Feature flag enables safe rollout and rollback

---

## Migration Plan

### Phase 1: Deploy with Flag Off

1. Deploy updated workflow with `FARCASTER_BATCHING_ENABLED=false`
2. Verify existing direct submission still works
3. Monitor for regressions

### Phase 2: Enable for New Casts

1. Set `FARCASTER_BATCHING_ENABLED=true`
2. Deploy TagBatcherWorkflow (558.4) concurrently
3. Monitor job queue depth
4. Verify casts are being batched and submitted

### Phase 3: Remove Legacy Path

1. After stable operation (1 week+), remove feature flag
2. Remove direct submission code path
3. Simplify workflow

Generated from Epic #558 - Tagcaster Level 0 Batching
