<!-- last-reviewed: 2026-05-01 -->
# ETS Observatory - Claude Context

Observability tooling for ETS system health: status collectors plus the Prometheus, Grafana, and Alertmanager configs.

## Overview

ETS Observatory contains:
- **Collectors**: Shell scripts that gather system health data and emit structured JSON
- **Config**: JSON registries for services, metrics, wallets, and remediation mapping
- **Alerting**: Grafana Alerting provisioning for fly-metrics.net (rules, contact points, policies)
- **Notifier**: Alertmanager config for local dev alerting

## Quick Reference

| Command | Purpose |
|---------|---------|
| `bash apps/ets-observatory/collectors/ets-status.sh [--local]` | Full health snapshot (JSON to stdout) |

## Data Pipeline

1. **`collectors/ets-status.sh`** — Collects chain and service health data (JSON to stdout).
2. **`collectors/ets-status-extract.sh`** — Appends a compact JSONL line (chain block, wallet balances) to `.stack/metrics/ets-status-history.jsonl`.

## Layout

```
apps/ets-observatory/
├── CLAUDE.md
├── config/       # Registry JSON (services, metrics, wallets, remediation)
├── collectors/   # ets-status scripts + lib
├── prometheus/   # Prometheus config (mounted by infrastructure/docker-compose.yml)
│   ├── prometheus.yml          # Local scrape config
│   └── rules/    # Alert rules (channel-api-alerts.yml)
├── grafana/      # Grafana provisioning (mounted by infrastructure/docker-compose.yml)
│   ├── dashboards/             # Exported dashboard JSON for fly-metrics.net
│   └── provisioning/
│       ├── alerting/            # Grafana Alerting (rules, contacts, policies)
│       ├── dashboards/
│       └── datasources/        # datasources.yml (local)
├── notifier/     # Alerting integrations
│   └── alertmanager/  # Alertmanager config (mounted by infrastructure/docker-compose.yml)
└── runbooks/
```

## Observability Stack Configs

The Observatory owns Prometheus, Grafana, and Alertmanager configurations:

| Directory | Purpose | Mounted by |
|-----------|---------|------------|
| `prometheus/` | Scrape config + alert rules | `infrastructure/docker-compose.yml` → `/etc/prometheus` |
| `grafana/provisioning/` | Dashboards, datasources, alerting | `infrastructure/docker-compose.yml` → `/etc/grafana/provisioning` |
| `notifier/alertmanager/` | Alert routing config (local dev only) | `infrastructure/docker-compose.yml` → `/etc/alertmanager` |

For local dev, configs are deployed via docker-compose volume mounts from `infrastructure/`.
For cloud observability, ETS uses fly-metrics.net (Fly.io native Prometheus/Grafana). Dashboard JSON exports are stored in `grafana/dashboards/` for import.

## Alerting

Two parallel alerting paths exist:

| Path | Used by | Format |
|------|---------|--------|
| `prometheus/rules/*.yml` | Local dev (docker-compose Prometheus + Alertmanager) | Prometheus alerting rules |
| `grafana/provisioning/alerting/*.yml` | Cloud (fly-metrics.net Grafana Alerting) | Grafana Alerting provisioning |

**Cloud alerting** (fly-metrics.net) uses Grafana's built-in alerting with file provisioning:
- `alerting/rules.yml` — All alert rule groups (converted from Prometheus rules)
- `alerting/contactpoints.yml` — Discord webhook contact point (requires `DISCORD_WEBHOOK_URL` env var)
- `alerting/policies.yml` — Notification routing policy

The `datasourceUid: grafanacloud-prom` in alert rules references the Fly.io native Prometheus datasource on fly-metrics.net. To find the correct UID: fly-metrics.net > Settings > Data Sources > Prometheus > UID. Update this UID in `rules.yml` if the datasource is configured differently.

## Notes

- Run collectors from the repo root for consistent relative paths and `.env` loading.
- Config files in `config/` are the single source of truth for the `/ets-status` command.
