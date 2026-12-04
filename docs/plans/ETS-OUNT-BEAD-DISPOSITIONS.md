<!-- last-verified: 2026-11-24 -->
# ETS-OUNT Bead Dispositions — Processor, Enrichment, and Swap-Relay Backlog

Durable record of the `ets-ount.14` backlog audit for epic `ets-ount`
(autonomous target data; ETS Core Processor eliminated). It supersedes the
proposals in [cutover matrix §5](./ETS-OUNT-CUTOVER-MATRIX.md#5-open-bead-dispositions-proposals-only--nothing-closed-here).

**Nothing here mutates `bd`.** The pilot executes each decision. Every close
or rewrite must carry a comment linking epic `ets-ount` and naming where the
remaining scope lives; suggested comment text is in the last column.

## Method

- Started from the 12 matrix §5 proposals.
- Fresh sweep on 2026-11-24 of every `open`, `in_progress`, `blocked`, and
  `deferred` bead (100 beads) over title, description, design, acceptance,
  and notes for: `enrich`, `processor`, `EVENT_PROCESSOR`, `event processor`,
  `reportSwap`, `TagSwap`, `swap relay`, `retry`, `monitoring`, `alert`,
  `wallet pool`, `post-deploy`, `metadata`, `observab`, `Temporal`,
  `ets-core`, `9091`, `checkpoint`. 45 hits; each was re-read with
  `bd show`/`bd list --json` and either dispositioned below or judged
  unrelated (listed at the end).
- Facts were checked against `origin/main` at `3b36e182` (all of `.4`–`.12`
  merged). `ets-17se.5` and `ets-3ip4.12` came from matrix §5 and did not
  match the sweep.

## Decisions

Actions: **close** (nothing survives, or what survives already lives
elsewhere), **rewrite** (goal survives; text must drop processor-era
scope), **retain** (unaffected or already correct; at most a cross-link).

| Bead | Status | Decision | Why | Remaining scope lives in | Suggested `bd` comment |
|---|---|---|---|---|---|
| `ets-f4w` Processor error-handling quality | open P2 | **rewrite** (matrix proposed close) | Most items name Tagcaster files that still exist, and `ets-ount.9` is scoped to target data, not code quality, so closing would lose them. **Kept**: 1 eviction memory leak (`castProcessor.ts`); 4 signal-handler race (Tagcaster's own `src/index.ts` shutdown/cleanup on SIGINT/SIGTERM/SIGUSR2); 5 event-callback silent failures (`castProcessor.ts`); 6 Neynar fallback masking errors (`tagcasterActivities.ts`); 7 subscription-loop error handling (`farcasterConnection.ts`); 8 reworded: `enqueueTagJob` (`batchTaggingActivities.ts`) calls `store.enqueue` with no retry, catches DB errors, and returns `{ status: "failed" }`, and `castProcessor.ts` then logs and drops the cast (the `batcher.ts` `withRetry` wraps only the batcher's own writes, not this enqueue path); 9 broad catch in `submitBatch` (`batchTaggingActivities.ts`); 11 HTTP server errors ignored (`server.ts`); Medium: error IDs on DB operations, transient-vs-permanent classification, partial-failure handling, and missing context in metrics update errors (`server.ts` `updateQueueDepthMetrics`, ~lines 37–45). **Dropped**: 2 PascalCase `TxFinalizerWorkflow.ts` (already fixed in PR #608); 3 missing await on `worker.shutdown()` and 12 `any` in `worker.ts` (Temporal worker deleted; no `worker.ts` remains); 10 stuck claimed jobs in `tagBatcherWorkflow.ts` and Medium "TagBatcherWorkflow error detection too broad" (the workflow no longer exists) | `ets-f4w` itself, re-scoped to `apps/tagcaster-processor` only | "Re-scoped under ets-ount: the ETS Core / temporal processor was deleted in ets-ount.12. Keep items 1, 4, 5, 6, 7, 9, 11, item 8 reworded as 'enqueueTagJob swallows DB errors and castProcessor drops the cast; no retry', and the Medium items (DB error IDs, error classification, partial failures, server.ts updateQueueDepthMetrics error context), all in apps/tagcaster-processor. Drop 2 (fixed in #608), 3 and 12 (worker.ts deleted), 10 and the TagBatcherWorkflow Medium item (workflow deleted)." |
| `ets-0wo` Observability hardening epic | open P2 | **rewrite** | Phases 1–3 are built on Temporal workflows, `ets_tp_*` processor metrics, `ets-core-alerts.yml` (deleted in `.12`), and processor wallets | `ets-0wo` re-scoped to surviving services: Channel API, Tagcaster, observatory. Children after this audit: `ets-450`, `ets-t70` (rewritten), `ets-yu6` (rewritten), plus generic metric-safety wrappers carried over from `ets-6gz` | "Re-scoped under ets-ount: processor, Temporal, and ets-core-alerts.yml are gone (ets-ount.12). Epic now covers Channel API, Tagcaster, and observatory, and adopts ets-6gz's surviving scope: metric calls (.inc/.dec/.observe/.set) must never throw into business logic, via centralized safe wrappers in apps/tagcaster-processor/src/utils/metrics.ts and apps/channel-api/src/observability/metrics.ts. Closed children: ets-5ny, ets-4nr, ets-cgw, ets-6gz, ets-sbo (see docs/plans/ETS-OUNT-BEAD-DISPOSITIONS.md)." |
| `ets-450` Activity timeout alert | open P2 | **retain** | `resolveFarcasterUser` is a live Tagcaster activity; the alert targets `tagcaster-alerts.yml`, which survives. Stays under the rewritten `ets-0wo` rather than `ets-ount.9`, whose scope is target data | `ets-450` | "Retained under ets-ount audit: Tagcaster-only, unaffected by processor removal." |
| `ets-5ny` Deployment revert spike alert | open P2 | **close** | Watches `ets_tp_workflows_total` for `TagPromotionWorkflow`; tag promotion was decommissioned in v0.4.0 and the metric died with the processor. Mint reverts now fail in the minter's own transaction | Nothing survives | "Closed under ets-ount: built on TagPromotionWorkflow / ets_tp_workflows_total, both gone (v0.4.0, ets-ount.12). Mints revert in the user's own tx." |
| `ets-4nr` Failed workflow sweeper | open P3 | **close** | Queries Temporal, which no longer exists. Tagcaster already dead-letters stuck jobs (`deadLetterStaleJobs`) | Nothing survives | "Closed under ets-ount: Temporal and the processor queue are gone (ets-ount.12); Tagcaster has its own dead-letter mechanism." |
| `ets-cgw` EventProcessor wallet pool observability | open P2 | **close** | Hardens the pool at HD positions 10–12, `EVENT_PROCESSOR_ROLE` grants, and silent `enrichTarget` failures. All three were removed (`.6`, `.12`) | Generic balance alerting for surviving wallets: rewritten `ets-0wo`; Channel API submitter/treasury: `ets-1csp.35` | "Closed under ets-ount: the pool, EVENT_PROCESSOR_ROLE, and enrichTarget no longer exist (ets-ount.6/.12). Wallet defunding is in docs/deployment/ETS-CORE-PROCESSOR-DECOMMISSION.md." |
| `ets-sbo` Deployer wallet observability | open P2 | **close** (matrix proposed rewrite) | The depleted wallet was the processor's Clanker deployer at mnemonic position 3, used by the decommissioned tag-promotion path. Coins are now minted by `ETSToken.mintTagCoin` inside the minter's transaction, so no ETS wallet pays for deployments. Its alert home (`ets-core-alerts.yml`) is deleted. Local fork funding already happens in `fund-local-operators.ts` | Surviving ETS-funded wallets are the Channel API submitter and treasury: `ets-1csp.35` (top-up automation with thresholds) and `docs/runbooks/channel-api/low-submitter-balance.md` | "Closed under ets-ount: no ETS wallet deploys coins after v0.4.0; mintTagCoin runs in the minter's tx. Surviving wallet-balance work is ets-1csp.35." |
| `ets-6gz` Defensive metric wrappers | open P3 | **close** | Every listed file is under the deleted `apps/ets-core-processor` | Generic metric-safety for Channel API and Tagcaster: rewritten `ets-0wo` | "Closed under ets-ount: all affected files were deleted with the processor (ets-ount.12). Metric-safety for surviving services folds into ets-0wo." |
| `ets-3u2` Remove `checkpoint_stuck_at_zero` anomaly | open P3 | **close** | `ets-ount.12` removed the processor anomalies and checkpoint metrics; no `checkpoint_stuck` or `ets_tp_` reference remains outside the cutover matrix | Done by `ets-ount.12` | "Closed under ets-ount: processor checkpoint anomalies and metrics removed in ets-ount.12; repo sweep finds none." |
| `ets-t70` Protocol analytics exporter | open P2 | **rewrite** | Subgraph-to-Prometheus metrics survive. The "Enrichment Completion 95% within 1h" SLO and Temporal-derived success counters do not | `ets-t70`: drop enrichment SLO and Temporal counters; optionally add observation counts by classification | "Re-scoped under ets-ount: no enrichment exists to time, and Temporal is gone. Keep subgraph-derived protocol metrics; consider TargetDataObservation counts by classification." |
| `ets-yu6` Grafana Cloud | open P3 | **rewrite** | Architecture is "Fly.io TP/TCP"; TP (the processor) is deleted | `ets-yu6`: Tagcaster and Channel API metrics only | "Re-scoped under ets-ount: the TP metrics source was deleted in ets-ount.12. Remaining sources: Tagcaster, Channel API." |
| `ets-hh6s` Hourly swap volume | deferred P1 | **rewrite** (stay deferred) | Its design is a processor polling swaps and an `onlyProcessor` reporter contract republishing them onchain. Spec §12.2 forbids exactly that relay pattern: "future swap analytics MUST index source-chain events directly." The goal (TAG coin volume in the graph) survives | `ets-hh6s`, redesigned to index source-chain swap events directly (subgraph or offchain analytics), no privileged reporter | "Rewrite required under ets-ount: the onlyProcessor ETSSwapReporter relay is forbidden by AUTONOMOUS-TARGET-DATA-SPEC.md §12.2. Goal retained; design must index source-chain events directly." |
| `ets-17se.5` Contract clarity nits | open P2 | **retain** | Its "swap deadline" is the Uniswap leg of router settlement, unrelated to the removed `reportSwap`/`TagSwap` relay | `ets-17se.5` | none needed |
| `ets-opg2.5.9` TargetFilterPlugin deploy + CLI | open P3 | **retain** | Filters target URIs only; no enrichment dependency. Re-verify against the `.5` input struct (now carries `targetDataVersion`/`targetData`) when implemented | `ets-opg2.5.9` | "Retained under ets-ount audit; the raw input now carries the target-data envelope (ets-ount.5)." |
| `ets-ount.9` Tagcaster atomic target data | open P3 | **retain** | Designated post-POC owner of matrix §2.7; Tagcaster currently emits empty envelopes | `ets-ount.9` | none needed |
| `ets-3ip4.12` Tagscan list follow-ups | open P2 | **retain** | General Tagscan UI debt; `.10` has landed, so no double-touch risk remains | `ets-3ip4.12` | none needed |
| `ets-1b1m.3` Purge `STAGING_MNEMONIC` | open P2 | **retain** | Independent key hygiene. Its named scripts still reference the mnemonic except `scripts/integration/test-batch-tagging.ts`, which no longer exists; drop that line when implementing | `ets-1b1m.3` | "Retained under ets-ount audit; test-batch-tagging.ts no longer exists." |
| `ets-2q6s.19` Update sequence diagrams for mintTagCoin | in_progress P3 (parent `ets-2q6s` closed) | **close** | Delivered by `ets-ount.14`: `docs/architecture/sequences/01-tag-coin-creation.md` now shows the user-initiated path, `TagCoinMinted`, and `TOKENIZED` | Done in `ets-ount.14` | "Closed under ets-ount: 01-tag-coin-creation.md rewritten in ets-ount.14 to the user-initiated mintTagCoin flow." |
| `ets-2q6s.20` Update agent/spec docs for mintTagCoin | in_progress P3 (parent closed) | **rewrite** | Processor CLAUDE/SPEC files are deleted; root CLAUDE.md's auto-mint claim was fixed in `ets-ount.14`; `packages/contracts/SPEC.md` covers `mintTagCoin`. `apps/data-api/SPEC.md` still omits `handleTagCoinMinted` and `TOKENIZED` semantics | `ets-2q6s.20`, narrowed to `apps/data-api/SPEC.md` | "Narrowed under ets-ount: processor docs deleted; root CLAUDE.md fixed in ets-ount.14. Remaining: document handleTagCoinMinted and TOKENIZED in apps/data-api/SPEC.md." |
| `ets-1mvb.5` ETSTarget subgraph tests incl. enrich | in_progress P2 (parent `ets-1mvb` closed) | **close** | `handleTargetEnriched` no longer exists. `tests/target/etstarget.test.ts` and `tests/target/target-data-observation.test.ts` (from `ets-ount.8`) cover target creation and observations | Done in `ets-ount.8` | "Closed under ets-ount: enrichment handler removed; target and observation tests shipped in ets-ount.8." |
| `ets-1mvb.9` Graph-node e2e smoke | in_progress P2 (parent closed) | **rewrite** | Still valuable, but its cross-mapping flow names "target enrichment"; `tests/e2e/graph-node-smoke.ts` has no observation coverage | `ets-1mvb.9`: replace enrichment with a `TargetDataObserved` → `TargetDataObservation` step; coordinate with `ets-ount.13` | "Re-scoped under ets-ount: swap 'target enrichment' for target-data observation indexing; coordinate with ets-ount.13." |
| `ets-3lh5` Audit sequence diagrams | open P2 | **rewrite** | `ets-ount.14` rewrote `01` and `02` from the shipped contracts (tag IDs, fee ordering, attribution, observation), replaced `03` with a superseded notice, and updated the sequences README; `04` received only a framing note and a link fix. Still unaudited: `04`, `05`, `05a` (Tagcaster), the two Channel API `.mmd` files, and the stale `.png` renders | `ets-3lh5`, narrowed to those files | "Narrowed under ets-ount: 01/02/03/README updated in ets-ount.14. Remaining: 04, 05, 05a, channel-api-*.mmd, PNG renders." |
| `ets-2oas` Clanker coin image/metadata | open P2 | **retain** with constraint | Concerns TAG coin metadata on Clanker, not target data, so it is outside the target-data contract. It must not reintroduce an ETS-operated post-deploy service; prefer metadata fixed at deployment | `ets-2oas` | "Retained under ets-ount audit. Constraint: no ETS-operated post-deploy updater; prefer metadata set at deployment (see the Constitution's No Protocol Processors)." |
| `ets-1csp.35` Channel API ops readiness | open P1 | **retain** (text fix) | Live Channel API work. Its text requires the treasury to differ from `ETS_PROCESSOR_KEY`, a key that no longer exists | `ets-1csp.35` | "ETS_PROCESSOR_KEY was retired in ets-ount.12; drop it from the distinct-identity list." |
| `ets-167k.4` Onchain role change monitoring | open P2 | **retain** | Monitors admin-role and beacon-ownership changes, which the spec's threat model (§14.2) names as the remaining trust assumption for provenance. No processor role exists to monitor | `ets-167k.4` | "Retained under ets-ount audit; raises in value: platform admin and beacon keys bound observation provenance (spec §14.2)." |
| `ets-3ip4.6`, `ets-3ip4.6.1` Post-POC Tagcaster | open P3 | **retain** | Already framed as an optional adapter with no processor privilege and no post-submit enrichment | same | none needed |
| `ets-1csp.41`, `ets-91jn`, `ets-opg2.17` Tagcaster Channel API path | open | **retain** (cross-link) | Not processor work; overlaps `ets-ount.9` because Tagcaster already submits through Channel API (empty envelopes) since `.7`. Implementers should sequence with `ets-ount.9` | same | "Cross-link: ets-ount.9 migrates Tagcaster's target data on the same Channel API path." |
| `ets-3ip4` Launch epic | open P1 | **retain** + comment | Already says Channel API is optional and Tagcaster is post-POC. Add the explicit dependency classification now recorded in launch truth | `ets-3ip4` | "Dependency classification (launch-truth.json protocol_model.dependency_boundary): protocol = ets-core; indexing = subgraph; optional app adapters = Channel API, t4.ag, Tagscan, Tagcaster, Channel Manager, Launch Shell. ETS Core Processor removed (ets-ount.12)." |

## Hits judged unrelated

These matched a sweep keyword but have no processor, enrichment, retry,
monitoring, post-deploy-metadata, or swap-relay investment tied to this epic:
`ets-167k` (security epic; child `ets-167k.4` above), `ets-1csp.36`,
`ets-1csp.42`, `ets-1csp.44`, `ets-2vcq.2`, `ets-3s16`, `ets-fcyp`,
`ets-fcyp.2`, `ets-fcyp.3`, `ets-fcyp.4`, `ets-mid`, and the `ets-ount`
epic and its own children (`.13`–`.16`).

`ets-mid` (per-job events via `applyTagsForManyBestEffort`) names the legacy
batch ABI removed by the Channel API v1 cutover; it may be obsolete for that
reason, which is outside this epic's audit.

## Execution order for the pilot

1. Rewrite `ets-0wo` first (it is the home other closes point to).
2. Close `ets-5ny`, `ets-4nr`, `ets-cgw`, `ets-sbo`, `ets-6gz`, `ets-3u2`,
   `ets-2q6s.19`, `ets-1mvb.5` with the comments above.
3. Rewrite `ets-f4w`, `ets-t70`, `ets-yu6`, `ets-hh6s`, `ets-2q6s.20`,
   `ets-1mvb.9`, `ets-3lh5`.
4. Add the comments on retained beads that have one.
