<!-- last-reviewed: 2026-05-01 -->
# Channel API

Service context for `apps/channel-api`, the HTTP surface that exposes channel-scoped capabilities, quotes, and operation endpoints for Channel API v1.

## Key Files

- `src/app.ts`: service wiring and lifecycle
- `src/index.ts`: startup order, config validation, and schema-version pre-flight
- `src/routes/channels.ts`: `/channels/:channelRef/capabilities`
- `src/routes/operations.ts`: write-path operation routes
- `src/services/capabilities.ts`: live onchain capability reads, cache, and policy watcher
- `src/services/quote.ts`: quote assembly from capabilities + chain data
- `src/middleware/idempotency.ts`: `X-Idempotency-Key` contract
- `src/observability/otel.ts`: OpenTelemetry singleton bootstrap
- `drizzle/`: Channel API-owned schema and migrations

## Commands

```bash
pnpm --filter @ethereum-tag-service/channel-api test
pnpm --filter @ethereum-tag-service/channel-api typecheck
```

## Workflow Gotchas

- Drizzle migration ownership lives under `apps/channel-api/drizzle/`. Do not put Channel API schema work under any other app or shared migration folder.
- Startup validates config before any DB pre-flight. `src/index.ts` only runs `assertMinimumSchemaVersion()` when `CHANNEL_API_ENABLED=true`, so disabled mode must stay runnable without a Postgres URL.
- Signers fail closed in production-like environments. `src/signers/local.ts` rejects raw private keys in staging/production, and `src/signers/remote.ts` rejects missing `remoteRef` / `remoteRegion` or an absent remote backend.
- The submitter signer and treasury signer are separate operational identities. Do not collapse them into one key or one KMS ref.
- `X-Idempotency-Key` is mandatory for Channel API write routes. Replays for the same `channelId + body hash` return the existing operation; a reused key with a different body is a conflict, not a retry.
- `initializeOpenTelemetry()` is process-global. `src/observability/otel.ts` uses a singleton guard, so tests that need different OTLP configs should isolate processes instead of trying to reinitialize tracing in-place.
- Persistence stays hash-only for sensitive auth material. Never store raw request signatures, delegation signatures, EIP-3009 authorizations, payer-intent signatures, or whole request bodies in the operation ledger.
- `DefaultChannelApiCapabilitiesService` reads live policy state from the current channel policy plugin and counts authorized signers / router submitters from that plugin's `ChannelPolicyInstalled` event forward.
- `CHANNEL_API_CAPABILITIES_LOG_CHUNK_BLOCKS` defaults to `5000` and caps the largest `eth_getLogs` window the service will issue for capabilities scans. If a provider still rejects that window, the service retries with smaller chunks and emits a warning so operators can detect provider downgrades.
- Non-archive RPC is acceptable for steady-state capability reads as long as the provider can still serve historical logs back to the channel's `ChannelPolicyInstalled` block. Cold starts on old channels, cache loss, or providers that prune older logs can still require archive-class RPC access even though the service never queries more than the configured chunk window.
- `PolicyRevisionBumped` is watched with `watchContractEvent`; watcher failures drop the subscription so the next reader recreates it instead of silently serving stale capability data.
