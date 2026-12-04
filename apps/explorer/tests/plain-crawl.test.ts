// @vitest-environment node
/**
 * Crawl and cache (`ets-o1lk.14`): the PLAIN-HTML.md §4 indexability matrix
 * walked route by route at the root paths the `ets-o1lk.15` cutover put the
 * routes on (every module loaded fresh); the sitemap index, its 50,000-URL
 * shards and robots.txt; 304 on a
 * matching If-None-Match for HTML, JSON, Atom and the sitemap; and the §10
 * error statuses.
 *
 * The subgraph is stubbed at `fetch`, keyed by GraphQL operation; list
 * queries are answered by the in-memory subgraph of
 * `helpers/plain-list-subgraph.ts`.
 */
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { listTerms } from "@/lib/copy";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { META, NOW, activityRecords, answer, matches } from "./helpers/plain-list-subgraph";

// Each test loads every route module fresh; the first, cold load can pass 5 s under the full suite's load.
vi.setConfig({ testTimeout: 30_000 });

const USER = "0xfa8a61d4d5fa9743e640a21ba95c4913ff2a2b18";
const RECORDS = activityRecords(130);
const DESC = answer(RECORDS, "timestamp", { first: 1000, orderDirection: "desc", where: {} });
const cursorAt = (i: number) => `${DESC[i].timestamp}:${DESC[i].id}`;

const USER_DETAIL = {
  id: USER,
  firstSeen: "1795566000",
  lastActive: "1795566352",
  isCreator: true,
  isTagger: true,
  isChannelOwner: false,
  isSponsor: false,
  taggingRecordsCreated: "130",
  taggingRecordTxns: "130",
  tagsCreated: "0",
  tagsApplied: "260",
  tagsRemoved: "0",
  channelsOwned: "0",
  channelsCreated: "0",
  tagCreationsSponsored: "0",
  taggingRecordsGasSponsored: "0",
  taggingRecordsFeeSponsored: "0",
  totalProtocolFeesSponsoredWei: "0",
  creatorEarningsEth: "0",
  minterEarningsEth: "0",
  channelEarningsEth: "0",
};

/** Search operations answered with no match. */
const SEARCH_EMPTY: Record<string, Record<string, unknown>> = {
  ResolveId: { tag: null, taggingRecord: null, target: null },
  Resolve: { channel: null, user: null },
  TargetByUri: { exact: [], partial: [] },
  ResolveTag: { tags: [] },
  SearchTargets: { targetDataObservationSearch: [], targetSearch: [] },
};

type Row = { id: string; [field: string]: unknown };
type SitemapRows = Partial<Record<"records" | "targets" | "tags" | "channels" | "users", Row[]>>;

const SORT: Record<string, string> = {
  records: "timestamp",
  targets: "created",
  tags: "timestamp",
  channels: "firstSeen",
  users: "firstSeen",
};

/** Ascending (sort, id) order, as the sitemap reads it; computed once per fixture. */
function ascending(rows: readonly Row[], sortField: string): Row[] {
  return [...rows].sort((a, b) => {
    const x = BigInt(String(a[sortField]));
    const y = BigInt(String(b[sortField]));
    return x < y ? -1 : x > y ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

/** Answers a `query Sitemap` document: each `<kind>_<w>` window is `first` rows from `skip` after the kind's `where`. */
function sitemapAnswer(query: string, variables: Record<string, Record<string, unknown>>, sorted: Map<string, Row[]>) {
  const data: Record<string, unknown> = { _meta: META };
  const starts = new Map<string, number>();
  for (const m of query.matchAll(/(\w+)_(\d): \w+\(first: (\d+), skip: (\d+),/g)) {
    const [, kind, w, first, skip] = m;
    const rows = sorted.get(kind) ?? [];
    if (!starts.has(kind)) {
      const where = variables[kind];
      const start = Object.keys(where).length ? rows.findIndex((r) => matches(r, where)) : 0;
      starts.set(kind, start < 0 ? rows.length : start);
    }
    const from = (starts.get(kind) as number) + Number(skip);
    data[`${kind}_${w}`] = rows.slice(from, from + Number(first));
  }
  return data;
}

/** Strips the user scope from a UserPage `where`, which the in-memory subgraph cannot match on a nested entity. */
function unscoped(where: Record<string, unknown>): Record<string, unknown> {
  if (Array.isArray(where.and)) return where.and[1] as Record<string, unknown>;
  const { taggerUser: _scope, ...rest } = where;
  return rest;
}

function stubSubgraph(sitemapRows: SitemapRows = {}, metaOverride: Partial<typeof META> = {}) {
  const sorted = new Map(Object.entries(sitemapRows).map(([kind, rows]) => [kind, ascending(rows, SORT[kind])]));
  const meta = { ...META, ...metaOverride };
  const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    if (body.jsonrpc) return new Response("", { status: 503 });
    const { query, variables } = body as { query: string; variables?: Record<string, never> };
    const op = /query\s+(\w+)/.exec(query)?.[1] ?? "";
    const reply = (data: Record<string, unknown>) => Response.json({ data: { ...data, _meta: meta } });
    if (op === "Sitemap") return reply(sitemapAnswer(query, variables ?? {}, sorted));
    if (op === "Activity") return reply({ taggingRecords: answer(RECORDS, "timestamp", variables as never) });
    if (op === "Home") {
      const platform = { taggingRecordCount: "130", tagCount: "2", taggerCount: "1", channelCountActive: "1" };
      return reply({ platform, taggingRecords: answer(RECORDS, "timestamp", variables as never) });
    }
    if (op === "Targets") return reply({ targets: [] });
    if (op === "Tags") return reply({ tags: [] });
    if (op === "Channels" && variables && "orderDirection" in variables) return reply({ channels: [] });
    if (op === "Users") return reply({ users: [] });
    if (op === "UserPage") {
      const vars = variables as unknown as { id: string; first: number; orderDirection: string; where: never };
      const known = vars.id === USER;
      return reply({
        user: known ? USER_DETAIL : null,
        tags: [],
        channels: [],
        taggingRecords: known ? answer(RECORDS, "timestamp", { ...vars, where: unscoped(vars.where) }) : [],
      });
    }
    if (SEARCH_EMPTY[op] || op === "Channels") return Response.json({ data: SEARCH_EMPTY[op] ?? { channels: [] } });
    if (query.includes("_meta")) return reply({});
    throw new Error(`unexpected operation ${op || query.slice(0, 40)}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

/** Every route module, loaded fresh. */
async function loadRoutes() {
  vi.resetModules();
  return {
    http: await import("@/lib/plain/http"),
    home: await import("@/app/route"),
    notFound: await import("@/app/[...path]/route"),
    activity: await import("@/app/activity/route"),
    activityJson: await import("@/app/activity.json/route"),
    activityAtom: await import("@/app/activity.atom/route"),
    activityGraphql: await import("@/app/activity/graphql/route"),
    targets: await import("@/app/targets/route"),
    tags: await import("@/app/tags/route"),
    channels: await import("@/app/channels/route"),
    users: await import("@/app/users/route"),
    user: await import("@/app/users/[address]/route"),
    concepts: await import("@/app/docs/concepts/route"),
    concept: await import("@/app/docs/concepts/[term]/route"),
    about: await import("@/app/about/route"),
    search: await import("@/app/search/route"),
    status: await import("@/app/internal/status/route"),
    sitemap: await import("@/app/sitemap.xml/route"),
    shards: {
      pages: await import("@/app/sitemap-pages.xml/route"),
      records: await import("@/app/sitemap-records.xml/route"),
      targets: await import("@/app/sitemap-targets.xml/route"),
      tags: await import("@/app/sitemap-tags.xml/route"),
      channels: await import("@/app/sitemap-channels.xml/route"),
      users: await import("@/app/sitemap-users.xml/route"),
    } as Record<string, { GET(request: Request): Promise<Response> }>,
    robots: await import("@/app/robots.txt/route"),
  };
}

type Routes = Awaited<ReturnType<typeof loadRoutes>>;

/** GET a sitemap file URL (absolute on the canonical origin or localhost) through its route module. */
function getShard(routes: Routes, url: string): Promise<Response> {
  const local = new URL(url.replace(routes.http.SITE_ORIGIN, "http://localhost"));
  const shard = /\/sitemap-(\w+)\.xml$/.exec(local.pathname)?.[1] as string;
  return routes.shards[shard].GET(new Request(local));
}

const TERM = listTerms()[0].slug;

/** One request per §4 matrix row: the path, and the route answering it. */
function matrixRequests(r: Routes) {
  const at = (path: string, headers: Record<string, string> = {}) =>
    new Request(`http://localhost${path}`, { headers });
  return {
    home: () => r.home.GET(at("/")),
    activity: () => r.activity.GET(at("/activity")),
    activityBefore: () => r.activity.GET(at(`/activity?before=${cursorAt(49)}&utm_source=x`)),
    activityAfter: () => r.activity.GET(at(`/activity?after=${cursorAt(100)}`)),
    targets: () => r.targets.GET(at("/targets")),
    tags: () => r.tags.GET(at("/tags")),
    channels: () => r.channels.GET(at("/channels")),
    users: () => r.users.GET(at("/users")),
    user: () => r.user.GET(at(`/users/${USER}`), { params: { address: USER } }),
    userAfter: () => r.user.GET(at(`/users/${USER}?after=${cursorAt(100)}`), { params: { address: USER } }),
    concepts: () => r.concepts.GET(at("/docs/concepts")),
    concept: () => r.concept.GET(at(`/docs/concepts/${TERM}`), { params: { term: TERM } }),
    about: () => r.about.GET(at("/about")),
    json: () => r.activityJson.GET(at("/activity.json")),
    atom: () => r.activityAtom.GET(at("/activity.atom")),
    graphql: () => r.activityGraphql.GET(at("/activity/graphql")),
    search: () => r.search.GET(at("/search?q=nothing")),
    status: () => r.status.GET(),
    notFound: () => r.notFound.GET(),
  };
}

type MatrixKey = keyof ReturnType<typeof matrixRequests>;

/**
 * The §4 matrix: `X-Robots-Tag` (null where the matrix sends
 * none or says "not applicable") and `rel=canonical` (path with query, or
 * null for "—").
 */
const MATRIX: Record<MatrixKey, { status: number; robots: string | null; canonical: string | null }> = {
  home: { status: 200, robots: null, canonical: "/" },
  activity: { status: 200, robots: null, canonical: "/activity" },
  activityBefore: { status: 200, robots: null, canonical: `/activity?before=${cursorAt(49)}` },
  activityAfter: { status: 200, robots: "noindex, follow", canonical: null },
  targets: { status: 200, robots: null, canonical: "/targets" },
  tags: { status: 200, robots: null, canonical: "/tags" },
  channels: { status: 200, robots: null, canonical: "/channels" },
  users: { status: 200, robots: null, canonical: "/users" },
  user: { status: 200, robots: null, canonical: `/users/${USER}` },
  userAfter: { status: 200, robots: "noindex, follow", canonical: null },
  concepts: { status: 200, robots: null, canonical: "/docs/concepts" },
  concept: { status: 200, robots: null, canonical: `/docs/concepts/${TERM}` },
  about: { status: 200, robots: null, canonical: "/about" },
  json: { status: 200, robots: null, canonical: null },
  atom: { status: 200, robots: null, canonical: null },
  graphql: { status: 200, robots: "noindex, follow", canonical: "/activity/graphql" },
  search: { status: 200, robots: "noindex, follow", canonical: null },
  status: { status: 200, robots: "noindex, nofollow", canonical: null },
  notFound: { status: 404, robots: null, canonical: null },
};

function canonicalOf(html: string): string | null {
  return /<link rel="canonical" href="([^"]*)">/.exec(html)?.[1]?.replace(/&amp;/g, "&") ?? null;
}

const locsOf = (xml: string) => [...xml.matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => m[1].replace(/&amp;/g, "&"));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW * 1000);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("§4 indexability matrix", () => {
  it.each(Object.keys(MATRIX) as MatrixKey[])("%s", async (key) => {
    const routes = await loadRoutes();
    stubSubgraph();
    const res = await matrixRequests(routes)[key]();
    const row = MATRIX[key];
    expect(res.status).toBe(row.status);
    expect(res.headers.get("x-robots-tag")).toBe(row.robots);
    const type = res.headers.get("content-type") ?? "";
    if (type.startsWith("text/html")) {
      const canonical = canonicalOf(await res.text());
      expect(canonical).toBe(row.canonical === null ? null : `${routes.http.SITE_ORIGIN}${row.canonical}`);
    }
  });

  it("keeps the robots header on a 304", async () => {
    const routes = await loadRoutes();
    stubSubgraph();
    const requests = matrixRequests(routes);
    for (const key of ["activityAfter", "graphql", "search"] as const) {
      const ok = await requests[key]();
      const etag = ok.headers.get("etag") as string;
      const url = new URL(
        `http://localhost${key === "graphql" ? "/activity/graphql" : key === "search" ? "/search?q=nothing" : `/activity?after=${cursorAt(100)}`}`,
      );
      const handler = key === "graphql" ? routes.activityGraphql : key === "search" ? routes.search : routes.activity;
      const res = await handler.GET(new Request(url, { headers: { "If-None-Match": etag } }));
      expect(res.status).toBe(304);
      expect(res.headers.get("x-robots-tag")).toBe(ok.headers.get("x-robots-tag"));
    }
  });

  it("sends noindex, nofollow on /api/internal/* through next.config.js, and nothing there for /internal/status", async () => {
    const config = (await import("../next.config.js")).default as {
      headers(): Promise<{ source: string; headers: { key: string; value: string }[] }[]>;
    };
    const noindex = [{ key: "X-Robots-Tag", value: "noindex, nofollow" }];
    // /internal/status sends the header itself (MATRIX.status), so it has exactly one source.
    expect(await config.headers()).toEqual([{ source: "/api/internal/:path*", headers: noindex }]);
  });

  it("serves every sitemap file at the root, beside the pages it lists; /sitemap/* is 404", async () => {
    const routes = await loadRoutes();
    stubSubgraph({ users: [{ id: USER, firstSeen: "1795566000" }] });
    const index = await routes.sitemap.GET(new Request("http://localhost/sitemap.xml"));
    const root = `${routes.http.SITE_ORIGIN}/`;
    for (const shard of locsOf(await index.text())) {
      // sitemaps.org "Sitemap file location": a file lists only URLs at or below its own directory.
      expect(shard.slice(0, shard.lastIndexOf("/") + 1)).toBe(root);
      expect(shard).toMatch(/\/sitemap-[a-z]+\.xml(\?after=[^/]*)?$/);
    }
    // No route sits under app/sitemap/, so the catch-all answers /sitemap/<anything>.
    expect(existsSync(resolve(__dirname, "../app/sitemap"))).toBe(false);
    const old = routes.notFound.GET();
    expect(old.status).toBe(404);
    expect(await old.text()).toContain('<dt>Code</dt><dd><code translate="no">not_found</code></dd>');
  });

  it("lists in the sitemap only URLs the matrix indexes, each answering 200 with itself as canonical", async () => {
    const routes = await loadRoutes();
    stubSubgraph({ users: [{ id: USER, firstSeen: "1795566000" }] });
    const index = await routes.sitemap.GET(new Request("http://localhost/sitemap.xml"));
    expect(index.status).toBe(200);
    expect(index.headers.get("content-type")).toBe("application/xml; charset=utf-8");
    const shards = locsOf(await index.text());
    expect(shards).toEqual([routes.http.scanUrl("/sitemap-pages.xml"), routes.http.scanUrl("/sitemap-users.xml")]);

    const locs: string[] = [];
    for (const shard of shards) {
      const res = await getShard(routes, shard);
      expect(res.status).toBe(200);
      locs.push(...locsOf(await res.text()));
    }
    const path = (loc: string) => loc.slice(routes.http.SITE_ORIGIN.length) || "/";
    expect(locs.map(path)).toEqual([
      "/",
      "/activity",
      "/targets",
      "/tags",
      "/channels",
      "/users",
      "/docs/concepts",
      ...listTerms().map((t) => `/docs/concepts/${t.slug}`),
      "/about",
      `/users/${USER}`,
    ]);

    const requests = matrixRequests(routes);
    const byPath: Record<string, () => Promise<Response> | Response> = {
      "/": requests.home,
      "/activity": requests.activity,
      "/targets": requests.targets,
      "/tags": requests.tags,
      "/channels": requests.channels,
      "/users": requests.users,
      "/docs/concepts": requests.concepts,
      "/about": requests.about,
      [`/users/${USER}`]: requests.user,
    };
    for (const loc of locs) {
      const p = path(loc);
      const term = p.startsWith("/docs/concepts/") ? p.slice("/docs/concepts/".length) : null;
      const res = await (term
        ? routes.concept.GET(new Request(`http://localhost${p}`), { params: { term } })
        : byPath[p]());
      expect(res.status, p).toBe(200);
      expect(res.headers.get("x-robots-tag"), p).toBeNull();
      expect(canonicalOf(await res.text()), p).toBe(loc);
    }
  });

  it("serves robots.txt naming the sitemap and disallowing nothing", async () => {
    const routes = await loadRoutes();
    const res = routes.robots.GET(new Request("http://localhost/robots.txt"));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(res.headers.get("cache-control")).toBe(routes.http.CACHE_CONTROL.fixed);
    const text = await res.text();
    expect(text).toContain(`Sitemap: ${routes.http.SITE_ORIGIN}/sitemap.xml\n`);
    expect(text).toContain("User-agent: *\nDisallow:\n");
    expect(text).not.toMatch(/Disallow: \S/);
    const again = routes.robots.GET(
      new Request("http://localhost/robots.txt", { headers: { "If-None-Match": res.headers.get("etag")! } }),
    );
    expect(again.status).toBe(304);
  });
});

describe("sitemap shards", () => {
  const userRows = (n: number): Row[] =>
    Array.from({ length: n }, (_, i) => ({
      id: `0x${(i * 2654435761).toString(16).padStart(40, "0").slice(-40)}`,
      firstSeen: String(1795000000 + Math.floor(i / 7)),
    }));

  async function shardIds(routes: Routes, loc: string): Promise<string[]> {
    const res = await getShard(routes, loc);
    expect(res.status).toBe(200);
    return locsOf(await res.text()).map((l) => l.slice(l.lastIndexOf("/") + 1));
  }

  it("shards a kind at 50,000 URLs, contiguous in ascending creation order, within The Graph's caps", async () => {
    const routes = await loadRoutes();
    const users = userRows(100_001);
    const fetchMock = stubSubgraph({ users, records: RECORDS as unknown as Row[] });
    const index = await routes.sitemap.GET(new Request("http://localhost/sitemap.xml"));
    const shards = locsOf(await index.text());
    const order = ascending(users, "firstSeen");
    const cursor = (i: number) => `${order[i].firstSeen}:${order[i].id}`;
    expect(shards).toEqual([
      routes.http.scanUrl("/sitemap-pages.xml"),
      routes.http.scanUrl("/sitemap-records.xml"),
      routes.http.scanUrl("/sitemap-users.xml"),
      `${routes.http.scanUrl("/sitemap-users.xml")}?after=${cursor(49_999)}`,
      `${routes.http.scanUrl("/sitemap-users.xml")}?after=${cursor(99_999)}`,
    ]);
    // ceil(100,001 / 6,000) documents; each window within first <= 1000 and skip <= 5000.
    expect(fetchMock).toHaveBeenCalledTimes(17);
    for (const [, init] of fetchMock.mock.calls) {
      const { query } = JSON.parse(String((init as RequestInit).body)) as { query: string };
      for (const m of query.matchAll(/first: (\d+), skip: (\d+)/g)) {
        expect(Number(m[1])).toBeLessThanOrEqual(1000);
        expect(Number(m[2])).toBeLessThanOrEqual(5000);
      }
    }

    const read = await Promise.all(shards.slice(2).map((loc) => shardIds(routes, loc)));
    expect(read.map((ids) => ids.length)).toEqual([50_000, 50_000, 1]);
    expect(read.flat()).toEqual(order.map((u) => u.id));
    const records = await shardIds(routes, "http://localhost/sitemap-records.xml");
    expect(records).toEqual(ascending(RECORDS as unknown as Row[], "timestamp").map((r) => r.id));
  }, 60_000);

  it("starts no empty shard when a kind fills its last shard exactly", async () => {
    const routes = await loadRoutes();
    stubSubgraph({ users: userRows(50_000) });
    const shards = locsOf(await (await routes.sitemap.GET(new Request("http://localhost/sitemap.xml"))).text());
    expect(shards).toEqual([routes.http.scanUrl("/sitemap-pages.xml"), routes.http.scanUrl("/sitemap-users.xml")]);
  }, 60_000);

  it("never lists, counts or cuts a shard at a row whose id is not canonical", async () => {
    const routes = await loadRoutes();
    const users = userRows(50_001);
    // A mixed-case address (its URL would 308) and a malformed one (404), oldest of all.
    const bad: Row[] = [
      { id: "0xFA8A61D4D5FA9743E640A21BA95C4913FF2A2B18", firstSeen: "1" },
      { id: "0x12", firstSeen: "1" },
    ];
    stubSubgraph({ users: [...bad, ...users], tags: [{ id: "007", timestamp: "1" }] });
    const shards = locsOf(await (await routes.sitemap.GET(new Request("http://localhost/sitemap.xml"))).text());
    const order = ascending(users, "firstSeen");
    // The only tag has a non-canonical id, so tags get no shard; the users boundary is the 50,000th canonical row.
    expect(shards).toEqual([
      routes.http.scanUrl("/sitemap-pages.xml"),
      routes.http.scanUrl("/sitemap-users.xml"),
      `${routes.http.scanUrl("/sitemap-users.xml")}?after=${order[49_999].firstSeen}:${order[49_999].id}`,
    ]);
    const read = await Promise.all(shards.slice(1).map((loc) => shardIds(routes, loc)));
    expect(read.map((ids) => ids.length)).toEqual([50_000, 1]);
    expect(read.flat()).toEqual(order.map((u) => u.id));
    expect((await getShard(routes, "http://localhost/sitemap-tags.xml")).status).toBe(404);
  }, 60_000);

  it("answers 404 for a shard past the end, 400 for a before or malformed cursor", async () => {
    const routes = await loadRoutes();
    stubSubgraph({ users: userRows(3) });
    for (const [path, status, code] of [
      ["/sitemap-records.xml", 404, "not_found"],
      ["/sitemap-users.xml?after=9999999999:0xffffffffffffffffffffffffffffffffffffffff", 404, "not_found"],
      ["/sitemap-users.xml?before=1:0x0000000000000000000000000000000000000000", 400, "invalid_cursor"],
      ["/sitemap-users.xml?after=x", 400, "invalid_cursor"],
    ] as const) {
      const res = await getShard(routes, `http://localhost${path}`);
      expect(res.status, path).toBe(status);
      expect(res.headers.get("content-type")).toBe("application/json");
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe(code);
    }
  });
});

describe("conditional GET per representation", () => {
  it.each([
    ["HTML", "activity", "/activity", "text/html; charset=utf-8"],
    ["JSON", "activityJson", "/activity.json", "application/json"],
    ["Atom", "activityAtom", "/activity.atom", "application/atom+xml"],
    ["sitemap", "sitemap", "/sitemap.xml", "application/xml; charset=utf-8"],
  ] as const)("answers 304 to a matching If-None-Match for %s", async (_name, route, path, type) => {
    const routes = await loadRoutes();
    stubSubgraph();
    const handler = routes[route] as { GET(request: Request): Promise<Response> };
    const get = (headers: Record<string, string> = {}) =>
      handler.GET(new Request(`http://localhost${path}`, { headers }));
    const ok = await get();
    expect(ok.status).toBe(200);
    expect(ok.headers.get("content-type")).toBe(type);
    const etag = ok.headers.get("etag") as string;
    expect(etag).toMatch(/^W\/"b64907247-5aa6a89b3d44-/);
    for (const inm of [etag, etag.slice(2), `"other", ${etag}`, "*"]) {
      const res = await get({ "If-None-Match": inm });
      expect(res.status).toBe(304);
      expect(await res.text()).toBe("");
      for (const header of ["etag", "last-modified", "cache-control", "x-robots-tag"]) {
        expect(res.headers.get(header), header).toBe(ok.headers.get(header));
      }
    }
    expect((await get({ "If-Modified-Since": ok.headers.get("last-modified") as string })).status).toBe(200);
    expect((await get({ "If-None-Match": 'W/"b1-000000000000-x-y"' })).status).toBe(200);
  });

  it("caches the sitemap for an hour at the edge and 200s for 15 s", async () => {
    const routes = await loadRoutes();
    stubSubgraph();
    const sitemap = await routes.sitemap.GET(new Request("http://localhost/sitemap.xml"));
    expect(sitemap.headers.get("cache-control")).toBe(routes.http.CACHE_CONTROL.sitemap);
    const page = await routes.activity.GET(new Request("http://localhost/activity"));
    expect(page.headers.get("cache-control")).toBe("public, max-age=0, s-maxage=15, stale-while-revalidate=60");
  });
});

describe("§10 error statuses", () => {
  const upstream = (response: Response) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => response.clone()),
    );
  };

  it("404 not_found for an unknown path and an absent entity, cached like a 404", async () => {
    const routes = await loadRoutes();
    stubSubgraph();
    const absent = "0x0000000000000000000000000000000000000001";
    for (const res of [
      routes.notFound.GET(),
      await routes.user.GET(new Request(`http://localhost/users/${absent}`), { params: { address: absent } }),
    ]) {
      expect(res.status).toBe(404);
      expect(res.headers.get("cache-control")).toBe(routes.http.CACHE_CONTROL.notFound);
      expect(await res.text()).toContain('<dt>Code</dt><dd><code translate="no">not_found</code></dd>');
    }
  });

  it("400 invalid_cursor on HTML, JSON and Atom, never stored", async () => {
    const routes = await loadRoutes();
    stubSubgraph();
    for (const [handler, path, type] of [
      [routes.activity, "/activity?before=x", "text/html; charset=utf-8"],
      [routes.activityJson, `/activity.json?before=${cursorAt(1)}&after=${cursorAt(2)}`, "application/json"],
      [routes.activityAtom, "/activity.atom?after=1:", "application/json"],
    ] as const) {
      const res = await handler.GET(new Request(`http://localhost${path}`));
      expect(res.status, path).toBe(400);
      expect(res.headers.get("content-type")).toBe(type);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(res.headers.get("retry-after")).toBeNull();
    }
  });

  it("429 rate_limited with the upstream Retry-After, on HTML, JSON, Atom and the sitemap", async () => {
    const routes = await loadRoutes();
    upstream(new Response("", { status: 429, headers: { "Retry-After": "12" } }));
    for (const [handler, path] of [
      [routes.activity, "/activity"],
      [routes.activityJson, "/activity.json"],
      [routes.activityAtom, "/activity.atom"],
      [routes.sitemap, "/sitemap.xml"],
    ] as const) {
      const res = await handler.GET(new Request(`http://localhost${path}`));
      expect(res.status, path).toBe(429);
      expect(res.headers.get("retry-after")).toBe("12");
      expect(res.headers.get("cache-control")).toBe("no-store");
    }
  });

  it("503 subgraph_unavailable and subgraph_behind with Retry-After 30, never stored", async () => {
    const routes = await loadRoutes();
    upstream(new Response("bad gateway", { status: 502 }));
    const down = await routes.activityJson.GET(new Request("http://localhost/activity.json"));
    expect(down.status).toBe(503);
    expect(((await down.json()) as { error: { code: string } }).error.code).toBe("subgraph_unavailable");
    expect(down.headers.get("retry-after")).toBe("30");

    vi.unstubAllGlobals();
    stubSubgraph({}, { block: { ...META.block, timestamp: NOW - 601 } });
    for (const handler of [routes.activity, routes.sitemap]) {
      const res = await handler.GET(new Request("http://localhost/activity", { headers: { "If-None-Match": "*" } }));
      expect(res.status).toBe(503);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(res.headers.get("retry-after")).toBe("30");
    }
  });
});
