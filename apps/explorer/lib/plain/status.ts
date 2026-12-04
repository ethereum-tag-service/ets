/**
 * `/internal/status` (PLAIN-HTML.md §4): operator health of the services
 * this Tagscan deployment reads. Operational state, never protocol state.
 * Robots is not its protection; the route sends `noindex, nofollow`.
 *
 * Reads are the ones `/api/internal/*` use: `_meta` through
 * `lib/plain/meta.ts`, the chain head and wallet balances through
 * `lib/status.ts`.
 */

import type { WalletBalance } from "@/lib/status";
import { endpointText, escapeHtml, fullId, timeElement } from "./html";
import { CACHE_CONTROL, indexLagSeconds } from "./http";
import { contractLink } from "./links";
import type { IndexedMeta, MetaResult } from "./meta";
import { NETWORK } from "./network";
import { type AnalyticsGate, analyticsEnv, analyticsGate, renderPage } from "./shell";

/**
 * Healthy index lag, in seconds. `/api/internal/subgraph` calls the
 * subgraph healthy under 100 blocks behind the RPC head; Base Sepolia makes
 * about 5 blocks a second (ADR-003, measured 2026-11-28), so that line is
 * about 20 s. This page states it in time, from `_meta.block.timestamp`.
 */
export const HEALTHY_LAG_SECONDS = 20;

/** Seconds between meta refreshes (enhancement register, PLAIN-HTML.md §1). */
export const STATUS_REFRESH_SECONDS = 30;

export const STATUS_REFRESH_META = `<meta http-equiv="refresh" content="${STATUS_REFRESH_SECONDS}">\n`;

/** §4 matrix: `noindex, nofollow` before and after cutover; live state, so never stored. */
export const STATUS_HEADERS = { "Cache-Control": CACHE_CONTROL.noStore, "X-Robots-Tag": "noindex, nofollow" } as const;

export interface SubgraphHealth {
  lagSeconds: number;
  healthy: boolean;
}

/** Healthy when the index lag is under `HEALTHY_LAG_SECONDS` and the subgraph reports no indexing errors. */
export function subgraphHealth(meta: IndexedMeta, nowMs: number): SubgraphHealth {
  const lagSeconds = indexLagSeconds(meta, nowMs);
  return { lagSeconds, healthy: lagSeconds < HEALTHY_LAG_SECONDS && !meta.hasIndexingErrors };
}

export interface StatusReads {
  meta: MetaResult;
  /** RPC chain head block, or null when the RPC read failed. */
  chainHead: number | null;
  /** Wallet balances, or null when the read failed as a whole. */
  wallets: readonly WalletBalance[] | null;
  nowMs: number;
}

const EXTERNAL_DASHBOARDS = [
  ["Neynar API credits", "https://dev.neynar.com"],
  ["Graph Studio", "https://thegraph.com/studio/subgraph/ets-base-sepolia-staging"],
] as const;

function subgraphSection({ meta: result, chainHead, nowMs }: StatusReads): string {
  const endpoint = `<dt>Endpoint</dt><dd><code translate="no">${endpointText(NETWORK.subgraphUrl)}</code></dd>
<dt>API key</dt><dd>${NETWORK.subgraphNeedsKey ? "set" : "unset"}</dd>`;
  const head = `<dt>Chain head (RPC)</dt><dd>${chainHead === null ? "unavailable" : `block ${chainHead}`}</dd>`;
  const rule = `<dt>Healthy when</dt><dd>Index lag under ${HEALTHY_LAG_SECONDS} s and no indexing errors</dd>`;
  if (result.kind !== "ok") {
    const reason = result.kind === "rate_limited" ? "rate limited" : "unavailable";
    return `<dl>
<dt>Health</dt><dd>Unknown</dd>
<dt>Subgraph read</dt><dd>${reason}</dd>
${rule}
${head}
${endpoint}
</dl>`;
  }
  const { meta } = result;
  const health = subgraphHealth(meta, nowMs);
  const behind = chainHead === null ? "unknown" : String(chainHead - meta.block.number);
  return `<dl>
<dt>Health</dt><dd>${health.healthy ? "Healthy" : "Unhealthy"}</dd>
<dt>Index lag</dt><dd>${health.lagSeconds} s</dd>
${rule}
<dt>Indexed to</dt><dd>block ${meta.block.number} at ${timeElement(meta.block.timestamp)}</dd>
${head}
<dt>Blocks behind</dt><dd>${behind}</dd>
<dt>Indexing errors</dt><dd>${meta.hasIndexingErrors ? "reported" : "none"}</dd>
<dt>Deployment</dt><dd>${fullId(meta.deployment)}</dd>
${endpoint}
</dl>`;
}

function walletSection(wallets: readonly WalletBalance[] | null): string {
  if (wallets === null) return "<p>Wallet balances could not be read.</p>";
  const items = wallets.map((w) => {
    const balance = w.balanceEth === "ERROR" ? "Balance could not be read." : `${escapeHtml(w.balanceEth)} ETH`;
    const low = w.isLow && w.balanceEth !== "ERROR" ? "\n<dd>Low</dd>" : "";
    return `<dt>${escapeHtml(w.label)}</dt>
<dd>${escapeHtml(w.role)}</dd>
<dd>${contractLink(w.address)}</dd>
<dd>${balance}</dd>
<dd>Low under ${w.thresholdEth} ETH</dd>${low}`;
  });
  return `<dl>\n${items.join("\n")}\n</dl>`;
}

const ID_STATE: Record<AnalyticsGate["measurementId"], string> = {
  unset: "unset",
  invalid: "set, invalid",
  valid: "set, valid",
};

/** GA4 gate inputs and decision (`ets-o1lk.18`), never the measurement id itself. */
export function analyticsSection(gate: AnalyticsGate = analyticsGate(analyticsEnv())): string {
  const env = gate.vercelEnv === undefined ? "unset" : `<code translate="no">${escapeHtml(gate.vercelEnv)}</code>`;
  return `<dl>
<dt>Snippet on pages</dt><dd>${gate.renders ? "Rendered" : "Not rendered"}</dd>
<dt>Renders when</dt><dd>Measurement id valid, environment <code translate="no">production</code> and preview prefix empty</dd>
<dt>Measurement id</dt><dd>${ID_STATE[gate.measurementId]}</dd>
<dt>Environment</dt><dd>${env}</dd>
<dt>Preview prefix</dt><dd>${gate.previewPrefix === "" ? "empty" : `<code translate="no">${escapeHtml(gate.previewPrefix)}</code>`}</dd>
</dl>`;
}

export function renderStatus(reads: StatusReads): string {
  const meta = reads.meta.kind === "ok" ? reads.meta.meta : null;
  const dashboards = EXTERNAL_DASHBOARDS.map(
    ([label, href]) => `<li><a href="${escapeHtml(href)}" rel="external">${escapeHtml(label)}</a></li>`,
  ).join("\n");
  return renderPage({
    title: "Status - Tagscan",
    head: STATUS_REFRESH_META,
    analytics: false,
    meta,
    main: `<h1>Status</h1>
<p>Operational health of the services this Tagscan deployment reads. Not protocol state.</p>
<p>Checked at ${timeElement(Math.floor(reads.nowMs / 1000))}. Refreshes every ${STATUS_REFRESH_SECONDS} s.</p>
<h2>Subgraph</h2>
${subgraphSection(reads)}
<h2>System wallets</h2>
${walletSection(reads.wallets)}
<h2>Analytics</h2>
${analyticsSection()}
<h2>External dashboards</h2>
<ul>
${dashboards}
</ul>`,
  });
}
