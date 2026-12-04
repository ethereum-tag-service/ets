# Flow-Based Observability Plan

> **Superseded (2026-11-26, `ets-jzt6`)**: The flows this plan monitors ran in the ETS Core Processor (removed in `ets-ount.12`) and Tagcaster. Tagcaster is an external app adapter: github.com/ethereum-tag-service/tagcaster. The observatory flow analysis built from this plan was removed in `ets-jzt6.5`. This plan is a historical record.
>
> Working plan for replacing component-oriented health monitoring with workflow-oriented flow monitoring.
> Created: 2026-03-02 | Status: Draft — awaiting implementation

## 1. Problem Statement

ETS is a distributed event-processing system: smart contracts emit events, Temporal workflow processors consume them, perform off-chain work, and post results back on-chain. Each layer has its own failure modes, backpressure characteristics, and observability primitives (Prometheus counters, DynamoDB checkpoints, Temporal workflow state, RPC health).

Every component reports its own health independently. A processor says "I'm running." A checkpoint says "lag=0." A Temporal workflow says "RUNNING." But none of them answer: **is work flowing end-to-end?**

### Incident that exposed this

A Temporal batcher singleton accumulated 11,000+ history events, entered a replay timeout loop, and silently stalled for 3+ hours. Every health check reported green. The only honest signal was a monotonically increasing backlog visible in time-series data — data we had to build mid-incident (`ets-status-extract.sh` → `.stack/metrics/ets-status-history.jsonl`).

### Six findings, one root cause

| Finding | Why it happened |
|---------|----------------|
| Health checks that lie | They check component state, not work flow |
| Trends were the only honest signal | Snapshots can't show stalls; deltas can |
| Long-lived Temporal singletons are fragile | History explosion invisible to health checks |
| Restart fixes everything but breaks counters | Counter resets produce misleading deltas |
| Config/secrets invisible at runtime | No way to verify DRY_RUN=false without logs |
| 122 stuck jobs after recovery | Stale batch claims invisible to new batcher |

**Root cause**: We're monitoring components, not workflows.

## 2. Framework: Three Evaluation Layers

Evaluated in this order — if flow is broken, availability checks are noise:

| Layer | Question | Signal type |
|-------|----------|-------------|
| **Flow** | Is work moving? | Throughput, backlog, backlog delta, stall detection |
| **Failures** | Is work failing? | Activity failures (brick workflows), terminal job failures |
| **Availability** | Can work happen? | Boolean dependency checks + health thresholds |

## 3. Five Modeling Primitives

Common structural archetypes for every workflow:

| Primitive | Definition | Example (Flow 1) |
|-----------|------------|-------------------|
| **Trigger** | Event that creates work | Farcaster cast detected |
| **Backlog** | Accumulated unresolved work (depth + age) | `ets_tc_jobs_pending`, `ets_tc_jobs_oldest_pending_age_seconds` |
| **Resolution** | Observable outcome = "done" | Job status = CONFIRMED in TagJobStore |
| **Failure** | Terminal state that isn't resolution | `ets_tc_jobs_failed_final_total`, `ets_tc_tx_reverted_total` |
| **Dependency** | External system required for work | Farcaster Hub, Neynar, Postgres, Temporal, RPC, Wallets |

### Dependency model

Every dependency has **Availability** (Green/Red boolean — is it reachable?).

Some dependencies also have **Health** (Green/Yellow/Red thresholds — is it performing well?):
- RPC: availability + latency health
- Neynar API: availability + latency health
- Wallets: health only (balance thresholds — a wallet can't be "unavailable")

## 4. Active Workflows

| # | Name | Layer | Trigger | Resolution |
|---|------|-------|---------|------------|
| 1 | Farcaster cast → tagging record on-chain | L3 | Cast detected by FarcasterListener | Job CONFIRMED in TagJobStore |
| 2 | TargetCreated → target enriched | L2 | TargetCreated contract event | Metadata on Arweave + on-chain URI updated |
| 3 | TaggingRecordCreated → tag promoted | L2 | Usage threshold met on TaggingRecordCreated | ERC-20 deployed via Clanker |

**Independence**: L3 flow's resolution is "tagging record on-chain." Downstream L2 flows (enrichment, promotion) are triggered by that event but are separate workflows — not dependencies of Flow 1. Like saying sending an email includes the recipient reading it.

**Note**: TagCreated → coin deployed is NOT an active flow. Lazy Clanker Deployment (#547.10) deferred coin deployment to the threshold-based TagPromotionWorkflow. The TagCreatedWorkflow code exists but isn't triggered by the event listener.

## 5. Prototype: Flow 1 — Farcaster cast → tagging record on-chain

### 5.1 Backlog boundary metrics

| Metric | Name | Source | What it tells you |
|--------|------|--------|-------------------|
| **In** | Input rate | `ets_tc_jobs_enqueued_total` delta | Casts becoming jobs per interval |
| **Depth** | Backlog | `ets_tc_jobs_pending` snapshot | Current queue depth |
| **Age** | Oldest in-flight | `ets_tc_jobs_oldest_pending_age_seconds` | How stale is the oldest job? |
| **Out** | Throughput | `ets_tc_jobs_completed_total` delta | Jobs confirmed on-chain per interval |
| **Failed** | Terminal failures | `ets_tc_jobs_failed_final_total` delta | Jobs that will never complete |

### 5.2 Derived signals

| Signal | Formula | What it means |
|--------|---------|---------------|
| **Backlog delta** | depth(now) - depth(previous) | Growing (+) or shrinking (-)? |
| **Flow direction** | in - out | Positive = backlog building |
| **Stall** | depth > 0 AND out == 0 AND batcher_running == 1 | Work exists but nothing completing — the 3-hour stall pattern |

### 5.3 Why input volume must be explicit

Both "idle" (in=0, out=0, depth=0) and "balanced" (in=100, out=100, depth=0) show the same backlog. Without explicit input rate, you can't distinguish a system at rest from a system keeping up.

### 5.4 Counter reset handling

Prometheus counters zero on process restart. Negative delta between readings = restart, not negative throughput. Analysis must detect and mark these as reset events, not alarms.

### 5.5 Dependencies for Flow 1

| Dependency | Availability (G/R) | Health (G/Y/R) |
|------------|--------------------|-----------------|
| Farcaster Hub | `farcaster_hub reachable` | — |
| Neynar API | `neynar reachable` | Latency thresholds |
| Postgres | `postgres reachable` | — |
| Temporal | `temporal reachable` | — |
| RPC (Base Sepolia) | `rpc reachable` | Latency thresholds |
| Wallets | — | Balance thresholds only |

### 5.6 Operational thresholds (Flow 1)

Concrete numbers for verdict transitions — not formal SLOs, just operational thresholds that drive alerting:

| Signal | Warning | Critical | Rationale |
|--------|---------|----------|-----------|
| Age (oldest pending) | > 5 min | > 15 min | A job older than 5 min is unusual; 15 min means something is stuck |
| Depth (backlog) | > 100 | > 500 | Matches existing `metrics.json` thresholds |
| Backlog delta | > +50/interval | > +200/interval | Sustained growth means we're falling behind |
| Out = 0 (with depth > 0) | 1 interval | 2 intervals | The 3-hour stall pattern — catch it in 10-20 min |

### 5.7 Canary probe

**Problem canaries solve**: Every metric we collect is a *report about* work. Reports can lie — counters reset, checkpoints diverge from reality, gauges reflect in-memory state not ground truth. A canary is *actual work* that either completes or doesn't.

**Design**:
- Periodically inject a synthetic tagging job into the Tagcaster pipeline (e.g., every 10 minutes)
- The canary job carries a marker (e.g., `canary=true` flag or reserved tag like `#ets-canary`)
- Measure time from injection to CONFIRMED status
- If the canary doesn't resolve within the critical age threshold (15 min), that's a hard stall signal — independent of what any counter or health check says

**Properties**:
- End-to-end: exercises the full path from job enqueue → batch formation → chain submission → confirmation
- Lie-proof: doesn't depend on metrics being correct — either the job completes or it doesn't
- Cheap: one small job every 10 minutes is negligible load
- Must be filterable: canary jobs should be excluded from user-facing analytics and tagged so they don't pollute real tagging data

**Implementation note**: This is a later-phase addition. The metric-based flow analysis comes first because it's built on infrastructure that already exists. The canary adds a truth layer on top once the basics are working.

### 5.8 Temporal history guardrail

**Problem**: The batcher singleton accumulated 11,339 history events before entering a WorkflowTaskTimedOut replay loop. No metric detected this. The workflow reported RUNNING the entire time.

**Guardrail**: Periodically check the event history size of long-running Temporal workflows (particularly singletons like `tag-batcher-singleton`) and alert when approaching dangerous thresholds.

| Signal | Warning | Critical | Action |
|--------|---------|----------|--------|
| History event count | > 5,000 | > 8,000 | Warning: workflow should ContinueAsNew soon. Critical: terminate and let watchdog restart. |
| WorkflowTaskTimedOut count | > 0 | > 3 consecutive | Any replay timeout is abnormal. Three consecutive = stuck. |

**Collection**: `temporal workflow show --env staging -w <workflow-id> -o json` includes event history length. Can be added to the ets-status collector as a lightweight probe for known singletons.

**Long-term fix**: The batcher's `continueAsNew` threshold should be tuned more aggressively (currently too loose). But the guardrail catches the failure mode regardless of whether the code is fixed, which is the point.

## 6. Design Lineage

Our framework maps directly to established SRE patterns (Google's "Four Golden Signals," SLI/SLO methodology) — not by imitation, but by convergence on the same underlying truths:

| Our primitive | Golden Signal | Why we use our name |
|---------------|---------------|---------------------|
| In / Out | Traffic | "Traffic" is generic; "In/Out" describes directional flow through a pipeline |
| Depth | Saturation | "Saturation" implies capacity; "Depth" is the literal queue measurement |
| Age | Latency | "Latency" implies request/response; "Age" captures how long work has been waiting |
| Failed | Errors | Direct equivalent — we just scoped it to terminal failures |

We adopt the concepts (measure what matters to the user, not what's easy for components to report). We use domain-specific vocabulary because it reads without translation in the context of ETS workflows.

What we consciously chose not to adopt: formal SLO contracts, error budgets, burn rate calculations. These are organizational machinery for teams with SRE rotations and review cadences. Our system is small enough that operational thresholds + verdict logic serves the same purpose with less overhead.

## 7. What Exists Today

### Data collection layer (working)

- **`scripts/ets-status/ets-status.sh`** — Full JSON snapshot: chain, services, metrics, checkpoints, temporal queues
- **`scripts/ets-status/ets-status-extract.sh`** — Extracts compact JSONL from full snapshot
- **`.stack/metrics/ets-status-history.jsonl`** — Time-series JSONL (26 readings so far, ~10min interval)
- **Background collector** — `watch -n 600` loop (PID 3146783) appending readings

### Config registries (working)

All in `scripts/ets-status/config/`:

| File | Purpose | Relevant to flow model? |
|------|---------|------------------------|
| `metrics.json` | What metrics to extract + eval rules | Yes — has all L3 metrics needed for Flow 1 |
| `wallets.json` | Wallet balance thresholds | Yes — dependency health |
| `services.json` | Service probes | Partially — availability checks |
| `anomalies.json` | Misleading metric patterns | Yes — false positives |
| `remediation.json` | Condition → advisory action | Will need flow-specific entries |
| `not-yet-observable.json` | Known gaps | Yes — some are dependency gaps |

### Raw metrics already collected for Flow 1

The JSONL extract already captures:
- `tagcaster.jobs_pending` → **Depth** ✓
- `tagcaster.jobs_oldest_age_s` → **Age** ✓
- `tagcaster.batcher_running` → **Stall detection** component ✓

**Missing from JSONL extract** (exist in full JSON but not extracted):
- `ets_tc_jobs_enqueued_total` → **In** (counter, needs delta)
- `ets_tc_jobs_completed_total` → **Out** (counter, needs delta)
- `ets_tc_jobs_failed_final_total` → **Failed** (counter, needs delta)
- `ets_tc_batches_submitted_total` → batch throughput
- `ets_tc_tx_reverted_total` → on-chain failures

## 8. Implementation Plan

### Phase 1: Extend the extract (config + script changes)

**Goal**: Get all Flow 1 metrics into the JSONL time-series.

- **Update `ets-status-extract.sh`** — Add counter fields to the tagcaster section:
  - `jobs_enqueued_total` (from full JSON `.services["tagcaster-processor"].metrics.extracted.ets_tc_jobs_enqueued_total`)
  - `jobs_completed_total`
  - `jobs_failed_final_total`
  - `batches_submitted_total`
  - `tx_reverted_total`

  These are counter snapshots. Delta computation happens in Phase 2.

### Phase 2: Flow analysis layer (new script)

**Goal**: Compare consecutive JSONL readings and produce flow verdict.

- **Create `scripts/ets-status/ets-flow-analysis.sh`** (or integrate into ets-status skill):
  - Read last 2 lines from JSONL
  - Compute deltas for counters (with restart detection: negative delta → mark as reset)
  - Compute backlog delta and flow direction
  - Detect stall condition: depth > 0 AND out_delta == 0 AND batcher_running == 1
  - Evaluate against operational thresholds (section 5.6)
  - Output structured JSON:
    ```json
    {
      "flow": "farcaster-to-tagging-record",
      "interval_seconds": 600,
      "in": 12,
      "depth": 122,
      "age_seconds": 689739,
      "out": 8,
      "failed": 0,
      "backlog_delta": 4,
      "flow_direction": "building",
      "stall": false,
      "counter_reset": false,
      "verdict": "FLOWING"
    }
    ```
  - Verdict logic:
    - `IDLE` — in=0, out=0, depth=0
    - `FLOWING` — out > 0, depth stable or shrinking
    - `BUILDING` — in > out, backlog growing
    - `STALLED` — depth > 0, out=0, batcher running
    - `DRAINING` — in=0, out > 0, depth shrinking

### Phase 3: Dependency checks

- **Add dependency availability to flow output**:
  - Parse existing service health from JSONL (health endpoint status)
  - Add wallet health evaluation (existing wallet thresholds from `wallets.json`)
  - Structure as:
    ```json
    "dependencies": {
      "availability": {"temporal": true, "rpc": true, "postgres": true},
      "health": {"rpc_latency": "green", "wallets": "yellow"}
    }
    ```

### Phase 4: Temporal history guardrail

- **Add singleton workflow health probe to ets-status collector**:
  - Query `temporal workflow show --env staging -w tag-batcher-singleton -o json`
  - Extract history event count and recent WorkflowTaskTimedOut occurrences
  - Add to JSONL extract under `temporal.singletons.batcher`
  - Evaluate against thresholds from section 5.8

### Phase 5: Integrate into /ets-status skill

- **Update the ets-status skill prompt** to present flow-oriented output:
  - Lead with flow verdicts, not component health
  - Component details become supporting evidence under each flow
  - Dashboard format:
    ```
    ═══════════════════════════════════════════════════════════════
      ETS SYSTEM STATUS — Staging                 2026-03-02 05:06
    ═══════════════════════════════════════════════════════════════

      Flow 1 — Cast → Tagging Record:  FLOWING (in:12 out:8 depth:122 ↑4)
      Flow 2 — Target Enrichment:      IDLE (no events)
      Flow 3 — Tag Promotion:          IDLE (below threshold)

      Dependencies: 5/5 available | Wallets: WARNING (pool_0 low)
      Temporal: batcher 2,341 events (OK)
    ═══════════════════════════════════════════════════════════════
    ```

### Phase 6: Extend to Flows 2 and 3

- **Define metrics for remaining flows**:
  - Flow 2 (Target Enrichment): trigger = TargetCreated checkpoint advancing, resolution = enrichment success counter, failure = enrichment failed counter
  - Flow 3 (Tag Promotion): trigger = TaggingRecordCreated checkpoint advancing, resolution = promotion success counter, failure = promotion failed counter
  - Add flow model configs and analysis for each

### Phase 7: Canary probe

- **Implement synthetic end-to-end test for Flow 1**:
  - Inject a canary tagging job every 10 minutes (tagged with `canary=true` or reserved tag)
  - Track injection time → CONFIRMED time
  - Alert if canary doesn't resolve within critical age threshold (15 min)
  - Exclude canary jobs from user-facing analytics
  - This is the "lie-proof" layer — independent of whether metrics, counters, or checkpoints are accurate

### Future: Flow model config file

- **Create `scripts/ets-status/config/flows.json`** — Declarative flow definitions:
  ```json
  {
    "flows": [
      {
        "name": "farcaster-to-tagging-record",
        "layer": "L3",
        "label": "Cast → Tagging Record",
        "metrics": {
          "in": "ets_tc_jobs_enqueued_total",
          "depth": "ets_tc_jobs_pending",
          "age": "ets_tc_jobs_oldest_pending_age_seconds",
          "out": "ets_tc_jobs_completed_total",
          "failed": "ets_tc_jobs_failed_final_total"
        },
        "thresholds": {
          "age_warn": 300,
          "age_critical": 900,
          "depth_warn": 100,
          "depth_critical": 500,
          "stall_intervals": 2
        },
        "stall_indicator": "ets_tc_batcher_running",
        "dependencies": ["farcaster_hub", "neynar", "postgres", "temporal", "rpc"],
        "canary": {
          "enabled": false,
          "interval_seconds": 600,
          "max_age_seconds": 900
        }
      }
    ]
  }
  ```
  This makes adding new flows config-only, matching the existing registry pattern.

## 9. Open Items

| Item | Status | Notes |
|------|--------|-------|
| 122 stuck jobs | Unresolved | Stale batch_id claims from old batcher. Need cleanup sweep or manual SQL. |
| FarcasterTagWorkflow 100 failed | Tracked (ets-mj7) | Pre-existing, not related to flow model |
| TagPromotionWorkflow failures (39→42) | Needs investigation | Started appearing when batches resumed |
| EnrichTargetRequested checkpoint | Fixed by restart | Was pinned at 38,320,831; now at chain tip. Root cause: historical backfill error + misleading lag gauge. |
| Counter reset handling in analysis | Needs implementation | Negative delta = restart marker, not alarm |
| `not-yet-observable.json` gaps | 5 gaps listed | FarcasterListener status, active streams, channel address, state flags, deployer wallet |

## 10. Related Beads

- **ets-7gj** — Epic: ETS Operational Health (standing epic, parent for all findings)
- **ets-0wo** — Epic: ETS Observability Hardening (related, may overlap)
- **ets-os2** — Instrument Tagcaster Processor workflow metrics (related)
- **ets-28o** — Tagcaster health endpoint unreachable (likely resolved after restart)
- **ets-mj7** — FarcasterTagWorkflow failures (100 failed)
- **ets-2or**, **ets-9d9** — Prior ets-status findings

## 11. Collector Status

As of 2026-03-02 ~05:06 UTC:
- **Collector PID**: 3146783 (background `watch -n 600`)
- **Readings**: 26 accumulated in `.stack/metrics/ets-status-history.jsonl`
- **Interval**: 10 minutes
- **Started**: ~2026-03-02 01:23 UTC
