/**
 * HTTP mechanics for plain-HTML routes (ADR-003): preview prefix, status
 * codes, freshness validators tied to `_meta.block`, conditional GET, and
 * the subgraph_behind threshold.
 */

import type { IndexedMeta } from "./meta";
import { NETWORK_HEADER_NAMES } from "./network";
import { PREVIEW_PREFIX } from "./preview";

/** Canonical origin (PLAIN-HTML.md §4). Canonical, JSON-LD, Atom and sitemap URLs are absolute on it. */
export const SITE_ORIGIN = "https://sepolia.scan.ets.xyz";

/**
 * The ETS source repository. It is public, so pages link each source they
 * name: the repository itself, and a file or folder through `sourceUrl`
 * (`ets-tnk3`).
 */
export const SOURCE_REPO = "https://github.com/ethereum-tag-service/ets";

/** GitHub URL of a repo path on `main`: `blob` for a file, `tree` for a folder. */
export function sourceUrl(path: string, kind: "blob" | "tree" = "blob"): string {
  return `${SOURCE_REPO}/${kind}/main/${path}`;
}

/**
 * Where readers send feedback: the repository's GitHub issues, linked from
 * the §3 footer and the `/about` sources (`ets-zpdc.13`). The repository is
 * public, so the link resolves for everyone.
 */
export const FEEDBACK_URL = `${SOURCE_REPO}/issues`;

/**
 * Absolute Tagscan URL for a path such as `/activity` or `/records/1`. It
 * carries `PREVIEW_PREFIX` (`""` since the `ets-o1lk.15` cutover); under a
 * prefix the root is the bare prefix (no trailing slash, §4).
 */
export function scanUrl(path: string): string {
  if (path === "/") return `${SITE_ORIGIN}${PREVIEW_PREFIX || "/"}`;
  return `${SITE_ORIGIN}${PREVIEW_PREFIX}${path}`;
}

/** Root-relative URL of the one shared stylesheet (ADR-003): the base look and the phone restack. */
export const RESTACK_STYLESHEET_PATH = `${PREVIEW_PREFIX}/restack.css`;

/** Pages under a preview prefix duplicate live routes, so none is indexed. Empty since the cutover. */
const PREVIEW_HEADERS: Record<string, string> = PREVIEW_PREFIX ? { "X-Robots-Tag": "noindex, nofollow" } : {};

/** Lag between wall clock and `_meta.block.timestamp` past which routes answer 503 `subgraph_behind`. */
export const SUBGRAPH_BEHIND_SECONDS = 600;

export const RETRY_AFTER_SECONDS = 30;

/**
 * Cache-Control values (ADR-003 "Cache mechanics", settled in `ets-o1lk.14`).
 * No value carries `stale-if-error`: errors are `no-store`, so an error never
 * replaces a cached 200, and nothing serves indexed data past the
 * `stale-while-revalidate` window.
 */
export const CACHE_CONTROL = {
  /** Lists, Home, search and the pages not read from the subgraph. */
  ok: "public, max-age=0, s-maxage=15, stale-while-revalidate=60",
  /** A record page, its `.json` and its GraphQL page (`ets-zpdc.1`): a crawl reads each about once an hour. */
  record: "public, max-age=0, s-maxage=3600, stale-while-revalidate=86400",
  /** Target, tag, channel and user pages, and a target's `.json` and GraphQL page (`ets-zpdc.1`). */
  entity: "public, max-age=0, s-maxage=300, stale-while-revalidate=3600",
  notFound: "public, max-age=0, s-maxage=60",
  noStore: "no-store",
  /** The shared stylesheet at its content-hash URL (`?v=<hash>`): that URL's body never changes. */
  stylesheet: "public, max-age=31536000, immutable",
  /** The shared stylesheet without the current hash: the body can change with a deployment. */
  stylesheetUnversioned: "public, max-age=0, s-maxage=60",
  /** Sitemap files: each read walks the subgraph, so the edge holds them for an hour. */
  sitemap: "public, max-age=0, s-maxage=3600, stale-while-revalidate=86400",
  /** robots.txt and the pages sitemap: fixed per deployment. */
  fixed: "public, max-age=3600, s-maxage=86400",
} as const;

export interface Validators {
  etag: string;
  lastModified: string;
}

/**
 * ETag and Last-Modified for a representation rendered from indexed state
 * `meta`. The body is a function of the request URL, the subgraph
 * deployment, the indexed block and the Vercel deployment (code plus
 * environment), so the ETag names all four.
 *
 * Last-Modified is informational only: Base Sepolia makes about five
 * blocks a second, so one block timestamp covers several bodies.
 */
export function validatorsFor(meta: IndexedMeta, build = buildId()): Validators {
  const hash = meta.block.hash.replace(/^0x/, "").slice(0, 12);
  const deployment = meta.deployment.slice(-12);
  return {
    etag: `W/"b${meta.block.number}-${hash}-${deployment}-${build}"`,
    lastModified: new Date(meta.block.timestamp * 1000).toUTCString(),
  };
}

/** Per Vercel deployment (a Redeploy with new env vars changes it), else the commit, else "local". */
export function buildId(env: Record<string, string | undefined> = process.env): string {
  const id = env.VERCEL_DEPLOYMENT_ID?.replace(/^dpl_/, "") || env.VERCEL_GIT_COMMIT_SHA || "local";
  return id.slice(0, 12);
}

/**
 * If-None-Match with weak comparison (RFC 9110 §13.1.2) is the only
 * precondition honoured. If-Modified-Since is ignored: a one-second
 * timestamp cannot tell apart the several blocks indexed within it.
 */
export function isNotModified(headers: Headers, validators: Pick<Validators, "etag">): boolean {
  const ifNoneMatch = headers.get("if-none-match");
  if (ifNoneMatch === null) return false;
  const ours = opaqueTag(validators.etag);
  return ifNoneMatch
    .split(",")
    .map((tag) => tag.trim())
    .some((tag) => tag === "*" || opaqueTag(tag) === ours);
}

function opaqueTag(tag: string): string {
  return tag.startsWith("W/") ? tag.slice(2) : tag;
}

/** Seconds the indexed block trails the wall clock; never negative. */
export function indexLagSeconds(meta: IndexedMeta, nowMs: number): number {
  return Math.max(0, Math.floor(nowMs / 1000) - meta.block.timestamp);
}

export function isSubgraphBehind(meta: IndexedMeta, nowMs: number): boolean {
  return indexLagSeconds(meta, nowMs) > SUBGRAPH_BEHIND_SECONDS;
}

export function textResponse(
  status: number,
  body: string,
  contentType: string,
  headers: Record<string, string> = {},
): Response {
  return new Response(body, { status, headers: { "Content-Type": contentType, ...headers, ...PREVIEW_HEADERS } });
}

export function htmlResponse(status: number, html: string, headers: Record<string, string> = {}): Response {
  return textResponse(status, html, "text/html; charset=utf-8", headers);
}

export function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return textResponse(status, JSON.stringify(body), "application/json", headers);
}

/** Headers of a 200 and its 304. `cacheControl` is the route's edge lifetime: lists and Home take the default. */
export function okHeaders(validators: Validators, cacheControl: string = CACHE_CONTROL.ok): Record<string, string> {
  return { "Cache-Control": cacheControl, ETag: validators.etag, "Last-Modified": validators.lastModified };
}

/** 304 carries the validators and caching headers the 200 would, with no body. */
export function notModified(validators: Validators): Response {
  return emptyResponse(304, okHeaders(validators));
}

/**
 * A response with no body (304), carrying the preview headers like every
 * other response. The preview `X-Robots-Tag` is applied last here and in
 * `textResponse`, so no route header can weaken it before cutover.
 */
export function emptyResponse(status: number, headers: Record<string, string>): Response {
  return new Response(null, { status, headers: { ...headers, ...PREVIEW_HEADERS } });
}

/**
 * A page whose content is not read from the subgraph (concepts, `/about`).
 * It serves whether or not `_meta` was read: with `meta` the 200 carries the
 * `_meta` validators and honours If-None-Match; without it the footer states
 * Indexed to `unknown` and the response is not stored. `subgraph_behind`
 * does not apply, since no indexed data is shown.
 */
export function unindexedPageResponse(request: Request, meta: IndexedMeta | null, render: () => string): Response {
  if (!meta) return htmlResponse(200, render(), { "Cache-Control": CACHE_CONTROL.noStore });
  const validators = validatorsFor(meta);
  if (isNotModified(request.headers, validators)) return notModified(validators);
  return htmlResponse(200, render(), okHeaders(validators));
}

/** RFC 8288 `Link` header value from `[url, rel]` pairs. */
export function linkHeader(links: ReadonlyArray<readonly [string, string]>): string {
  return links.map(([url, rel]) => `<${url}>; rel="${rel}"`).join(", ");
}

/** §3: every JSON and Atom response names the list's GraphQL page. */
export function describedByLink(graphqlUrl: string): string {
  return linkHeader([[graphqlUrl, "describedby"]]);
}

/**
 * §4 matrix `X-Robots-Tag` for a route (`noindex, follow` on `after` pages
 * and GraphQL pages). Under the preview prefix every response is already
 * `noindex, nofollow`, which this keeps.
 */
export function robotsHeaders(value: string, preview = Boolean(PREVIEW_PREFIX)): Record<string, string> {
  return { "X-Robots-Tag": preview ? "noindex, nofollow" : value };
}

/**
 * 307 to the bare URL of the same view (§8.5 short `after` result). The
 * Location is root-relative, so a preview or local host keeps its origin.
 */
export function temporaryRedirect(path: string): Response {
  return emptyResponse(307, { Location: `${PREVIEW_PREFIX}${path}`, "Cache-Control": CACHE_CONTROL.noStore });
}

/**
 * 308 to the canonical form of a path (§4: a mixed-case address to
 * lowercase). Root-relative like the 307. It depends on the URL alone, so it
 * is cached like a 404.
 */
export function permanentRedirect(pathAndQuery: string): Response {
  return emptyResponse(308, { Location: `${PREVIEW_PREFIX}${pathAndQuery}`, "Cache-Control": CACHE_CONTROL.notFound });
}

/**
 * CORS on the `.json` views (PLAIN-HTML.md §8.2; owner decision 2026-12-01):
 * any origin may read them. The origin is the literal `*`, never an echo of
 * `Origin`, so the response does not vary by origin and needs no
 * `Vary: Origin`. `Access-Control-Allow-Credentials` is never sent. The
 * exposed headers are the ones a script needs that the CORS safelist leaves
 * out (`Cache-Control`, `Content-Type` and `Last-Modified` are on it).
 */
export const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Expose-Headers": ["ETag", "Link", "Retry-After", "Allow", ...NETWORK_HEADER_NAMES].join(", "),
};

/** Every response at a `.json` view URL passes through this: 200, 304, 307, the §10 errors and 405. */
export function withCors(response: Response): Response {
  for (const [name, value] of Object.entries(CORS_HEADERS)) response.headers.set(name, value);
  return response;
}

/** Browsers cache a preflight answer this long (Firefox honours a day; Chromium caps it at two hours). */
export const CORS_MAX_AGE_SECONDS = 86400;

/**
 * `OPTIONS` on a `.json` view. A CORS preflight (it names
 * `Access-Control-Request-Method`) answers 204 allowing `GET` and `HEAD`
 * with `If-None-Match`, the one request header the views read that the CORS
 * safelist leaves out, and with `Cache-Control` and `Content-Type`, which
 * client code commonly sets on a GET and the views ignore. Browsers hold
 * the answer for up to a day, so the list is the wide one from the start.
 * Any other `OPTIONS` keeps the §10 405.
 */
export function corsOptions(request: Request, notAllowed: () => Response): Response {
  if (!request.headers.has("access-control-request-method")) return withCors(notAllowed());
  return emptyResponse(204, {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, HEAD",
    "Access-Control-Allow-Headers": "If-None-Match, Cache-Control, Content-Type",
    "Access-Control-Max-Age": String(CORS_MAX_AGE_SECONDS),
  });
}
