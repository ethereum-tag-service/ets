<!-- last-verified: 2026-05-14 -->
# scripts — Public Interface Specification

Operator and automation CLI surface.

## Stability

| Interface | Stability |
|-----------|-----------|
| `stack-manager.sh` commands | **Stable** — primary operational interface |
| Temporal scripts | **Stable** — operator tools |
| E2E scripts | **Stable** — live network validation tools |
| Load scripts | **Stable** — staging validation tools |
| Git/repo automation hooks | Internal |

## Stack Manager (`scripts/stack/stack-manager.sh`)

Commands: `start|stop|restart|status|logs|seed|seed-trades|wallets|clean|healthcheck|smoke|cloud-*`

- Promise: service lifecycle orchestration for ETS local/cloud components.
- Side effects: starts/stops services, writes `.stack/` state/log/PID files, may remove Docker volumes on `clean`.
- `start all --profile dev-full --fresh`: Path A local-only reset that stops local services, removes intended local stack state/volumes non-interactively, starts a fresh Base Sepolia Anvil fork, deploys fresh fork contracts, rebuilds contract exports, funds local operators, starts enabled local services, and invokes `scripts/stack/smoke-test.sh`. It must refuse non-loopback mutation RPCs.
- `start all --profile dev-full` without `--fresh`: starts local services without redeploying Path A contracts. It is not a Path A recovery after Anvil has been stopped; use `--fresh` again so exported `forkBaseSepolia` addresses point at code on the current ephemeral fork.
- `STACK_FRESH_DRY_RUN=1 start all --profile dev-full --fresh`: validation-only test hook that prints the accepted cleanup/startup plan and exits before cleanup, deployment, funding, or service startup.
- `smoke`: standalone Path A verification for a running `dev-full` fresh stack. It checks the `anvilFork` CLI read/write path, fresh contract code, CLI/dist/subgraph address coherence, ETSChannel policy state, subgraph indexing of a newly-created smoke tag, and Channel API health/capabilities when enabled. Evidence is written under `.stack/logs/smoke/`; failure output includes the failing step, command, elapsed time, sanitized stdout/stderr tail, and sanitized tails from relevant `.stack/logs/*` files.

## Temporal Operations (`scripts/temporal/*.sh`)

| Script | Usage |
|--------|-------|
| `debug-failed.sh` | `[limit] [workflow_id]` |
| `tp-metrics.sh` | `[refresh_interval]` |
| `tp-queue-depth.sh` | `[threshold]` |
| `tp-throughput.sh` | (no args) |
| `tp-report.sh` | `[options] [1h\|6h\|24h\|7d]` |
| `tp-audit.sh` | `[--namespace NAMESPACE] [--limit LIMIT]` |
| `tp-checkpoint.sh` | `[staging\|production]` |

**Infrastructure helpers**: `setup-cli.sh`, `setup-infrastructure.sh`, `start-infrastructure.sh`, `stop-infrastructure.sh`, `check-infrastructure.sh`, `restart-processor.sh`, `manage-workers.sh`

Reporting scripts are read-only. Infra scripts mutate Docker/service runtime state.

## E2E Validation (`scripts/e2e/*`)

| Script | Usage |
|--------|-------|
| `channel-api-e2e.ts` | `CHANNEL_API_E2E_BASE_URL=<url> CHANNEL_API_E2E_CHANNEL_REF=<channel> CHANNEL_API_E2E_RPC_URL=<rpc> CHANNEL_API_E2E_TAGGER_KEY=<key> pnpm --dir apps/channel-api exec node --import tsx ../../scripts/e2e/channel-api-e2e.ts [--extended]` |
| `path-a-fresh-stack-e2e.sh` | `PATH_A_E2E_ALLOW_SKIP=1 scripts/e2e/path-a-fresh-stack-e2e.sh` |

**Channel API E2E contract**: the script runs against real Base Sepolia dependencies in one of two profiles. The default `launch` profile is the scheduled, release-blocking one: it runs sponsored SELF-via-API tagging with `apply`, needs only the tagger key, and reports every other scenario as skipped. The `extended` profile (`--extended`) is manual and non-blocking: it adds sponsored ASSERTED, sponsored DELEGATED, router-funded with verified attestation, and router-funded watcher correlation without attestation, and additionally needs `CHANNEL_API_E2E_AUTHORIZED_SIGNER_KEY` (distinct from the tagger) and `CHANNEL_API_E2E_ROUTER_PAYER_KEY`. Unknown options are rejected. Reports include the profile, scenario names, phase timings, operation IDs, request hashes, tx hashes, policy revisions, attribution modes, sponsor fields, finality status, index status, and typed error codes.

**Path A fresh-stack E2E contract**: the script is opt-in and starts from `stack-manager start all --profile dev-full --fresh`. It records sanitized stdout/stderr, per-step smoke timings, contract address tables, chain ID, fork block, subgraph block, service health URLs, selected `.stack/logs/*` tails, and stop-to-`tags create` / stop-to-`tags list visible` timings under `.stack/evidence/path-a-fresh/<timestamp>/`. It always stops the stack unless `PATH_A_E2E_LEAVE_RUNNING=1` is set, in which case the reason is recorded.

Outputs must be sanitized. The script and workflow may write operation IDs, request hashes, tx hashes, aggregate timings, and typed error codes; they must not write raw request bodies, request signatures, delegation signatures, EIP-3009 authorizations, payer-intent signatures, or private keys.

## Load Validation (`scripts/load/*`)

| Script | Usage |
|--------|-------|
| `channel-api.k6.ts` | `CHANNEL_API_BASE_URLS=<urls> CHANNEL_API_LOAD_FIXTURE=<file> k6 run scripts/load/channel-api.k6.ts` |

**Channel API load contract**: the script validates 200 rpm sustained traffic, 600 rpm burst traffic, `/tag` p95 API latency below 400 ms, hot-key idempotency contention, router `/tx-plan` throughput, verified `/operations/{id}/attest` throughput, and watcher lag or stuck-operation metrics from `/metrics`.

Inputs must come from a local fixture file with real staging request bodies. The script writes sanitized summary artifacts only; it must not print raw request signatures, payment authorizations, delegation signatures, or complete request bodies.

## Git/Repo Automation

| Script | Purpose |
|--------|---------|
| `scripts/validateUpstreamBranch.ts` | Hook mode: `post-checkout\|pre-commit` |
| `scripts/pre-commit.sh` | Pre-commit formatting |
| `scripts/deployment/post-release-sync.ts` | `[--dry-run] [--force]` post-release sync |
| `scripts/build/updateVersion.ts` | Version bumping |
| `scripts/build/formatPackageJson.ts` | Package.json formatting |
| `scripts/graphql/check-consumer-queries.mjs` | `pnpm check:graphql [--schema <file> \| --schema-ref <git ref>] [--list]`: validates every subgraph query in the repo against the schema; exit 1 names each consumer file and line that fails |

Side effects: git branch config, merges/pushes (unless dry-run), staged file formatting.

## External Integrations

Temporal CLI, Docker/Docker Compose, Fly.io (`flyctl`), Git, k6, RPC providers via `curl`/`cast`, Base Sepolia RPC providers.

## Configuration

| Variable | Purpose |
|----------|---------|
| `TEMPORAL_API_KEY` | Temporal authentication |
| `ALCHEMY_API_KEY` | RPC provider |
| `INFURA_API_KEY` | RPC provider |
| `STACK_PROFILE` | Stack profile selection |
| `HOTFIX=1` | Git hotfix override |
| `CHANNEL_API_E2E_BASE_URL` | Channel API staging base URL for Base Sepolia E2E |
| `CHANNEL_API_E2E_CHANNEL_REF` | Channel address or name used by Base Sepolia E2E |
| `CHANNEL_API_E2E_RPC_URL` | Base Sepolia RPC URL for E2E transaction submission |
| `PATH_A_E2E_ALLOW_SKIP` | Let Path A fresh-stack E2E exit 0 with explicit JSON skip when local deps/secrets are missing |
| `PATH_A_E2E_EVIDENCE_DIR` | Override Path A fresh-stack E2E evidence directory |
| `PATH_A_E2E_LEAVE_RUNNING` | Leave Path A stack running after E2E and record the reason |
| `PATH_A_E2E_SLA_SECONDS` | Path A E2E smoke wait budget for subgraph visibility |
| `PATH_A_E2E_POLL_SECONDS` | Path A E2E smoke poll interval |
| `CHANNEL_API_BASE_URLS` | Comma-separated Channel API instance or load-balancer URLs for k6 |
| `CHANNEL_API_LOAD_FIXTURE` | Local JSON fixture file for Channel API k6 runs |

## Changed By

Update this spec when modifying:
- `stack/stack-manager.sh` — new commands or changed behavior
- `temporal/*.sh` — new scripts or changed interfaces
- `e2e/*` — new live-network validation scripts or changed report surfaces
- `load/*.k6.ts` — new load-gate scripts or changed validation targets
