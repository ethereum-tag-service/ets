<!-- last-reviewed: 2026-05-01 -->
# Channel API Runbooks

These runbooks support the Channel API dashboards and alert rules added for `ets-1csp.32`.

Available procedures:
- [submission-unknown-spike](./submission-unknown-spike.md)
- [watcher-lag](./watcher-lag.md)
- [stuck-operations](./stuck-operations.md)
- [low-channel-balance](./low-channel-balance.md)
- [low-submitter-balance](./low-submitter-balance.md)
- [router-paused](./router-paused.md)
- [infra-outage](./infra-outage.md)
- [provenance-floor-violation](./provenance-floor-violation.md)
- [delegation-epoch-spike](./delegation-epoch-spike.md)
- [stale-plan-spike](./stale-plan-spike.md)
- [attestation-mismatch](./attestation-mismatch.md)
- [reorg-detected](./reorg-detected.md)
- [confirmation-time-spike](./confirmation-time-spike.md)
- [preemption-spike](./preemption-spike.md)
- [load-testing](./load-testing.md)

Known observability gaps:
- `externally_completed` is still inferred from request status labels rather than a dedicated counter.
- Router paused state is only visible when traffic hits a paused router.
- There is no first-class alert for unexpected `SignerRemoved` events yet.
