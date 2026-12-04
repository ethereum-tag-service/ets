// @vitest-environment node
/**
 * The subgraph supply path (`ets-zpdc.1`, ADR-003 "Subgraph endpoint"):
 * every server-side read goes to `SUBGRAPH_URL` with the API key in the
 * `Authorization` header and nowhere else. The key never reaches a response
 * body, a response header, a thrown message or a log line, whatever the
 * gateway answers; readers see the endpoint without the key.
 */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { NextApiRequest, NextApiResponse } from "next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { META, NOW, activityRecords, answer } from "./helpers/plain-list-subgraph";

const GATEWAY = "https://gateway.thegraph.com/api/deployments/id/QmVzYYJzDsEt9oBTLirapZrkYX5HY6SZZNtQ2xP5wik5UF";
/** A made-up key in the Graph API key format. */
const KEY = "0123456789abcdef0123456789abcdef";
const DEV_URL = "http://localhost:8000/subgraphs/name/ets-local";
const USER = "0xfa8a61d4d5fa9743e640a21ba95c4913ff2a2b18";
const RECORDS = activityRecords(3);

// Each test loads every route module fresh, so that each reads the stubbed environment.
vi.setConfig({ testTimeout: 30_000 });

/**
 * Values `SUBGRAPH_URL` can hold that are not the gateway over https. Other
 * tools in this repository export a Studio or local URL under the same name.
 */
const NOT_THE_GATEWAY: Record<string, string> = {
  "a Studio URL": "https://api.studio.thegraph.com/query/87165/ets-base-sepolia-staging/v0.1.3",
  "the gateway over http": GATEWAY.replace("https:", "http:"),
  "a localhost URL": DEV_URL,
  "a look-alike host": "https://gateway.thegraph.com.evil.example/api/deployments/id/QmFake",
  "the gateway name as userinfo": "https://gateway.thegraph.com@evil.example/api/deployments/id/QmFake",
  "the gateway on another port": "https://gateway.thegraph.com:8443/api/deployments/id/QmFake",
  "a subdomain of the gateway": "https://x.gateway.thegraph.com/api/deployments/id/QmFake",
  "a value that is not a URL": "gateway.thegraph.com/api/deployments/id/QmFake",
};

type Upstream = (query: string) => Response | Promise<Response>;

function stubFetch(upstream: Upstream) {
  const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    if (body.jsonrpc) return new Response("", { status: 503 });
    return upstream(body.query as string);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function useGateway() {
  vi.stubEnv("SUBGRAPH_URL", GATEWAY);
  vi.stubEnv("GRAPH_API_KEY", KEY);
}

const at = (path: string) => new Request(`http://localhost${path}`);

/** Every route that reads the subgraph, loaded fresh so each sees the stubbed environment. */
async function loadRequests(): Promise<Record<string, () => Response | Promise<Response>>> {
  vi.resetModules();
  const id = (value: string) => ({ params: { id: value } });
  const address = (value: string) => ({ params: { address: value } });
  const [home, activity, activityJson, activityAtom, activityGraphql] = [
    await import("@/app/route"),
    await import("@/app/activity/route"),
    await import("@/app/activity.json/route"),
    await import("@/app/activity.atom/route"),
    await import("@/app/activity/graphql/route"),
  ];
  const [targets, tags, channels, users] = [
    await import("@/app/targets/route"),
    await import("@/app/tags/route"),
    await import("@/app/channels/route"),
    await import("@/app/users/route"),
  ];
  const [record, recordGraphql, target, targetGraphql, tag, channel, user] = [
    await import("@/app/records/[id]/route"),
    await import("@/app/records/[id]/graphql/route"),
    await import("@/app/targets/[id]/route"),
    await import("@/app/targets/[id]/graphql/route"),
    await import("@/app/tags/[id]/route"),
    await import("@/app/channels/[address]/route"),
    await import("@/app/users/[address]/route"),
  ];
  const [about, status, search, sitemap, sitemapRecords] = [
    await import("@/app/about/route"),
    await import("@/app/internal/status/route"),
    await import("@/app/search/route"),
    await import("@/app/sitemap.xml/route"),
    await import("@/app/sitemap-records.xml/route"),
  ];
  return {
    home: () => home.GET(at("/")),
    activity: () => activity.GET(at("/activity")),
    activityJson: () => activityJson.GET(at("/activity.json")),
    activityAtom: () => activityAtom.GET(at("/activity.atom")),
    activityGraphql: () => activityGraphql.GET(at("/activity/graphql")),
    targets: () => targets.GET(at("/targets")),
    tags: () => tags.GET(at("/tags")),
    channels: () => channels.GET(at("/channels")),
    users: () => users.GET(at("/users")),
    record: () => record.GET(at("/records/1"), id("1")),
    recordJson: () => record.GET(at("/records/1.json"), id("1.json")),
    recordGraphql: () => recordGraphql.GET(at("/records/1/graphql"), id("1")),
    target: () => target.GET(at("/targets/1"), id("1")),
    targetJson: () => target.GET(at("/targets/1.json"), id("1.json")),
    targetGraphql: () => targetGraphql.GET(at("/targets/1/graphql"), id("1")),
    tag: () => tag.GET(at("/tags/1"), id("1")),
    channel: () => channel.GET(at(`/channels/${USER}`), address(USER)),
    user: () => user.GET(at(`/users/${USER}`), address(USER)),
    about: () => about.GET(at("/about")),
    status: () => status.GET(),
    search: () => search.GET(at("/search?q=ethereum")),
    sitemap: () => sitemap.GET(at("/sitemap.xml")),
    sitemapRecords: () => sitemapRecords.GET(at("/sitemap-records.xml")),
  };
}

/** `/about` and `/internal/status` serve 200 whatever the subgraph's state. */
const ALWAYS_200 = new Set(["about", "status"]);

type ApiResult = { status: number; headers: Record<string, string>; body: unknown };

async function callApiRoute(): Promise<ApiResult> {
  const { default: handler } = await import("@/pages/api/internal/subgraph");
  const result: ApiResult = { status: 200, headers: {}, body: undefined };
  const res = {
    setHeader(name: string, value: string) {
      result.headers[name.toLowerCase()] = value;
      return res;
    },
    status(code: number) {
      result.status = code;
      return res;
    },
    json(body: unknown) {
      result.body = body;
      return res;
    },
  };
  await handler({ method: "GET", query: {} } as NextApiRequest, res as unknown as NextApiResponse);
  return result;
}

/** Everything a client receives: the status line's code, every header and the body. */
async function wire(res: Response): Promise<string> {
  const headers = [...res.headers.entries()].map(([name, value]) => `${name}: ${value}`).join("\n");
  return `${res.status}\n${headers}\n\n${await res.text()}`;
}

const okMeta = () => Response.json({ data: { _meta: META } });
const isMetaOnly = (query: string) => /^\{\s*_meta/.test(query);

/** Upstream failures, each putting the key wherever an upstream could echo it. */
const FAILURES: Record<string, { upstream: Upstream; status: number }> = {
  "401 bad key": {
    upstream: () => new Response(`invalid key ${KEY}`, { status: 401, headers: { "x-key": KEY } }),
    status: 503,
  },
  "402 spending cap": { upstream: () => new Response(`cap reached for ${KEY}`, { status: 402 }), status: 503 },
  "403 forbidden": { upstream: () => Response.json({ error: KEY }, { status: 403 }), status: 503 },
  "500": { upstream: () => new Response(`boom ${KEY}`, { status: 500 }), status: 503 },
  "502": { upstream: () => new Response(`bad gateway ${KEY}`, { status: 502 }), status: 503 },
  "429 with a key-shaped Retry-After": {
    upstream: () => new Response(`slow down ${KEY}`, { status: 429, headers: { "Retry-After": KEY } }),
    status: 429,
  },
  "200 with errors, as the gateway reports auth errors": {
    upstream: () => Response.json({ errors: [{ message: `auth error: API key not found: ${KEY}` }] }),
    status: 503,
  },
  "200 with errors beside data": {
    upstream: () => Response.json({ data: { _meta: META }, errors: [{ message: KEY }] }),
    status: 503,
  },
  "200 that is not JSON": { upstream: () => new Response(`<html>${KEY}</html>`), status: 503 },
  "a network error naming the key": {
    upstream: () => {
      throw new Error(`connect ECONNREFUSED ${GATEWAY}?key=${KEY}`);
    },
    status: 503,
  },
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW * 1000);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("subgraph endpoint configuration", () => {
  it("reads the gateway and its key from server-only variables", async () => {
    const { readSubgraphEndpoint } = await import("@/lib/subgraph");
    expect(readSubgraphEndpoint({ SUBGRAPH_URL: ` ${GATEWAY}\n`, GRAPH_API_KEY: ` ${KEY}\n` })).toEqual({
      url: GATEWAY,
      apiKey: KEY,
      needsKey: true,
      publicUrl: GATEWAY,
    });
    expect(readSubgraphEndpoint({ SUBGRAPH_URL: GATEWAY }).apiKey).toBeNull();
    expect(readSubgraphEndpoint({ SUBGRAPH_URL: GATEWAY, GRAPH_API_KEY: "  " }).apiKey).toBeNull();
  });

  it("uses NEXT_PUBLIC_SUBGRAPH_URL with no auth when SUBGRAPH_URL is unset: the local development path", async () => {
    const { readSubgraphEndpoint } = await import("@/lib/subgraph");
    const studio = "https://dev.example/query/1/ets/v0.1.2";
    expect(readSubgraphEndpoint({ NEXT_PUBLIC_SUBGRAPH_URL: studio, GRAPH_API_KEY: KEY })).toEqual({
      url: studio,
      apiKey: null,
      needsKey: false,
      publicUrl: studio,
    });
    expect(readSubgraphEndpoint({ SUBGRAPH_URL: "", GRAPH_API_KEY: KEY })).toEqual({
      url: DEV_URL,
      apiKey: null,
      needsKey: false,
      publicUrl: DEV_URL,
    });
  });

  it("shows no key, userinfo or query string when SUBGRAPH_URL was given one", async () => {
    const { publicSubgraphUrl, readSubgraphEndpoint } = await import("@/lib/subgraph");
    const inPath = `https://gateway.thegraph.com/api/${KEY}/deployments/id/QmX`;
    expect(publicSubgraphUrl(inPath, null)).toBe("https://gateway.thegraph.com/api/deployments/id/QmX");
    expect(publicSubgraphUrl(`https://user:${KEY}@host.example/a?api_key=${KEY}#${KEY}`, null)).toBe(
      "https://host.example/a",
    );
    expect(publicSubgraphUrl("https://host.example/odd-key-form/a", "odd-key-form")).toBe("https://host.example//a");
    expect(readSubgraphEndpoint({ SUBGRAPH_URL: inPath, GRAPH_API_KEY: KEY }).publicUrl).not.toContain(KEY);
  });

  it("drops userinfo however it is written, and shows nothing of a value that is not a URL", async () => {
    const { publicSubgraphUrl, UNPARSEABLE_SUBGRAPH_URL } = await import("@/lib/subgraph");
    expect(publicSubgraphUrl("https://user:p@ssw0rd@host.example/a", null)).toBe("https://host.example/a");
    expect(publicSubgraphUrl("https://user:p@ss:w0rd@host.example:8443/a/b?x=1#y", null)).toBe(
      "https://host.example:8443/a/b",
    );
    expect(publicSubgraphUrl(`https://${KEY}@host.example`, null)).toBe("https://host.example/");
    expect(publicSubgraphUrl(`not a url ${KEY}`, null)).toBe(UNPARSEABLE_SUBGRAPH_URL);
    expect(UNPARSEABLE_SUBGRAPH_URL).toBe("(not a URL)");
  });

  it.each(Object.entries(NOT_THE_GATEWAY))(
    "gives the key to no endpoint but the https gateway: %s",
    async (_name, url) => {
      const { readSubgraphEndpoint } = await import("@/lib/subgraph");
      const endpoint = readSubgraphEndpoint({ SUBGRAPH_URL: url, GRAPH_API_KEY: KEY });
      expect(endpoint.url).toBe(url);
      expect(endpoint.apiKey).toBeNull();
      expect(endpoint.needsKey).toBe(false);
      expect(endpoint.publicUrl).not.toContain(KEY);
    },
  );
});

describe("subgraph requests", () => {
  it("sends every read to SUBGRAPH_URL with the key as a bearer token, and never in the URL or body", async () => {
    useGateway();
    const fetchMock = stubFetch(okMeta);
    const requests = await loadRequests();
    for (const get of Object.values(requests)) await get();
    await callApiRoute();
    const subgraphCalls = fetchMock.mock.calls.filter(([, init]) => !String(init.body).includes("jsonrpc"));
    expect(subgraphCalls.length).toBeGreaterThanOrEqual(Object.keys(requests).length + 1);
    for (const [url, init] of subgraphCalls) {
      expect(url).toBe(GATEWAY);
      expect(init.headers).toEqual({ "Content-Type": "application/json", Authorization: `Bearer ${KEY}` });
      expect(String(init.body)).not.toContain(KEY);
    }
  });

  it("sends no Authorization header on the local development path, even with GRAPH_API_KEY set", async () => {
    vi.stubEnv("SUBGRAPH_URL", "");
    vi.stubEnv("NEXT_PUBLIC_SUBGRAPH_URL", "");
    vi.stubEnv("GRAPH_API_KEY", KEY);
    const fetchMock = stubFetch(okMeta);
    const requests = await loadRequests();
    await requests.about();
    const { query } = await import("@/lib/subgraph");
    await query("{ _meta { deployment } }");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    for (const [url, init] of fetchMock.mock.calls) {
      expect(url).toBe(DEV_URL);
      expect(init.headers).toEqual({ "Content-Type": "application/json" });
    }
  });

  it.each(Object.entries(NOT_THE_GATEWAY))(
    "sends no Authorization header and states no key sentence when SUBGRAPH_URL is %s",
    async (_name, url) => {
      vi.stubEnv("SUBGRAPH_URL", url);
      vi.stubEnv("GRAPH_API_KEY", KEY);
      const fetchMock = stubFetch(okMeta);
      const requests = await loadRequests();
      const pages = [await wire(await requests.about()), await wire(await requests.activityGraphql())];
      const { query } = await import("@/lib/subgraph");
      await query("{ _meta { deployment } }");
      const api = await callApiRoute();
      // The API route also reads the chain head over JSON-RPC; no request of either kind carries the key.
      for (const [, init] of fetchMock.mock.calls) expect(JSON.stringify(init)).not.toContain(KEY);
      const subgraphCalls = fetchMock.mock.calls.filter(([, init]) => !String(init.body).includes("jsonrpc"));
      expect(subgraphCalls).toHaveLength(4);
      for (const [sentTo, init] of subgraphCalls) {
        expect(sentTo).toBe(url);
        expect(init.headers).toEqual({ "Content-Type": "application/json" });
      }
      for (const page of pages) {
        expect(page).not.toContain(KEY);
        expect(page).not.toContain("needs an API key");
        expect(page).not.toContain("Authorization");
      }
      expect(api.body).toMatchObject({ apiKeyRequired: false });
      expect(JSON.stringify(api)).not.toContain(KEY);
    },
  );

  it("refuses redirects on every read", async () => {
    useGateway();
    const fetchMock = stubFetch(okMeta);
    const requests = await loadRequests();
    for (const get of Object.values(requests)) await get();
    await callApiRoute();
    const subgraphCalls = fetchMock.mock.calls.filter(([, init]) => !String(init.body).includes("jsonrpc"));
    for (const [, init] of subgraphCalls) expect(init.redirect).toBe("error");
  });

  it("answers subgraph_unavailable to a redirect, and never requests its target", async () => {
    const seen: { path: string; authorization: string | undefined; body: string }[] = [];
    const server = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => {
        body += chunk;
      });
      req.on("end", () => {
        seen.push({ path: req.url ?? "", authorization: req.headers.authorization, body });
        if (req.url === "/subgraph") res.writeHead(307, { Location: "/elsewhere" }).end();
        else res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ data: { _meta: META } }));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const { port } = server.address() as AddressInfo;
      vi.stubEnv("SUBGRAPH_URL", `http://127.0.0.1:${port}/subgraph`);
      vi.stubEnv("GRAPH_API_KEY", KEY);
      const requests = await loadRequests();
      for (const name of ["activity", "activityJson", "record", "sitemap"]) {
        const res = await requests[name]();
        expect(res.status, name).toBe(503);
        expect(await wire(res), name).toContain("subgraph_unavailable");
      }
      const { query } = await import("@/lib/subgraph");
      await expect(query("{ tags { id } }")).rejects.toThrow();
      expect((await callApiRoute()).status).toBe(503);
      expect(seen.length).toBe(6);
      for (const request of seen) {
        expect(request.path).toBe("/subgraph");
        expect(request.authorization).toBeUndefined();
      }
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});

describe("the key in error paths", () => {
  describe.each(Object.entries(FAILURES))("upstream answers %s", (_name, failure) => {
    /** `metaFirst` lets the `_meta`-only read succeed, so routes that read `_meta` first fail on their data read. */
    it.each([false, true])(
      "no route response, header or log line holds the key (meta read ok: %s)",
      async (metaFirst) => {
        useGateway();
        const logs = (["error", "warn", "log", "info"] as const).map((level) =>
          vi.spyOn(console, level).mockImplementation(() => {}),
        );
        const fetchMock = stubFetch((query) => (metaFirst && isMetaOnly(query) ? okMeta() : failure.upstream(query)));
        const requests = await loadRequests();
        for (const [name, get] of Object.entries(requests)) {
          const res = await get();
          const text = await wire(res);
          expect(text, name).not.toContain(KEY);
          // A list's GraphQL page reads `_meta` alone.
          const metaOnlyRoute = ALWAYS_200.has(name) || (metaFirst && /^(activity|target)Graphql$/.test(name));
          if (metaOnlyRoute) expect(res.status, name).toBe(200);
          else {
            expect(res.status, name).toBe(failure.status);
            expect(res.headers.get("cache-control"), name).toBe("no-store");
            expect(res.headers.get("retry-after"), name).toBe("30");
          }
        }
        const api = await callApiRoute();
        expect(JSON.stringify(api)).not.toContain(KEY);
        if (!metaFirst) {
          expect(api.status).toBe(failure.status);
          expect(api.headers["retry-after"]).toBe("30");
        }
        expect(fetchMock).toHaveBeenCalled();
        for (const spy of logs) expect(JSON.stringify(spy.mock.calls)).not.toContain(KEY);
      },
    );

    it("query() throws a message without the key or the upstream text", async () => {
      useGateway();
      stubFetch(failure.upstream);
      vi.resetModules();
      const { query, SubgraphRateLimitError } = await import("@/lib/subgraph");
      const error = await query("{ tags { id } }").then(
        () => null,
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(Error);
      if (failure.status === 429) expect(error).toBeInstanceOf(SubgraphRateLimitError);
      // A network error is the platform's own; every other message is Tagscan's fixed text.
      if (!String((error as Error).message).includes("ECONNREFUSED")) {
        expect(`${(error as Error).message} ${(error as Error).stack}`).not.toContain(KEY);
        expect((error as Error).message).toMatch(
          /^(Subgraph request failed: \d{3}|Subgraph response carried errors|.*JSON.*)$/,
        );
      }
    });
  });

  it("keeps the upstream Retry-After on a 429 when it is delta-seconds", async () => {
    useGateway();
    stubFetch(() => new Response("", { status: 429, headers: { "Retry-After": "120" } }));
    const requests = await loadRequests();
    for (const name of ["activity", "activityJson", "record", "tag", "user", "search", "sitemap"]) {
      const res = await requests[name]();
      expect(res.status, name).toBe(429);
      expect(res.headers.get("retry-after"), name).toBe("120");
    }
    const api = await callApiRoute();
    expect(api.status).toBe(429);
    expect(api.headers["retry-after"]).toBe("120");
    expect(api.body).toEqual({ error: "The subgraph is rate limiting Tagscan." });
  });
});

describe("what readers see with the gateway", () => {
  /** The public data endpoint for Base Sepolia (`apps/data-endpoint/SPEC.md`). */
  const DATA_ENDPOINT = "https://sepolia.data.ets.xyz/graphql";
  /** The sentence ets-zpdc.25 removed: no page states it. */
  const OLD_SENTENCE = "The endpoint needs an API key from The Graph.";
  const OWN_KEY =
    'Query the subgraph with your own The Graph API key, sent as <code translate="no">Authorization: Bearer</code>.';
  /** The layer below the data endpoint, which only /about names (and the noindex operator status page). */
  const LAYER_BELOW = ["gateway.thegraph.com", "QmVzYYJzDsEt9oBT", "The Graph", "SUBGRAPH_URL", "graph-node"];

  function stubHealthy() {
    return stubFetch((query) => {
      if (isMetaOnly(query)) return okMeta();
      const rows = answer(RECORDS, "timestamp", { first: 51, orderDirection: "desc", where: {} });
      return Response.json({ data: { taggingRecords: rows, _meta: META } });
    });
  }

  it("names the keyless data endpoint, and not the layer below, on pages, feeds and GraphQL pages", async () => {
    useGateway();
    stubHealthy();
    const requests = await loadRequests();
    const { endpointText } = await import("@/lib/plain/html");
    // Bodies only: JSON and Atom responses keep the ETS-Subgraph-Deployment identity header (§3).
    for (const name of ["activity", "activityAtom", "activityGraphql"]) {
      const text = await (await requests[name]()).text();
      expect(text, name).not.toContain(KEY);
      expect(text, name).not.toContain(OLD_SENTENCE);
      for (const term of LAYER_BELOW) expect(text, `${name}: ${term}`).not.toContain(term);
    }
    for (const name of ["activity", "activityGraphql", "about"]) {
      const text = await (await requests[name]()).text();
      expect(text, name).toContain(
        `<dt>GraphQL</dt><dd><code translate="no">${endpointText(DATA_ENDPOINT)}</code></dd>\n<dd>No API key. Queries only.</dd>\n<dt>Indexed to</dt>`,
      );
    }
  });

  it("states the gateway URL, the deployment, the own-key path and graph-node on /about", async () => {
    useGateway();
    stubHealthy();
    const requests = await loadRequests();
    const { endpointText, fullId } = await import("@/lib/plain/html");
    const shown = `<code translate="no">${endpointText(GATEWAY)}</code>`;
    const about = await wire(await requests.about());
    expect(about).not.toContain(KEY);
    expect(about).not.toContain(OLD_SENTENCE);
    expect(about).toContain(
      `<dt>GraphQL</dt><dd><code translate="no">${endpointText(DATA_ENDPOINT)}</code></dd>\n<dd>No API key. Queries only.</dd>\n<dd>Limit: 10 queries per minute per IP.</dd>\n<dt>Canonical origin</dt>`,
    );
    expect(about).toContain(
      `<h2>Other ways to read the same data</h2>\n<dl>\n<dt>Subgraph endpoint</dt><dd>${shown}</dd>\n<dd>${OWN_KEY}</dd>\n<dt>Subgraph deployment</dt><dd>${fullId(META.deployment)}</dd>\n<dt>Your own graph-node</dt><dd>Run graph-node with the open-source subgraph: `,
    );
    // Stated once, in that section; Sources does not repeat it.
    expect(about.split(shown)).toHaveLength(2);
    expect(about).not.toContain("<li>Subgraph endpoint:");
    const status = await (await requests.status()).text();
    expect(status).toContain(`<dt>Endpoint</dt><dd>${shown}</dd>\n<dt>API key</dt><dd>set</dd>`);
    expect(status).not.toContain('/graphql" rel="external"');
  });

  it("gives the GraphQL page the data endpoint, its terms and a curl with no key", async () => {
    useGateway();
    stubHealthy();
    const requests = await loadRequests();
    const html = await (await requests.activityGraphql()).text();
    expect(html).not.toContain(KEY);
    expect(html).toContain(
      `<h2>Endpoint</h2>\n<p><code translate="no">${DATA_ENDPOINT}</code></p>\n<p>No API key. Queries only.</p>\n<p>Limits: 10 queries per minute per IP; <code translate="no">first</code> at most 1000; `,
    );
    expect(html).not.toContain("Studio");
    expect(html).not.toContain("Authorization");
    expect(html).toContain(
      `<td><code translate="no">${DATA_ENDPOINT}</code></td>\n<td><code translate="no">apps/data-endpoint/SPEC.md</code></td>`,
    );
    expect(html).toContain(
      "curl -s -X POST -H &#39;Content-Type: application/json&#39; --data &#39;{&quot;query&quot;:",
    );
    expect(html).toContain(`&#39; &#39;${DATA_ENDPOINT}&#39;</code></pre>`);
  });

  it("passes the subgraph's JSON through unchanged", async () => {
    useGateway();
    stubHealthy();
    const requests = await loadRequests();
    const res = await requests.activityJson();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Object.keys(body)).toEqual(["data"]);
    expect(body.data._meta).toEqual(META);
  });

  it("reports the endpoint and that it needs a key from /api/internal/subgraph, never the key", async () => {
    useGateway();
    stubHealthy();
    vi.resetModules();
    const api = await callApiRoute();
    expect(api.status).toBe(200);
    expect(api.body).toMatchObject({
      currentBlock: META.block.number,
      hasIndexingErrors: false,
      subgraphUrl: GATEWAY,
      apiKeyRequired: true,
      deployment: META.deployment,
    });
    expect(api.body).not.toHaveProperty("playgroundUrl");
    expect(api.body).not.toHaveProperty("version");
    expect(JSON.stringify(api)).not.toContain(KEY);
  });

  it("shows no part of a key given in SUBGRAPH_URL's path, on any surface", async () => {
    // The gateway's key-in-URL form, with a second made-up key so that neither value may appear.
    const pathKey = "fedcba9876543210fedcba9876543210";
    const scrubbed = "https://gateway.thegraph.com/api/deployments/id/QmFake";
    vi.stubEnv("SUBGRAPH_URL", `https://gateway.thegraph.com/api/${pathKey}/deployments/id/QmFake`);
    vi.stubEnv("GRAPH_API_KEY", KEY);
    stubHealthy();
    const requests = await loadRequests();
    const { endpointText } = await import("@/lib/plain/html");
    for (const name of ["activity", "about", "activityGraphql", "recordGraphql", "targetGraphql", "status"]) {
      const text = await wire(await requests[name]());
      expect(text, name).not.toContain(pathKey);
      expect(text, name).not.toContain(KEY);
    }
    // Only /about and the status page show the subgraph endpoint, scrubbed.
    const shown = `<code translate="no">${endpointText(scrubbed)}</code>`;
    expect(await (await requests.about()).text()).toContain(`<dt>Subgraph endpoint</dt><dd>${shown}</dd>`);
    expect(await (await requests.status()).text()).toContain(`<dt>Endpoint</dt><dd>${shown}</dd>`);
    const api = await callApiRoute();
    expect(api.status).toBe(200);
    expect(api.body).toMatchObject({ subgraphUrl: scrubbed, apiKeyRequired: true });
    expect(JSON.stringify(api)).not.toContain(pathKey);
    expect(JSON.stringify(api)).not.toContain(KEY);
  });

  it("reports apiKeyRequired false on the local development path", async () => {
    vi.stubEnv("SUBGRAPH_URL", "");
    vi.stubEnv("NEXT_PUBLIC_SUBGRAPH_URL", "");
    stubHealthy();
    vi.resetModules();
    const api = await callApiRoute();
    expect(api.body).toMatchObject({ subgraphUrl: DEV_URL, apiKeyRequired: false });
  });
});
