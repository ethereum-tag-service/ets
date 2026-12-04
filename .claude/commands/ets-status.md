# ETS System Status Command

## Health Check for ETS

**Default: cloud (staging).** Pass `--local` to check the local stack instead.

- `/ets-status` → checks **cloud** (staging)
- `/ets-status --local` → checks **local** (localhost)

The snapshot contains three things: the timestamp, the chain block, and the L1 (Protocol) and L2 (Infrastructure) wallet balances. It contains no service readings: the collector probes only the services listed in `config/services.json`, and that registry is empty.

Channel API health is not in this snapshot. It comes from Prometheus/Grafana: the Prometheus rules in `apps/ets-observatory/prometheus/rules/channel-api-alerts.yml` and the Grafana alert rules in `apps/ets-observatory/grafana/provisioning/alerting/rules.yml`.

Designed for AI agents to diagnose, triage, and remediate issues autonomously. All remediation commands are **advisory only** — present them for the operator to review and execute. This command NEVER auto-executes remediation.

---

## Part 1: Data Collection

Run the data collection script. It handles tool resolution, collection, and cleanup automatically. Output is structured JSON.

```bash
bash apps/ets-observatory/collectors/ets-status.sh [--local]
```

Pass `--local` if the user passed `--local` to this command. Save the JSON output for analysis.

The JSON output contains:
- `meta` — timestamp, mode, duration, versions
- `preflight` — tool paths (null if missing)
- `chain` — RPC status, block number, L1/L2 wallet balances with thresholds
- `services` — per-service probes from the services registry; `{}` while the registry is empty
- `config` — the registries, embedded for reference

**Registries** (single source of truth — edit these to extend the command):
- `apps/ets-observatory/config/services.json` — what services to probe (empty)
- `apps/ets-observatory/config/wallets.local.json` — what wallet balances to check (gitignored; template: `wallets.example.json`). When it is missing, `.chain.wallets_skipped` says so and `.chain.wallets` is empty.
- `apps/ets-observatory/config/metrics.json` — metric extraction + eval rules, applied only to services in the registry. Its Channel API entries are not read until Channel API is added to `services.json`.
- `apps/ets-observatory/config/remediation.json` — condition → advisory action mapping
- `apps/ets-observatory/config/not-yet-observable.json` — known observability gaps

---

## Part 2: Analysis

Read the JSON output and analyze each section. The config registries are embedded in the JSON at `.config` — use them for evaluation rules.

### Step 1: Snapshot

From `.meta`, report the snapshot timestamp and mode (cloud or local).

### Step 2: Chain

From `.chain`:
- Report RPC status and block number
- For each wallet in `.chain.wallets`, evaluate `balance_eth` against `warn_threshold` / `critical_threshold`:
  - Above warn → OK
  - Below warn, above critical → Warning
  - Below critical → Critical
- Group wallet findings by layer (`.layer` field on each wallet): L1 (Protocol), L2 (Infrastructure)

### Step 3: Services

`.services` is `{}` while `config/services.json` is empty, so there is nothing to report here. Say so in the summary rather than inferring service health.

If a service has been added to the registry, report each entry's health and log error counts, and evaluate its extracted metrics using the rules in `.config.metrics.metrics`:
- `threshold` — compare value against warn/critical numbers
- `zero_bad` — value of 0 triggers severity per which field (warn/critical) contains 0
- `equals_bad` — specific value indicates a problem
- `counter_context` — report snapshot value. For paired counters (failed + completed), calculate ratio. NEVER alarm on nonzero counters.
- `info` — report only

For Channel API health, point the operator to Prometheus/Grafana (`channel-api-alerts.yml`, Grafana alerting `rules.yml`, Alertmanager). Do not report Channel API status from this snapshot.

### Step 4: Summary Dashboard

```
═══════════════════════════════════════════════════════════════════
  ETS SYSTEM STATUS — Staging | Local            YYYY-MM-DD HH:MM
═══════════════════════════════════════════════════════════════════

  Overall: HEALTHY | WARNING (N issues) | CRITICAL (N issues)

  Chain: block N    Wallets: L1: OK | L2: OK
  Services: none registered
  Channel API: not in snapshot — check Prometheus/Grafana alerts
═══════════════════════════════════════════════════════════════════
  DETAIL (expand if WARNING or CRITICAL)
  ...findings from Steps 2-3...
═══════════════════════════════════════════════════════════════════
```

### Step 5: Action Items

Categorize findings using `.config.remediation`:

1. **Critical (act now)** — with advisory remediation commands
2. **Warning (investigate soon)** — with context
3. **Informational** — counter snapshots, throughput ratios
4. **Not Yet Observable** — from `.config.not_yet_observable.gaps`

---

## Part 3: Extension Guide

All extensions are config-only — edit the JSON files, no script changes needed.

| To add... | Edit file | Notes |
|-----------|-----------|-------|
| New metric | `apps/ets-observatory/config/metrics.json` | Add entry with grep_pattern + eval type; only read for services in services.json |
| New wallet | `apps/ets-observatory/config/wallets.local.json` | Add entry with thresholds; mirror the shape in `wallets.example.json` |
| New service | `apps/ets-observatory/config/services.json` | Add entry; also add its metrics to metrics.json |
| New failure mode | `apps/ets-observatory/config/remediation.json` | Add condition + advisory action |
| New observability gap | `apps/ets-observatory/config/not-yet-observable.json` | Move to metrics.json when implemented |

---

## Part 4: Improvement Loop Protocol

After completing the health check, run this triage protocol.

### Step 6: Run Log

Append a log entry to the active bead comment or session stash:

```
/ets-status run — YYYY-MM-DD HH:MM — cloud|local
Verdict: HEALTHY|WARNING|CRITICAL (N issues)
New findings: <list or none>
Beads created: <list or none>
```

### Step 7: Triage Findings → Beads

| Severity | Action | Priority | Link |
|----------|--------|----------|------|
| **Critical** | Create bead immediately | P1 | Wire to ets-7gj |
| **Warning** | Create bead unless transient and resolved in same session | P2 | Wire to ets-7gj |
| **Info (counter)** | No bead normally. Exception: high failed/completed ratio | P3 | Wire to ets-7gj |
| **Not-yet-observable** | Create deferred bead if gap impacts decisions | P3 | Wire to ets-7gj |

**Before creating any bead**, run `br search <keywords>` to check for duplicates.

```bash
br create --priority <P1|P2|P3> --type task --description "<finding details + remediation>"
br dep add <new-bead> ets-7gj --type parent-child
```

Present proposed beads for operator approval. Never auto-create.

### Step 8: Verification Gate

If verifying a prior fix:
1. Check if finding is resolved in current snapshot
2. If resolved, note it — do NOT close the bead yet
3. Require a **second clean snapshot** confirming stability
4. Only after two clean snapshots: `br close <bead-id>`

### Step 9: Present Work Queue

```bash
br ready
```

Highlight which beads were just created from this run vs. pre-existing.
