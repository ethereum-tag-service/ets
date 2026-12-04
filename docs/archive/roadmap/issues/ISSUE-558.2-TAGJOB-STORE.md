# Issue #558.2: TagJob Store (Postgres)

## Overview

```yaml
id: #558.2
status: NOT_STARTED
priority: HIGH
dependencies: []
estimated: "1-2 days"
type: "Implementation"
objective: "Create persistent TagJob store with idempotent upsert on castHash"
epic: #558
phase: "Phase 2"
branch: feature/558.2-tagjob-store
```

## Problem Statement

The batching system needs to track individual tagging jobs (one per Farcaster cast) with:
- Idempotent insertion (no duplicates on workflow restart)
- Status tracking through the job lifecycle
- Batch assignment for submitted jobs
- Transaction confirmation tracking

Currently, FarcasterTagWorkflow submits transactions directly. To enable batching, jobs must be queued persistently.

## Deliverables

- [x] Create `tag_jobs` table schema (Drizzle migration)
- [x] Implement TagJobStore interface with idempotent upsert
- [x] Add status transition methods
- [x] Add batch assignment tracking
- [x] Add indexes for efficient pending job queries
- [x] Write unit tests

## Technical Approach

### TagJob Data Model

```typescript
type TagJobStatus =
  | "PENDING"       // Awaiting batch assignment
  | "SUBMITTED"     // Included in a submitted tx
  | "CONFIRMED"     // Transaction confirmed, job succeeded
  | "FAILED_RETRY"  // Failed, eligible for retry
  | "FAILED_FINAL"; // Failed, max retries exceeded

type TagJob = {
  jobId: string;          // castHash (hex string) - PRIMARY KEY
  castHash: string;       // same as jobId (for clarity)
  fid: number;            // Farcaster user ID
  tagger: string;         // resolved ETH address
  targetURI: string;      // Farcaster cast URL
  recordType: string;     // e.g. "CAST"
  tags: string[];         // normalized, de-duped tag strings
  tagCount: number;       // tags.length (for batch formation queries)

  status: TagJobStatus;
  batchId?: string;       // assigned when included in batch
  txHash?: string;        // transaction hash when submitted
  attemptCount: number;   // retry counter

  createdAt: string;      // ISO timestamp
  updatedAt: string;      // ISO timestamp
  lastError?: string;     // last failure reason
};
```

### Drizzle Schema

```typescript
// apps/temporal-processor/drizzle/schema.ts

import { pgTable, text, integer, timestamp, jsonb, index } from 'drizzle-orm/pg-core';

export const tagJobs = pgTable('tag_jobs', {
  jobId: text('job_id').primaryKey(),          // castHash
  castHash: text('cast_hash').notNull(),
  fid: integer('fid').notNull(),
  tagger: text('tagger').notNull(),
  targetUri: text('target_uri').notNull(),
  recordType: text('record_type').notNull(),
  tags: jsonb('tags').$type<string[]>().notNull(),
  tagCount: integer('tag_count').notNull(),

  status: text('status').$type<TagJobStatus>().notNull().default('PENDING'),
  batchId: text('batch_id'),
  txHash: text('tx_hash'),
  attemptCount: integer('attempt_count').notNull().default(0),

  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
  lastError: text('last_error'),
}, (table) => ({
  // Indexes for efficient queries
  statusIdx: index('tag_jobs_status_idx').on(table.status),
  statusCreatedIdx: index('tag_jobs_status_created_idx').on(table.status, table.createdAt),
  batchIdIdx: index('tag_jobs_batch_id_idx').on(table.batchId),
  txHashIdx: index('tag_jobs_tx_hash_idx').on(table.txHash),
}));
```

### TagJobStore Interface

```typescript
// apps/temporal-processor/src/stores/TagJobStore.ts

export interface TagJobStore {
  /**
   * Idempotent upsert - creates job if not exists, no-op if exists
   * Returns true if created, false if already existed
   */
  enqueue(job: Omit<TagJob, 'status' | 'attemptCount' | 'createdAt' | 'updatedAt'>): Promise<boolean>;

  /**
   * Fetch pending jobs ordered by creation time
   */
  fetchPending(options: { limit: number }): Promise<TagJob[]>;

  /**
   * Mark jobs as submitted with batch and tx info
   */
  markSubmitted(jobIds: string[], batchId: string, txHash: string): Promise<void>;

  /**
   * Mark jobs as confirmed (successful)
   */
  markConfirmed(jobIds: string[], txHash: string): Promise<void>;

  /**
   * Mark jobs as failed with retry
   */
  markFailedRetry(jobIds: string[], lastError: string): Promise<void>;

  /**
   * Mark job as permanently failed
   */
  markFailedFinal(jobId: string, lastError: string): Promise<void>;

  /**
   * Get job by ID
   */
  getJob(jobId: string): Promise<TagJob | null>;

  /**
   * Get jobs by batch ID
   */
  getJobsByBatch(batchId: string): Promise<TagJob[]>;

  /**
   * Get jobs by tx hash
   */
  getJobsByTxHash(txHash: string): Promise<TagJob[]>;

  /**
   * Reset failed jobs to pending for retry
   */
  resetForRetry(jobIds: string[]): Promise<void>;
}
```

### Implementation

```typescript
// apps/temporal-processor/src/stores/PostgresTagJobStore.ts

import { eq, and, asc, inArray } from 'drizzle-orm';
import { db } from '../db';
import { tagJobs } from '../../drizzle/schema';
import type { TagJob, TagJobStore } from './TagJobStore';
import { getComponentLogger } from '../utils/logger';

const logger = getComponentLogger('PostgresTagJobStore');

export class PostgresTagJobStore implements TagJobStore {
  async enqueue(job: Omit<TagJob, 'status' | 'attemptCount' | 'createdAt' | 'updatedAt'>): Promise<boolean> {
    try {
      await db.insert(tagJobs)
        .values({
          jobId: job.jobId,
          castHash: job.castHash,
          fid: job.fid,
          tagger: job.tagger,
          targetUri: job.targetURI,
          recordType: job.recordType,
          tags: job.tags,
          tagCount: job.tagCount,
          status: 'PENDING',
          attemptCount: 0,
        })
        .onConflictDoNothing({ target: tagJobs.jobId });

      logger.debug({ jobId: job.jobId }, 'Job enqueued');
      return true;
    } catch (error) {
      // Job already exists - idempotent success
      logger.debug({ jobId: job.jobId }, 'Job already exists');
      return false;
    }
  }

  async fetchPending(options: { limit: number }): Promise<TagJob[]> {
    const rows = await db.select()
      .from(tagJobs)
      .where(eq(tagJobs.status, 'PENDING'))
      .orderBy(asc(tagJobs.createdAt))
      .limit(options.limit);

    return rows.map(this.rowToJob);
  }

  async markSubmitted(jobIds: string[], batchId: string, txHash: string): Promise<void> {
    await db.update(tagJobs)
      .set({
        status: 'SUBMITTED',
        batchId,
        txHash,
        updatedAt: new Date(),
      })
      .where(inArray(tagJobs.jobId, jobIds));

    logger.info({ jobIds, batchId, txHash }, 'Jobs marked submitted');
  }

  async markConfirmed(jobIds: string[], txHash: string): Promise<void> {
    await db.update(tagJobs)
      .set({
        status: 'CONFIRMED',
        updatedAt: new Date(),
      })
      .where(and(
        inArray(tagJobs.jobId, jobIds),
        eq(tagJobs.txHash, txHash)
      ));

    logger.info({ jobIds, txHash }, 'Jobs marked confirmed');
  }

  async markFailedRetry(jobIds: string[], lastError: string): Promise<void> {
    await db.update(tagJobs)
      .set({
        status: 'FAILED_RETRY',
        lastError,
        attemptCount: sql`${tagJobs.attemptCount} + 1`,
        updatedAt: new Date(),
      })
      .where(inArray(tagJobs.jobId, jobIds));

    logger.warn({ jobIds, lastError }, 'Jobs marked for retry');
  }

  async markFailedFinal(jobId: string, lastError: string): Promise<void> {
    await db.update(tagJobs)
      .set({
        status: 'FAILED_FINAL',
        lastError,
        updatedAt: new Date(),
      })
      .where(eq(tagJobs.jobId, jobId));

    logger.error({ jobId, lastError }, 'Job permanently failed');
  }

  async getJob(jobId: string): Promise<TagJob | null> {
    const [row] = await db.select()
      .from(tagJobs)
      .where(eq(tagJobs.jobId, jobId))
      .limit(1);

    return row ? this.rowToJob(row) : null;
  }

  async getJobsByBatch(batchId: string): Promise<TagJob[]> {
    const rows = await db.select()
      .from(tagJobs)
      .where(eq(tagJobs.batchId, batchId));

    return rows.map(this.rowToJob);
  }

  async getJobsByTxHash(txHash: string): Promise<TagJob[]> {
    const rows = await db.select()
      .from(tagJobs)
      .where(eq(tagJobs.txHash, txHash));

    return rows.map(this.rowToJob);
  }

  async resetForRetry(jobIds: string[]): Promise<void> {
    await db.update(tagJobs)
      .set({
        status: 'PENDING',
        batchId: null,
        txHash: null,
        updatedAt: new Date(),
      })
      .where(inArray(tagJobs.jobId, jobIds));

    logger.info({ jobIds }, 'Jobs reset for retry');
  }

  private rowToJob(row: typeof tagJobs.$inferSelect): TagJob {
    return {
      jobId: row.jobId,
      castHash: row.castHash,
      fid: row.fid,
      tagger: row.tagger,
      targetURI: row.targetUri,
      recordType: row.recordType,
      tags: row.tags as string[],
      tagCount: row.tagCount,
      status: row.status as TagJobStatus,
      batchId: row.batchId ?? undefined,
      txHash: row.txHash ?? undefined,
      attemptCount: row.attemptCount,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      lastError: row.lastError ?? undefined,
    };
  }
}
```

### Files to Create

| File | Purpose |
|------|---------|
| `apps/temporal-processor/drizzle/migrations/XXXX_add_tag_jobs.ts` | Drizzle migration |
| `apps/temporal-processor/src/stores/TagJobStore.ts` | Interface and types |
| `apps/temporal-processor/src/stores/PostgresTagJobStore.ts` | Postgres implementation |
| `apps/temporal-processor/src/stores/index.ts` | Export factory |

### Files to Modify

| File | Change |
|------|--------|
| `apps/temporal-processor/drizzle/schema.ts` | Add tagJobs table |
| `apps/temporal-processor/package.json` | Ensure drizzle-orm is available |

## Acceptance Criteria

- [ ] `tag_jobs` table created via Drizzle migration
- [ ] Idempotent upsert: duplicate jobId inserts are no-ops
- [ ] Status transitions work correctly (PENDING → SUBMITTED → CONFIRMED)
- [ ] Batch and tx hash assignment tracked
- [ ] Indexes enable fast pending job queries
- [ ] Retry workflow supported (FAILED_RETRY → PENDING)
- [ ] Unit tests passing

## Dependencies

None - this is a foundation layer task (Layer 1 in Dependency Graph).

## Notes

- jobId = castHash provides natural idempotency
- 100-200 jobs/hour is trivial for Postgres
- Indexes on (status, createdAt) enable efficient batch formation queries
- Consider adding TTL cleanup for old CONFIRMED jobs (future optimization)

---

## Test Cases

### Test: Idempotent Upsert

```typescript
it('should not create duplicate jobs', async () => {
  const job = createTestJob('0xcast1');

  const created1 = await store.enqueue(job);
  const created2 = await store.enqueue(job);

  expect(created1).toBe(true);
  expect(created2).toBe(false);

  const jobs = await store.fetchPending({ limit: 100 });
  expect(jobs.length).toBe(1);
});
```

### Test: Status Transitions

```typescript
it('should track job lifecycle', async () => {
  await store.enqueue(createTestJob('0xcast1'));

  let job = await store.getJob('0xcast1');
  expect(job?.status).toBe('PENDING');

  await store.markSubmitted(['0xcast1'], 'batch-1', '0xtx1');
  job = await store.getJob('0xcast1');
  expect(job?.status).toBe('SUBMITTED');
  expect(job?.batchId).toBe('batch-1');

  await store.markConfirmed(['0xcast1'], '0xtx1');
  job = await store.getJob('0xcast1');
  expect(job?.status).toBe('CONFIRMED');
});
```

### Test: Fetch Pending Ordered by Creation

```typescript
it('should return pending jobs in FIFO order', async () => {
  await store.enqueue(createTestJob('0xcast1'));
  await store.enqueue(createTestJob('0xcast2'));
  await store.enqueue(createTestJob('0xcast3'));

  await store.markSubmitted(['0xcast2'], 'batch-1', '0xtx1');

  const pending = await store.fetchPending({ limit: 10 });
  expect(pending.map(j => j.jobId)).toEqual(['0xcast1', '0xcast3']);
});
```

Generated from Epic #558 - Tagcaster Level 0 Batching

---

## Validated Implementation Plan

_Validated 2026-01-23 via codebase analysis_

### Critical Corrections to Original Spec

**1. No Drizzle Setup Exists - NEW PHASE REQUIRED**
- Drizzle is NOT installed in temporal-processor
- No schema file, no migrations directory
- Must install: `drizzle-orm`, `pg`, `drizzle-kit`, `@types/pg`
- Must create: `drizzle.config.ts`, `src/db/index.ts`, `drizzle/schema.ts`

**2. PostgreSQL Port is 5433, NOT 5432**
- Temporal's PostgreSQL container runs on port 5433
- Connection: `host=localhost port=5433 user=temporal password=temporal database=temporal`

**3. Missing `sql` Import in Spec**
- Line 245 uses `sql` template literal but never imports it
- Required: `import { eq, and, asc, inArray, sql } from 'drizzle-orm';`

**4. ESM Import Extensions Required**
- All imports must include `.js` extension (ESM requirement)
- Example: `import { getComponentLogger } from '../utils/logger.js';`

**5. Idempotency Logic Correction**
- Original spec uses try/catch - incorrect approach
- Use `result.rowCount > 0` to determine if insert happened
- `onConflictDoNothing()` returns empty result, doesn't throw

### Verified File Locations

| File | Status | Actual Path |
|------|--------|-------------|
| Logger | EXISTS | `apps/temporal-processor/src/utils/logger.ts` |
| Store factory | EXISTS | `apps/temporal-processor/src/stores/index.ts` |
| Store pattern | EXISTS | `apps/temporal-processor/src/stores/FileCheckpointStore.ts` |
| Test pattern | EXISTS | `apps/temporal-processor/tests/unit/stores/FileCheckpointStore.test.ts` |
| Schema file | MISSING | Must create `drizzle/schema.ts` |
| DB client | MISSING | Must create `src/db/index.ts` |

### Implementation Sequence

**Phase 1: Drizzle Setup (NEW - 30 min)**
1. `cd apps/temporal-processor`
2. `pnpm add drizzle-orm pg`
3. `pnpm add -D drizzle-kit @types/pg`
4. Create `drizzle.config.ts` with port 5434
5. Create `src/db/index.ts` with connection
6. Add scripts: `db:generate`, `db:migrate`, `db:studio`

**Phase 2: Schema Definition (30 min)**
1. Create `drizzle/schema.ts` with tagJobs table
2. Run `pnpm db:generate` to create migration
3. Run `pnpm db:migrate` to apply
4. Verify with `pnpm db:studio`

**Phase 3: Store Implementation (1.5 hours)**
1. Create `src/stores/TagJobStore.ts` (interface + types)
2. Create `src/stores/PostgresTagJobStore.ts` (implementation with corrections)
3. Update `src/stores/index.ts` with factory function

**Phase 4: Tests (1 hour)**
1. Create `tests/unit/stores/PostgresTagJobStore.test.ts`
2. Follow FileCheckpointStore.test.ts pattern
3. Run `pnpm test:unit`

### Revised Estimate

**Original**: 1-2 days
**Revised**: 1.5 days (Drizzle setup adds ~4 hours)

### Environment Variables

```bash
DB_HOST=localhost
DB_PORT=5433
DB_USER=temporal
DB_PASSWORD=temporal
DB_NAME=temporal
```

### Success Criteria

- [x] Drizzle installed and configured
- [x] `tag_jobs` table created via migration
- [x] All .js import extensions in place
- [x] `sql` import added for attemptCount increment
- [x] Idempotency uses rowCount check (not try/catch)
- [x] Unit tests passing (10/10)
