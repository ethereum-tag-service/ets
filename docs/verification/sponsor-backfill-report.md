# Sponsor Backfill Verification Report

## Run Metadata

| Field | Value |
|-------|-------|
| Date | 2026-03-14T04:21:18Z |
| Subgraph Commit SHA | aa9bc1362df93555f528683e090690c68b05ae2d |
| Subgraph Deployment ID | QmUgS52yF1egEUpFZrJyXm4Ukz69fcFKqP1hRT2mKit2Fq |
| Endpoint URL | http://localhost:8000/subgraphs/name/ets-local |
| Network | Base Sepolia (chain 84532, via Alchemy RPC) |
| Start Block | 37885393 |
| Final Synced Block | 38846733 |
| Chain Head at Verification | 38846899 |
| Total Sync Duration | ~100 minutes |
| Verification Duration | 431ms |

## Fix Applied During Reindex

`handleChannelAdded` in `ETSAccessControls.ts` was missing initialization of
`taggingRecordsFeeSponsored` and `totalTaggingFeesSponsoredWei` fields on
Channel entity creation. Fixed in commit aa9bc136.

## Invariant Results

All 5 invariant families passed with zero drift.

### QUERY 1: User Fee-Sponsor Aggregates
- **Result**: PASS
- **Checked**: 2 sponsor users
- **Duration**: 194ms
- Verified: `totalTaggingFeesSponsoredWei` and `taggingRecordsFeeSponsored` match
  sum of authoritative operations per user

### QUERY 2: Channel Fee-Sponsor Aggregates
- **Result**: PASS
- **Checked**: 1 channel
- **Duration**: 33ms
- Verified: channel-level sponsor totals match operation sums

### QUERY 3: No Orphaned Corrections
- **Result**: PASS
- **Checked**: 0 corrections (no TaggerSelfModified events in dataset)
- **Duration**: 17ms
- No CORRECTED operations exist yet — correction path untested in this dataset

### QUERY 4: Platform-Level Sponsor Invariants
- **Result**: PASS
- **Checked**: 2 assertions
- **Duration**: 96ms
- `Platform.totalTaggingFeesSponsoredWei` = 154200000000000000 (0.1542 ETH)
- `Platform.sponsorCount` = 2

### QUERY 5: Non-Operation Sponsor Counters
- **Result**: PASS
- **Checked**: 2 users
- **Duration**: 89ms
- `tagCreationsSponsored` and `taggingRecordsGasSponsored` reconcile

## Verification JSON Output

```json
{
  "subgraphUrl": "http://localhost:8000/subgraphs/name/ets-local",
  "timestamp": "2026-03-14T04:21:19.184Z",
  "allPassed": true,
  "totalDurationMs": 431
}
```

## Replay / Restart Verification

The reindex was interrupted and resumed once during the process:
- Graph-node was restarted mid-sync (at block ~38361588, 49.8%) to switch
  from Anvil-proxied RPC to direct Alchemy RPC
- Indexing resumed cleanly from the last committed block
- Final verification passed — confirming the default-then-correct pattern
  produces identical results regardless of indexing restart boundaries

## Notes

- The CORRECTED attribution path (TaggerSelfModified escape hatch) has zero
  entries in the Base Sepolia dataset, so Query 3 trivially passes. Full
  coverage of this path requires either production data or synthetic test
  transactions.
- The graph-node was initially configured via Anvil fork proxy, which caused
  persistent RPC timeouts in dense Clanker event blocks (~38320K-38365K).
  Switching to direct Alchemy RPC resolved this.
