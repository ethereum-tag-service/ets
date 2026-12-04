/**
 * The page shell every plain-HTML page uses: header with the one-line
 * descriptor, primary navigation (PLAIN-HTML.md P7) and search (P6), the
 * page's `<main>`, and the network-identity footer (§3).
 */

import { createHash } from "node:crypto";
import { type DocumentParts, endpointText, escapeHtml, htmlDocument, timeElement } from "./html";
import { FEEDBACK_URL, RESTACK_STYLESHEET_PATH, scanUrl } from "./http";
import { contractLink } from "./links";
import type { IndexedMeta } from "./meta";
import { DATA_ENDPOINT_TERMS, NETWORK, type NetworkIdentity, TESTNET_NOTICE_HTML } from "./network";
import { PREVIEW_PREFIX } from "./preview";
import { RESTACK_CSS } from "./restack";

/** Content hash of the shared stylesheet: its ETag and the `v` of its URL (ADR-003, cache-busting). */
export const RESTACK_VERSION = createHash("sha256").update(RESTACK_CSS).digest("hex").slice(0, 16);

/** The stylesheet URL pages link: a deployment that changes the CSS changes the URL. */
export const RESTACK_STYLESHEET_HREF = `${RESTACK_STYLESHEET_PATH}?v=${RESTACK_VERSION}`;

export const NAV_ITEMS = [
  ["home", "Home", "/"],
  ["activity", "Activity", "/activity"],
  ["channels", "Channels", "/channels"],
  ["users", "Users", "/users"],
  ["targets", "Targets", "/targets"],
  ["tags", "Tags", "/tags"],
  ["concepts", "Concepts", "/docs/concepts"],
] as const;

export type NavItem = (typeof NAV_ITEMS)[number][0];

/**
 * P7 current item: `page` on the list page itself; `true` on its detail and
 * GraphQL pages (`/records/<id>` and `/activity/graphql` mark Activity).
 */
export interface NavCurrent {
  item: NavItem;
  aria: "page" | "true";
}

/** P7 primary navigation. The current item keeps its `href`. */
export function primaryNav(current?: NavCurrent): string {
  const links = NAV_ITEMS.map(([item, label, path]) => {
    const aria = current?.item === item ? ` aria-current="${current.aria}"` : "";
    return `<a href="${escapeHtml(scanUrl(path))}"${aria}>${label}</a>`;
  });
  return `<nav aria-label="Primary">\n${links.join(" |\n")}\n</nav>`;
}

/** P6 search: a plain GET form inside the `<search>` landmark. */
export function searchForm(): string {
  return `<search>
<form action="${escapeHtml(scanUrl("/search"))}" method="get">
<label for="q">Search</label>
<input id="q" name="q" type="search" required>
<button type="submit">Search</button>
</form>
</search>`;
}

/** The header: descriptor line, the testnet notice on a test network (§3), navigation and search. */
export function pageHeader(current?: NavCurrent, network: NetworkIdentity = NETWORK): string {
  const notice = network.testnet ? `\n${TESTNET_NOTICE_HTML}` : "";
  return `<header>
<p><a href="${escapeHtml(scanUrl("/"))}"><b>Tagscan</b></a>: the explorer for Ethereum Tag Service, ${escapeHtml(network.name)}</p>${notice}
${primaryNav(current)}
${searchForm()}
</header>`;
}

export const INDEXING_ERRORS_LINE = "<p>Subgraph reports indexing errors.</p>";

/**
 * §3 footer. Every value is shown in full, so none carries `<data>`. It names
 * the public data endpoint, when the network has one, and not the layer
 * below it (SPEC.md, "Data endpoint and the layer below"). When the subgraph
 * was not read for this response, Indexed to states `unknown`.
 */
export function pageFooter(meta: IndexedMeta | null, network: NetworkIdentity = NETWORK): string {
  const contracts = network.contracts
    .map(([name, address]) => `<dd><code translate="no">${escapeHtml(name)}</code> ${contractLink(address)}</dd>`)
    .join("\n");
  const indexed = meta ? `block ${meta.block.number} at ${timeElement(meta.block.timestamp)}` : "unknown";
  const indexingErrors = meta?.hasIndexingErrors ? `\n${INDEXING_ERRORS_LINE}` : "";
  const graphql = network.dataEndpoint
    ? `\n<dt>GraphQL</dt><dd><code translate="no">${endpointText(network.dataEndpoint)}</code></dd>\n<dd>${DATA_ENDPOINT_TERMS[0]}</dd>`
    : "";
  return `<footer>
<h2>Network</h2>
<dl>
<dt>Network</dt><dd>${escapeHtml(network.name)}</dd>
<dt>Chain id</dt><dd>${network.chainId}</dd>
<dt>Contracts</dt>
${contracts}${graphql}
<dt>Indexed to</dt><dd>${indexed}</dd>
</dl>${indexingErrors}
<p><a href="${escapeHtml(scanUrl("/about"))}">About Tagscan</a> · <a href="https://ets.xyz">ets.xyz</a> · <a href="${FEEDBACK_URL}">Feedback</a></p>
</footer>`;
}

export interface PageParts extends Omit<DocumentParts, "body" | "stylesheet"> {
  current?: NavCurrent;
  /** The page's `<main>` content, without the `<main>` element. */
  main: string;
  /** Indexed state the page was rendered from; null when the subgraph was not read. */
  meta: IndexedMeta | null;
  /** `false` leaves the analytics snippet out: `/internal/status`, whose meta refresh would count a page view every reload. */
  analytics?: boolean;
}

/** The one `<script>` start tag a route may pass in (PLAIN-HTML.md §1.7, M12). */
export const JSON_LD_SCRIPT_TAG = '<script type="application/ld+json">';

/** Every `<script>` start tag in `markup`, including one cut off before its `>`. */
export function scriptStartTags(markup: string): string[] {
  return [...markup.matchAll(/<script\b[^>]*>?/gi)].map(([tag]) => tag);
}

/**
 * Throws when route-supplied markup holds a `<script>` other than JSON-LD:
 * no route may ship one (PLAIN-HTML.md §1.7, ADR-003 "Enhancements"). Text
 * from the subgraph is escaped (P1) and JSON-LD escapes `<`, so only
 * authored markup can reach this check.
 */
export function assertNoRouteScript(markup: string): string {
  for (const tag of scriptStartTags(markup)) {
    if (tag !== JSON_LD_SCRIPT_TAG) throw new Error(`Plain route markup carries a script: ${tag}`);
  }
  return markup;
}

/** A GA4 measurement id. Any other value emits no analytics. */
const GA_MEASUREMENT_ID = /^G-[A-Z0-9]+$/;

/** What decides whether a page carries the analytics snippet. */
export interface AnalyticsEnv {
  /** `NEXT_PUBLIC_GA_MEASUREMENT_ID`, trimmed: the id the retired Pages Router scanner used, so data continues. */
  measurementId: string | undefined;
  /**
   * `NEXT_PUBLIC_VERCEL_ENV`, which Next inlines at build, else `VERCEL_ENV`
   * read at runtime (`ets-o1lk.18`): `production`, `preview` or
   * `development` on Vercel; unset elsewhere.
   */
  vercelEnv: string | undefined;
  /** `PREVIEW_PREFIX`: `""` since the `ets-o1lk.15` cutover (it was `/plain` before). */
  previewPrefix: string;
}

/** The gate's inputs as this deployment reads them. */
export function analyticsEnv(): AnalyticsEnv {
  return {
    // Trimmed before validation and use: the stored production value carried a trailing newline (ets-o1lk.18).
    measurementId: process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID?.trim(),
    vercelEnv: process.env.NEXT_PUBLIC_VERCEL_ENV ?? process.env.VERCEL_ENV,
    previewPrefix: PREVIEW_PREFIX,
  };
}

/** The gate's decision with no secret value: the id only as unset, invalid or valid. */
export interface AnalyticsGate {
  measurementId: "unset" | "invalid" | "valid";
  vercelEnv: string | undefined;
  previewPrefix: string;
  renders: boolean;
}

export function analyticsGate({ measurementId: id, vercelEnv, previewPrefix }: AnalyticsEnv): AnalyticsGate {
  const idState = !id ? "unset" : GA_MEASUREMENT_ID.test(id) ? "valid" : "invalid";
  return {
    measurementId: idState,
    vercelEnv,
    previewPrefix,
    renders: idState === "valid" && vercelEnv === "production" && previewPrefix === "",
  };
}

/**
 * GA4 (enhancement register, PLAIN-HTML.md §1; ADR-003 "Enhancements";
 * `ets-o1lk.17`): Google's gtag.js loader and its config, as
 * `@next/third-parties` emitted them for the retired Pages Router scanner.
 * The automatic `page_view` on each full page load is the only event.
 * `surface` and `env` are the custom dimensions that scanner sent.
 *
 * Emitted only on a production deployment with a valid measurement id and
 * no preview prefix, so preview deployments and local builds send nothing
 * into production data. `""` otherwise.
 */
export function analyticsHead(env: AnalyticsEnv = analyticsEnv()): string {
  const { measurementId: id, vercelEnv } = env;
  if (!id || !analyticsGate(env).renders) return "";
  const params = JSON.stringify({ surface: "scanner", env: vercelEnv });
  return `<script async src="https://www.googletagmanager.com/gtag/js?id=${escapeHtml(id)}"></script>
<script>
window.dataLayer = window.dataLayer || [];
function gtag(){dataLayer.push(arguments);}
gtag('js', new Date());
gtag('config', '${id}', ${params});
</script>
`;
}

/**
 * A complete plain-HTML page. Every page links the shared stylesheet
 * (PLAIN-HTML.md §13 decision 2, ADR-003). Its URL changes only with a
 * deployment, which the page ETag already names (`buildId`).
 *
 * Every part a route passes in (`main`, `head`, `alternates`) goes through
 * `assertNoRouteScript`; markup the shell emits itself (header, footer and
 * the analytics snippet) does not. A script the register admits is added
 * here, in the shell, never by a route.
 */
export function renderPage({
  current,
  main,
  meta,
  head = "",
  alternates = [],
  analytics = true,
  ...document
}: PageParts): string {
  for (const part of [main, head, ...alternates]) assertNoRouteScript(part);
  return htmlDocument({
    ...document,
    alternates,
    head: analytics ? `${head}${analyticsHead()}` : head,
    stylesheet: RESTACK_STYLESHEET_HREF,
    body: `${pageHeader(current)}\n<main>\n${main}\n</main>\n${pageFooter(meta)}`,
  });
}
