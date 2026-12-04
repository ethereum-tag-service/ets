import { channelApiMetricsRegistry } from "../../observability/metrics.js";
import { Counter, Gauge } from "../../observability/prometheus.js";

export const allBalancePollerTiers = ["top10", "active", "other"] as const;

export type BalancePollerTier = (typeof allBalancePollerTiers)[number];
export type BalancePollerSkipReason = "missing_access_controls" | "submitter_signer_unavailable";

const balancePollerSkippedTotal = new Counter(
  channelApiMetricsRegistry,
  "channel_api_balance_poller_skipped_total",
  "Total Channel API balance poller skips by reason",
  ["reason"] as const,
);

const balancePollerTierStale = new Gauge(
  channelApiMetricsRegistry,
  "channel_api_balance_poller_tier_stale",
  "Whether the latest Channel API balance poll left a tier gauge stale (1) or fresh (0)",
  ["channel_tier"] as const,
);

const balancePollerProgrammerErrorsTotal = new Counter(
  channelApiMetricsRegistry,
  "channel_api_balance_poller_programmer_errors_total",
  "Total unexpected Channel API balance poller programmer errors",
  [] as const,
);

export function recordChannelApiBalancePollerSkipped(reason: BalancePollerSkipReason): void {
  balancePollerSkippedTotal.inc({ reason });
}

export function recordChannelApiBalancePollerProgrammerError(): void {
  balancePollerProgrammerErrorsTotal.inc({});
}

export function setChannelApiBalancePollerTierStale(tier: BalancePollerTier, stale: boolean): void {
  balancePollerTierStale.set({ channel_tier: tier }, stale ? 1 : 0);
}
