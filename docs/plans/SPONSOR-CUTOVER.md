# Sponsor Attribution Cutover Plan

Cutover guide for migrating from legacy fee metrics to sponsor-aware attribution.

## Status

| Milestone | Date | Status |
|-----------|------|--------|
| Sponsor schema deployed | 2026-03-10 | Done |
| Phase 1a: Verification & Backfill | 2026-03-13 | Done (PR #697) |
| Phase 2: Explorer sponsor UI | 2026-03-16 | In progress (PR #701) |
| Flag enable (staging) | TBD | Pending verification |
| Flag enable (production) | TBD | After staging validation |
| Legacy field removal | TBD+1 release | After stable release cycle |

## Consumer Inventory

### Explorer (apps/explorer/)

| Consumer | Legacy field used? | Replacement | Status |
|----------|--------------------|-------------|--------|
| `lib/subgraph.ts` — fetchUser | No `feesPaid` | N/A | Clean |
| `lib/subgraph.ts` — fetchTag | No `feesPaid` | N/A | Clean |
| `lib/subgraph.ts` — fetchChannel | No `feesPaid` | N/A | Clean |
| `lib/sponsor.ts` — sponsor queries | Uses new fields | `isSponsor`, `taggingRecordsFeeSponsored`, etc. | Done |
| `hooks/useSubgraphData.ts` | No `feesPaid` | Sponsor-aware hooks added | Done |

### Other Consumers

| Consumer | Legacy field used? | Status |
|----------|--------------------|--------|
| apps/app/ (main web app) | Not checked (separate concern) | Out of scope |
| apps/ets-core-processor/ | No direct subgraph queries | Clean |
| apps/tagcaster-processor/ | No fee metric queries | Clean |
| scripts/ | No `feesPaid` references | Clean |
| Internal dashboard (/internal/status) | No fee metric queries | Clean |
| External integrations | None known | N/A |

### Schema Deprecation Status

Both `User.feesPaid` and `Tagger.feesPaid` carry `@deprecated` annotations in `apps/data-api/schema.graphql`:

```
@deprecated(reason: "Legacy metric; attributed to credited tagger and inaccurate for sponsored flows.")
```

## Replacement Fields

| Legacy field | Replacement field(s) | Entity | Notes |
|-------------|---------------------|--------|-------|
| `User.feesPaid` | `User.isSponsor`, `User.tagCreationsSponsored`, `User.taggingRecordsFeeSponsored`, `User.totalTaggingFeesSponsoredWei` | User | Sponsor-aware; tracks gas and fee sponsorship separately |
| `Tagger.feesPaid` | Same User-level sponsor fields | User | Tagger entity mirrors User |
| (implicit channel fee attribution) | `Channel.taggingRecordsFeeSponsored`, `Channel.totalTaggingFeesSponsoredWei` | Channel | Explicit channel sponsorship totals |
| (no per-operation history) | `TaggingRecordOperation` entity | TaggingRecord | Immutable operation history with per-op sponsor attribution |

## Feature Flag

The sponsor UI is controlled by `NEXT_PUBLIC_SPONSOR_UI_ENABLED` (default: `false`).

- **Flag OFF**: All Explorer pages render exactly as before. No sponsor fields are queried. Legacy behavior preserved.
- **Flag ON**: Sponsor badges, attribution lines, channel/user sponsor metrics, and operation history are displayed.

## Cutover Steps

### Enable (staging → production)

1. Set `NEXT_PUBLIC_SPONSOR_UI_ENABLED=true` in staging environment
2. Verify: all Explorer pages render correctly with sponsor data
3. Verify: test suite passes (`pnpm --filter explorer test`)
4. Monitor: check subgraph query latency (no regression from sponsor fields)
5. After 1 stable staging cycle: enable in production

### Rollback

If attribution defects appear after enabling:

1. Set `NEXT_PUBLIC_SPONSOR_UI_ENABLED=false` — immediately hides all sponsor UI
2. Revert any consumer-facing guidance that references new sponsor fields
3. Investigate and fix the attribution defect in the subgraph
4. Re-enable after fix is verified

No data migration or schema change is needed for rollback — the flag controls UI visibility only.

## Legacy Field Sunset

Legacy `feesPaid` fields will be removed after:

1. Sponsor UI has been enabled in production for one full release cycle
2. No external consumers have reported issues
3. Schema `@deprecated` annotations have been live for the duration

Removal is a schema-only change: drop the fields from `schema.graphql` and their initialization in entity handlers. No Explorer code changes needed (Explorer never queries these fields).
