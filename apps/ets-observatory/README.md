<!-- last-reviewed: 2026-11-26 -->
# ETS Observatory

Observability stack for the Ethereum Tag Service: status collectors, Prometheus scrape config and alert rules, Grafana dashboards and alerting, and Alertmanager routing.

## Data Pipeline

1. **`collectors/ets-status.sh`** — Parallel collection of chain state and service health. Outputs structured JSON to stdout.
2. **`collectors/ets-status-extract.sh`** — Runs `ets-status.sh` and appends a compact JSONL line (chain block, wallet balances) to `.stack/metrics/ets-status-history.jsonl`.

## Quick Start

All commands run from the ETS repo root.

```bash
# One-shot health snapshot (JSON to stdout)
bash apps/ets-observatory/collectors/ets-status.sh

# Local stack instead of cloud staging
bash apps/ets-observatory/collectors/ets-status.sh --local
```

## Layout

```
apps/ets-observatory/
├── config/              # Registry JSON files (single source of truth)
│   ├── services.json    # Service definitions (name, layer, endpoints, queues)
│   ├── metrics.json     # Prometheus metric extraction rules + eval types
│   ├── wallets.example.json  # Wallet registry template (placeholder addresses)
│   ├── remediation.json # Condition → advisory action mapping
│   └── not-yet-observable.json  # Known observability gaps
├── collectors/
│   ├── ets-status.sh           # Main orchestrator (parallel collection)
│   ├── ets-status-extract.sh   # JSON → compact JSONL
│   ├── archive/                # Retired scripts
│   └── lib/
│       ├── chain.sh            # RPC + wallet balance collection
│       ├── service.sh          # Per-service health, metrics, logs
│       ├── merge.sh            # Combine all sections into final JSON
│       ├── preflight.sh        # Tool resolution (jq, temporal, fly, etc.)
│       └── utils.sh            # Timing, ISO timestamps
├── prometheus/                 # Prometheus config (mounted by docker-compose)
│   ├── prometheus.yml          # Scrape targets — local (docker-compose)
│   └── rules/
│       └── channel-api-alerts.yml  # Channel API alerts
├── grafana/                    # Grafana config (local provisioning + cloud dashboard exports)
│   ├── dashboards/             # Dashboard JSON exports for fly-metrics.net import
│   └── provisioning/
│       ├── alerting/           # Grafana Alerting (rules, contacts, policies)
│       ├── dashboards/         # Dashboard provisioning + folder config
│       │   ├── dashboards.yml
│       │   └── infrastructure/overview.json
│       └── datasources/
│           └── datasources.yml       # Prometheus datasource — local (docker-compose)
├── notifier/                   # Alerting integrations
│   └── alertmanager/           # Alertmanager config (mounted by docker-compose)
│       ├── alertmanager.yml    # Routing rules + receivers
│       └── discord_webhook_url.template
└── CLAUDE.md                   # AI agent context
```

## Config Registries

All config files live in `config/` and serve as the single source of truth for the `/ets-status` AI skill. The collection scripts read them at runtime and embed them in the JSON output.

| File | Purpose |
|------|---------|
| `services.json` | What services to probe (endpoints, health paths, Temporal queues) |
| `metrics.json` | What Prometheus metrics to extract and how to evaluate them |
| `wallets.local.json` | Wallet addresses with warn/critical thresholds, grouped by layer. Gitignored; copy `wallets.example.json` and fill in real addresses. Without it, the wallet check is skipped. `ETS_STATUS_WALLETS_FILE` overrides the path. |
| `remediation.json` | Condition-to-action mapping for the AI triage step |
| `not-yet-observable.json` | Known gaps in observability coverage |

To extend the system, edit the config files -- no script changes needed. See the extension guide in the `/ets-status` skill for details.

## Prerequisites

- **Required**: `jq` (JSON processing)
- **Optional**: `temporal` CLI, `fly` CLI, `curl`

Missing tools are detected at startup and their sections are skipped gracefully.

## Related

- [`/ets-status`](../../.claude/commands/ets-status.md) — AI skill that runs the collectors and triages findings
