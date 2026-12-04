# Channel API Runbooks

Canonical Channel API incident runbooks live under [`docs/runbooks/channel-api/`](../../../docs/runbooks/channel-api/).

Coverage notes:
- `preemption-spike.md` documents the current `externally_completed` proxy alert.
- `router-paused.md` documents the traffic-visible proxy used until a router state gauge exists.
- Unexpected `SignerRemoved` detection is still a telemetry gap and is tracked in `apps/ets-observatory/config/not-yet-observable.json`.
