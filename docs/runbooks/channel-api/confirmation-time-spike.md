<!-- last-reviewed: 2026-05-01 -->
# Confirmation Time Spike

## Signal
Alert: `ChannelApiConfirmationTimeHigh`
Trigger: `histogram_quantile(0.95, sum(rate(channel_api_request_duration_seconds_bucket{route="tag",stage="submit"}[15m])) by (le)) > 120`

## What It Means
The API’s current confirmation proxy is elevated. This alert uses `/tag` submit-stage latency because first-class confirm / finalize histograms do not exist yet.

## Immediate Checks
1. Open `Channel API Onchain` and `Channel API Finality`.
2. Confirm whether submit-stage latency, watcher lag, or RPC errors moved first.
3. Check if quote expiries or stale-plan rejects are also increasing.
4. Inspect recent gas conditions and broadcaster performance if the API itself is healthy.

## Mitigation
- Reduce ingress or widen client retry windows if the system is merely slow rather than broken.
- If the latency comes from provider issues, fail over RPC or broadcaster infrastructure.
- Avoid masking the issue by relaxing timeouts without understanding the dependency failure.

## Follow-Up
- Note that this was a proxy-based page and capture whether direct confirm / finalize histograms would have changed the response.
- Keep the histogram gap on the observability backlog until this runbook no longer needs that caveat.
