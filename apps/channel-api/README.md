<!-- last-reviewed: 2026-10-05 -->
# ETS Channel API

Channel-scoped HTTP service for quote, planning, and tagging on ETS.

This directory contains the Fastify Channel API app, its owned `channel_api` Postgres schema, and the sponsored integration harness for the v1 write path.

## Canonical References

- Public interface: [SPEC.md](./SPEC.md)
- Config module: [src/config/index.ts](./src/config/index.ts)
- Legacy caller audit: [EXTERNAL-CONSUMER-AUDIT.md](./EXTERNAL-CONSUMER-AUDIT.md)

## Integration Harness

The harness entrypoints are:

- `pnpm --filter @ethereum-tag-service/channel-api test:integration` for all Channel API integration guards.
- `pnpm --filter @ethereum-tag-service/channel-api test:integration:sponsored` for sponsored-only guards.
- `pnpm --filter @ethereum-tag-service/channel-api test:integration:router` for router-only guards.

By default these commands run the always-on matrix validation tests and skip the live harness tests. A green default run confirms that the sponsored and router scenario matrices are declared consistently; it does not prove end-to-end sponsored tagging, router settlement, finality, or multi-instance idempotency behavior.

The intended sponsored and router scenario coverage lives in `integration/scenario-matrix.ts` and `integration/router-scenario-matrix.ts`. Test bodies must execute those entries before CI can treat the suite as behavior-complete integration coverage.

## Base Sepolia E2E

The live rollout gate is `scripts/e2e/channel-api-e2e.ts`, with the nightly/manual workflow in
`.github/workflows/channel-api-e2e.yml`.

It has two explicit profiles:

| Profile | Scenarios | Role |
| --- | --- | --- |
| `launch` (default) | sponsored SELF-via-API tagging with `apply` | Scheduled and release-blocking |
| `extended` (`--extended`) | launch plus sponsored ASSERTED, sponsored DELEGATED, and both router-funded scenarios | Manual, non-blocking protocol regression coverage |

Both profiles poll finality through `GET /operations/{id}` and emit sanitized JSON/Markdown reports. Protocol support does not imply launch exposure or launch-gate coverage.

Required environment is listed with:

```bash
pnpm --dir apps/channel-api exec node --import tsx ../../scripts/e2e/channel-api-e2e.ts --check-config
```

The nightly run uses `launch` and needs one private key: `CHANNEL_API_E2E_TAGGER_KEY`. Select the `extended`
profile manually, or pass `--extended`, to exercise the optional matrix; it additionally requires a distinct
authorized-signer key and a router-payer key. Unknown options are rejected.

To run the sponsored live harness:

```bash
CHANNEL_API_SPONSORED_INTEGRATION=1 \
CHANNEL_API_RPC_URL=http://127.0.0.1:8545 \
pnpm --filter @ethereum-tag-service/channel-api test:integration:sponsored
```

To run the router live harness:

```bash
CHANNEL_API_ROUTER_INTEGRATION=1 \
CHANNEL_API_RPC_URL=http://127.0.0.1:8545 \
pnpm --filter @ethereum-tag-service/channel-api test:integration:router
```

Expected runtime:

- `CHANNEL_API_RPC_URL` points at an Anvil Base Sepolia fork (`chainId=84532`). Use `CHANNEL_API_MANAGE_ANVIL=1` only when `.env` has the fork keys needed by `pnpm --filter @ethereum-tag-service/contracts anvil:fork:baseSepolia`.
- Postgres and Redis are real services. If `CHANNEL_API_TEST_POSTGRES_URL` or `CHANNEL_API_TEST_REDIS_URL` are absent, the harness starts disposable Docker containers and applies the Channel API migrations.
- Contract deploy is unconditional: every live harness run executes `pnpm --filter @ethereum-tag-service/contracts deploy:fork:baseSepolia` before the app instances boot. The RPC URL is hard-rejected if it is not loopback (see `assertLocalRpcUrl` in `integration/runtime.ts`) so deploy can only target a local Anvil fork.
- The current opt-in live harness boots Channel API instances against the same Postgres, Redis, and fork RPC, then performs smoke-level readiness checks. Until the scenario test bodies execute the matrix entries, the harness should be read as runtime wiring coverage, not proof that every matrix scenario has run. Implementing real per-scenario runners (a `SponsoredScenarioHarness` that drives actual HTTP/contract operations and produces evidence) is deferred to a follow-up bead.

## Configuration Contract

The Channel API runtime configuration is grouped into six concerns:

1. Service binding: `CHANNEL_API_HOST`, `CHANNEL_API_PORT`
2. Rollout flags: `CHANNEL_API_ENABLED`, `CHANNEL_API_ROUTER_ENABLED`, `CHANNEL_API_SPONSORED_ENABLED`, `CHANNEL_API_WRITE_FROZEN`, `CHANNEL_API_WAIT_FOR_INDEX_DEFAULT`
3. Shared durable stores: `CHANNEL_API_POSTGRES_URL`, `CHANNEL_API_POSTGRES_SCHEMA`, `CHANNEL_API_REDIS_URL`
4. Finality and router planning: `CHANNEL_API_FINALITY_DEPTH_BASE_SEPOLIA`, `CHANNEL_API_FINALITY_DEPTH_BASE_MAINNET`, `CHANNEL_API_USDC_SLIPPAGE_BPS_BASE_SEPOLIA`, `CHANNEL_API_USDC_SLIPPAGE_BPS_BASE_MAINNET`
5. Ops thresholds: `CHANNEL_API_SUBMITTER_WARN_BALANCE_P95_MULTIPLIER`, `CHANNEL_API_SUBMITTER_PAGE_BALANCE_P95_MULTIPLIER`, `CHANNEL_API_SUBMITTER_TOP_UP_TARGET_P95_MULTIPLIER`, `CHANNEL_API_READYZ_MAX_DB_PING_MS`, `CHANNEL_API_READYZ_MAX_REDIS_PING_MS`, `CHANNEL_API_READYZ_MAX_RPC_LATENCY_MS`, `CHANNEL_API_CAPABILITIES_LOG_CHUNK_BLOCKS`, `CHANNEL_API_CAPABILITIES_LOG_FROM_BLOCK`
6. Observability: `CHANNEL_API_OTEL_SERVICE_NAME`, `CHANNEL_API_OTEL_EXPORTER_OTLP_ENDPOINT`, `CHANNEL_API_OTEL_EXPORTER_OTLP_HEADERS`

## Identity Model

The service uses two distinct operational identities. They are not interchangeable.

| Identity | Purpose | Local dev | Staging / production |
| --- | --- | --- | --- |
| Submitter signer | Broadcasts sponsored requests and pays submitter gas | `ETS_CHANNEL_API_KEY` | `CHANNEL_API_SUBMITTER_SIGNER_KIND`, `CHANNEL_API_SUBMITTER_SIGNER_REF`, `CHANNEL_API_SUBMITTER_SIGNER_REGION` |
| Treasury / top-up signer | Funds submitter balances and other automated top-ups | `ETS_CHANNEL_API_TREASURY_KEY` | `CHANNEL_API_TREASURY_SIGNER_KIND`, `CHANNEL_API_TREASURY_SIGNER_REF`, `CHANNEL_API_TREASURY_SIGNER_REGION` |

Required invariants:

- The submitter signer must have zero ETS AccessControls roles.
- The treasury/top-up signer must be distinct from the submitter, deployer, platform, and processor identities.
- Staging and production must use KMS/HSM or secret-manager references instead of raw mounted private keys.

## Store Expectations

- Postgres is shared with the broader ETS stack. Channel API owns schema `channel_api` inside that shared service.
- Redis is mandatory in staging and production for rate limits and multi-instance coordination.
- Local development may temporarily use in-memory rate limiting before Redis-backed workers land, but the env name remains `CHANNEL_API_REDIS_URL`.

## Finality and Risk Defaults

- Base Sepolia finality depth default: `6`
- Base mainnet finality depth default: `12`
- Router slippage defaults:
  - Base Sepolia: `500` bps
  - Base mainnet: `100` bps

Top-up policy follows the implementation plan's rolling p95 gas-cost model:

- Warn when submitter balance falls below `10x` recent rolling p95 tx gas cost
- Page when it falls below `3x`
- Top up back to `100x`

## Readiness Contract

`/readyz` must fail closed when any of the following checks exceed their configured thresholds:

- Postgres ping latency
- Redis ping latency
- RPC latency
- Missing schema version required by the app
- Missing or unavailable signer backend

Those thresholds are reserved now so later beads can implement readiness without changing env names.

## Usage Rule

Later Channel API code should import `loadChannelApiConfig()` from `src/config/index.ts` and pass the resulting typed object through the service. New feature work should not read these env vars directly from route handlers, workers, or signer adapters.
