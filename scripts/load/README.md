# Load Scripts

Operational load harnesses for staging validation.

## Channel API

`channel-api.k6.ts` drives the Channel API v1 staging load gate:

- 200 rpm sustained for 5 minutes by default
- 600 rpm burst for 60 seconds by default
- sponsored `/channels/{channelRef}/tag` and router `/channels/{channelRef}/tx-plan` traffic
- hot-key idempotency contention
- verified `/operations/{operationId}/attest` throughput
- metrics sampling for watcher lag and stuck operation gauges

Run it with k6 from the repository root:

```bash
CHANNEL_API_BASE_URLS="https://channel-api-a.staging.example,https://channel-api-b.staging.example" \
CHANNEL_API_LOAD_FIXTURE="$HOME/.ets/channel-api-load-fixture.json" \
k6 run scripts/load/channel-api.k6.ts
```

See [docs/runbooks/channel-api/load-testing.md](../../docs/runbooks/channel-api/load-testing.md) for fixture format,
required staging topology, and rollout gating.
