// @vitest-environment node
/**
 * GET /search (PLAIN-HTML.md P6, §4, §10). The subgraph is stubbed at
 * `fetch`, keyed by each request's GraphQL operation, so the route runs its
 * real `_meta` read and the real `findMatches` queries.
 */
import { GET, POST } from "@/app/search/route";
import { MATCH_RULES, SEARCH_MAX_LENGTH, parseSearchQuery } from "@/lib/plain/search";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clientScripts } from "./helpers/plain-scripts";

const NOW = 1795903318;
const ADDRESS = "0x00000000000000000000000000000000000000aa";

const META = {
  deployment: "QmVzYYJzDsEt9oBTLirapZrkYX5HY6SZZNtQ2xP5wik5UF",
  hasIndexingErrors: false,
  block: {
    number: 64907247,
    hash: "0x5aa6a89b3d44297c695061c8e5f9bb1cd9f995d9a71bc5b53380926289bcbefb",
    timestamp: NOW - 4,
  },
};

type Data = Record<string, unknown>;

/** Default subgraph answers: nothing matches. Tests override per operation. */
const EMPTY: Record<string, Data> = {
  ResolveId: { tag: null, taggingRecord: null, target: null },
  Resolve: { channel: null, user: null },
  TargetByUri: { exact: [], partial: [] },
  Channels: { channels: [] },
  ResolveTag: { tags: [] },
  SearchTargets: { targetDataObservationSearch: [], targetSearch: [] },
};

function stubSubgraph(overrides: Record<string, Data | Error | (() => Response)> = {}) {
  const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
    const { query } = JSON.parse(String(init.body)) as { query: string };
    if (query.includes("_meta")) return Response.json({ data: { _meta: META } });
    const op = /query\s+(\w+)/.exec(query)?.[1] ?? "";
    const answer = overrides[op] ?? EMPTY[op];
    if (answer instanceof Error) throw answer;
    if (typeof answer === "function") return answer();
    if (!answer) throw new Error(`unexpected operation ${op}`);
    return Response.json({ data: answer });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const search = (qs: string, headers: Record<string, string> = {}) =>
  GET(new Request(`http://localhost/search${qs}`, { headers }));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW * 1000);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("exact match: 303 to the entity page", () => {
  it.each([
    [
      "a tag id",
      "?q=7",
      {
        ResolveId: {
          tag: { id: "7", displayVersion: "#x", status: "REGISTERED", coinAddress: null },
          taggingRecord: null,
          target: null,
        },
      },
      "/tags/7",
    ],
    [
      "an address (mixed case, lowercased)",
      `?q=${ADDRESS.replace("aa", "AA")}`,
      { Resolve: { channel: null, user: { id: ADDRESS } } },
      `/users/${ADDRESS}`,
    ],
    [
      "an exact URI",
      "?q=https%3A%2F%2Fexample.com%2Fx",
      { TargetByUri: { exact: [{ id: "77", targetURI: "https://example.com/x" }], partial: [] } },
      "/targets/77",
    ],
    [
      "a channel name with a form-encoded space",
      "?q=My+Channel",
      { Channels: { channels: [{ id: "0xc", name: "my channel" }] } },
      "/channels/0xc",
    ],
    [
      "a tag machine name with #",
      "?q=%23Launch",
      { ResolveTag: { tags: [{ id: "9", displayVersion: "#Launch", status: "REGISTERED", coinAddress: null }] } },
      "/tags/9",
    ],
    [
      "a single fulltext hit",
      "?q=roadmap",
      {
        SearchTargets: {
          targetDataObservationSearch: [{ id: "o", title: "Roadmap", target: { id: "5", targetURI: "u" } }],
          targetSearch: [{ id: "5", targetURI: "u" }],
        },
      },
      "/targets/5",
    ],
  ])("redirects %s", async (_label, qs, overrides, path) => {
    stubSubgraph(overrides);
    const res = await search(qs);
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`https://sepolia.scan.ets.xyz${path}`);
    expect(await res.text()).toBe("");
  });

  it("carries the ok Cache-Control and no robots header on a 303", async () => {
    stubSubgraph({ ResolveId: { tag: null, taggingRecord: { id: "3" }, target: null } });
    const res = await search("?q=3");
    expect(res.status).toBe(303);
    expect(res.headers.get("cache-control")).toBe("public, max-age=0, s-maxage=15, stale-while-revalidate=60");
    expect(res.headers.get("x-robots-tag")).toBeNull();
  });

  it("ignores other query parameters", async () => {
    stubSubgraph({ ResolveId: { tag: null, taggingRecord: { id: "3" }, target: null } });
    const res = await search("?utm=x&q=3&sort=a");
    expect(res.headers.get("location")).toBe("https://sepolia.scan.ets.xyz/records/3");
  });
});

describe("two or more matches: a list of candidate links", () => {
  it("lists every entity sharing a decimal id", async () => {
    stubSubgraph({
      ResolveId: {
        tag: { id: "1", displayVersion: "#one", status: "REGISTERED", coinAddress: null },
        taggingRecord: { id: "1" },
        target: { id: "1", targetURI: "https://example.com/a?b=c" },
      },
    });
    const res = await search("?q=1");
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(res.headers.get("x-robots-tag")).toBe("noindex, follow");
    expect(res.headers.get("etag")).toMatch(/^W\/"b64907247-/);
    expect(html).toContain("<dt>Matched by</dt><dd>Id</dd>");
    expect(html).toContain("<dt>Matches</dt><dd>3</dd>");
    expect(html).toContain(
      '<li>Tag <a href="https://sepolia.scan.ets.xyz/tags/1" translate="no"><bdi dir="auto">#one</bdi></a></li>',
    );
    expect(html).toContain('<li>Record <a href="https://sepolia.scan.ets.xyz/records/1" translate="no">1</a></li>');
    expect(html).toContain(
      '<li>Target <a href="https://sepolia.scan.ets.xyz/targets/1"><bdi dir="auto" translate="no">https:/<wbr>/<wbr>example.com/<wbr>a?<wbr>b=<wbr>c</bdi></a></li>',
    );
    expect(html).not.toContain('<link rel="canonical"');
    expect(clientScripts(html)).toEqual([]);
  });

  it("lists the channel and the user at one address", async () => {
    stubSubgraph({ Resolve: { channel: { id: ADDRESS, name: "Chan" }, user: { id: ADDRESS } } });
    const html = await (await search(`?q=${ADDRESS}`)).text();
    expect(html).toContain("<dt>Matched by</dt><dd>Address</dd>");
    expect(html).toContain(
      `<li>Channel <a href="https://sepolia.scan.ets.xyz/channels/${ADDRESS}" translate="no"><bdi dir="auto">Chan</bdi></a></li>`,
    );
    expect(html).toContain(`<li>User <a href="https://sepolia.scan.ets.xyz/users/${ADDRESS}">`);
  });

  it("lists substring URI matches when none is exact", async () => {
    stubSubgraph({
      TargetByUri: {
        exact: [],
        partial: [
          { id: "10", targetURI: "https://example.com/a" },
          { id: "11", targetURI: "https://example.com/b" },
        ],
      },
    });
    const html = await (await search("?q=example.com")).text();
    expect(html).toContain("<dt>Matched by</dt><dd>Target URI, substring</dd>");
    expect(html).toContain("<dt>Matches</dt><dd>2</dd>");
  });

  it("lists a channel and a tag that share a name", async () => {
    stubSubgraph({
      Channels: { channels: [{ id: "0xc", name: "Launch" }] },
      ResolveTag: { tags: [{ id: "9", displayVersion: "#launch", status: "REGISTERED", coinAddress: null }] },
    });
    const html = await (await search("?q=launch")).text();
    expect(html).toContain("<dt>Matched by</dt><dd>Channel or tag name</dd>");
    expect(html).toContain('<li>Channel <a href="https://sepolia.scan.ets.xyz/channels/0xc"');
    expect(html).toContain('<li>Tag <a href="https://sepolia.scan.ets.xyz/tags/9"');
  });

  it("lists distinct fulltext targets, observation hits first", async () => {
    stubSubgraph({
      SearchTargets: {
        targetDataObservationSearch: [
          { id: "o1", title: "A", target: { id: "21", targetURI: "u21" } },
          { id: "o2", title: "B", target: { id: "21", targetURI: "u21" } },
        ],
        targetSearch: [{ id: "22", targetURI: "u22" }],
      },
    });
    const html = await (await search("?q=roadmap+notes")).text();
    expect(html).toContain("<dt>Matched by</dt><dd>Fulltext</dd>");
    expect(html).toContain("<dt>Matches</dt><dd>2</dd>");
    expect(html.indexOf("/targets/21")).toBeLessThan(html.indexOf("/targets/22"));
  });
});

describe("truncation: limit + 1 hits read per source", () => {
  const target = (id: number) => ({ id: String(id), targetURI: `https://example.com/${id}` });
  const obs = (id: number, t: number) => ({ id: `o${id}`, title: null, target: target(t) });

  it("lists, not redirects, when 11 observation hits all land on one target", async () => {
    const fetchMock = stubSubgraph({
      SearchTargets: {
        targetDataObservationSearch: Array.from({ length: 11 }, (_, i) => obs(i, 5)),
        targetSearch: [],
      },
    });
    const res = await search("?q=roadmap");
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(html).toContain('<dt>Matches</dt><dd><data value="1+">at least 1</data> (1 shown)</dd>');
    expect(html.match(/<li>/g)).toHaveLength(1);
    const body = JSON.parse(String(fetchMock.mock.calls.at(-1)?.[1]?.body));
    expect(body.variables.first).toBe(11);
  });

  it("shows 10 distinct targets of more than 10, deduped across both fulltext sources", async () => {
    stubSubgraph({
      SearchTargets: {
        targetDataObservationSearch: [obs(1, 1), obs(2, 1), obs(3, 2)],
        targetSearch: Array.from({ length: 11 }, (_, i) => target(i + 1)),
      },
    });
    const html = await (await search("?q=roadmap")).text();
    expect(html).toContain('<dt>Matches</dt><dd><data value="11+">more than 10</data> (first 10 shown)</dd>');
    expect(html.match(/<li>/g)).toHaveLength(10);
    expect(html.match(/\/targets\/1"/g)).toHaveLength(1);
  });

  it("states more than 10 substring URI matches", async () => {
    stubSubgraph({ TargetByUri: { exact: [], partial: Array.from({ length: 11 }, (_, i) => target(i)) } });
    const html = await (await search("?q=example.com")).text();
    expect(html).toContain('<data value="11+">more than 10</data> (first 10 shown)');
    expect(html.match(/<li>/g)).toHaveLength(10);
  });

  it("counts a complete list exactly", async () => {
    stubSubgraph({ TargetByUri: { exact: [], partial: Array.from({ length: 10 }, (_, i) => target(i)) } });
    const html = await (await search("?q=example.com")).text();
    expect(html).toContain("<dt>Matches</dt><dd>10</dd>");
  });
});

describe("nav resolveSearch request sequence (unchanged from main)", () => {
  async function navRequests(q: string, overrides: Record<string, Data | Error> = {}) {
    const fetchMock = stubSubgraph(overrides);
    const { resolveSearch } = await import("@/lib/search");
    const result = await resolveSearch(q);
    const ops = fetchMock.mock.calls.map(([, init]) => /query\s+(\w+)/.exec(JSON.parse(String(init.body)).query)?.[1]);
    return { result, ops };
  }
  const channel = { Channels: { channels: [{ id: "0xc", name: "ETSChannel" }] } };
  const tag = { ResolveTag: { tags: [{ id: "9", displayVersion: "#x", status: "REGISTERED", coinAddress: null }] } };

  it.each([
    ["digits", "42", {}, []],
    ["an address", ADDRESS, { Resolve: { channel: null, user: { id: ADDRESS } } }, ["Resolve"]],
    ["a scheme URI", "https://x.example/a", {}, ["TargetByUri"]],
    [
      "a bare host hit",
      "x.example",
      { TargetByUri: { exact: [{ id: "1", targetURI: "u" }], partial: [] } },
      ["TargetByUri"],
    ],
    [
      "a bare host that is a channel name",
      "etschannel.x",
      { Channels: { channels: [{ id: "0xc", name: "etschannel.x" }] } },
      ["TargetByUri", "Channels"],
    ],
    ["a channel name", "etschannel", channel, ["Channels"]],
    ["a tag name", "x", tag, ["Channels", "ResolveTag"]],
    ["fulltext", "roadmap notes", {}, ["Channels", "ResolveTag", "SearchTargets"]],
    ["a bare host miss", "vitalik.eth", {}, ["TargetByUri", "Channels", "ResolveTag", "SearchTargets"]],
  ])("%s sends %j", async (_label, q, overrides, expected) => {
    expect((await navRequests(q, overrides)).ops).toEqual(expected);
  });

  it("keeps a channel match when the tag query would fail", async () => {
    const { result, ops } = await navRequests("ETSChannel", { ...channel, ResolveTag: new Error("boom") });
    expect(result).toEqual({ href: "/channels/0xc" });
    expect(ops).toEqual(["Channels"]);
  });
});

describe("no match: 200 stating it", () => {
  it("states the query, 0 matches and No match", async () => {
    stubSubgraph();
    const res = await search("?q=nothing+here");
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(res.headers.get("x-robots-tag")).toBe("noindex, follow");
    expect(html).toContain('<dt>Query</dt><dd><code translate="no"><bdi dir="auto">nothing here</bdi></code></dd>');
    expect(html).toContain("<dt>Matches</dt><dd>0</dd>");
    expect(html).toContain("<p>No match.</p>");
    expect(html).not.toContain("Matched by");
    expect(html).toContain(MATCH_RULES);
    expect(html).toContain("<search>");
  });

  it("answers 304 to a matching If-None-Match, keeping the search robots header", async () => {
    stubSubgraph();
    const ok = await search("?q=nothing");
    const res = await search("?q=nothing", { "If-None-Match": ok.headers.get("etag")! });
    expect(res.status).toBe(304);
    expect(res.headers.get("x-robots-tag")).toBe("noindex, follow");
  });
});

describe("escaping", () => {
  it("escapes q in the page", async () => {
    stubSubgraph();
    const html = await (await search(`?q=${encodeURIComponent("<script>alert(\"x\")</script> & 'y'")}`)).text();
    expect(html).toContain("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;y&#39;");
    expect(html).not.toContain("<script>alert");
    expect(clientScripts(html)).toEqual([]);
  });

  it("escapes subgraph-supplied labels", async () => {
    stubSubgraph({
      ResolveId: {
        tag: { id: "1", displayVersion: "<b>t</b>", status: "REGISTERED", coinAddress: null },
        taggingRecord: { id: "1" },
        target: null,
      },
    });
    const html = await (await search("?q=1")).text();
    expect(html).toContain("&lt;b&gt;t&lt;/b&gt;");
    expect(html).not.toContain("<b>t</b>");
  });
});

describe("400 invalid_input", () => {
  it.each([
    ["no q", "", "No q parameter."],
    ["q without a value", "?q", "q is empty."],
    ["an empty q", "?q=", "q is empty."],
    ["a whitespace-only q", "?q=+%20+", "q is empty."],
    ["a repeated q", "?q=a&q=b", "q is given more than once."],
    [
      "a q over the limit",
      `?q=${"a".repeat(SEARCH_MAX_LENGTH + 1)}`,
      `q is longer than ${SEARCH_MAX_LENGTH} characters.`,
    ],
    ["a control character", "?q=a%00b", "q contains a control character."],
    ["a C1 control character", "?q=a%C2%85b", "q contains a control character."],
    ["DEL", "?q=a%7Fb", "q contains a control character."],
    [
      "513 emoji",
      `?q=${encodeURIComponent("😀".repeat(SEARCH_MAX_LENGTH + 1))}`,
      `q is longer than ${SEARCH_MAX_LENGTH} characters.`,
    ],
    ["bad percent-encoding", "?q=%E0%A4%A", "q is not valid percent-encoded UTF-8."],
  ])("answers 400 to %s without reading the subgraph", async (_label, qs, message) => {
    const fetchMock = stubSubgraph();
    const res = await search(qs);
    const html = await res.text();
    expect(res.status).toBe(400);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(html).toContain("<h1>400 Bad request</h1>");
    expect(html).toContain(`<p>${message}</p>`);
    expect(html).toContain('<code translate="no">invalid_input</code>');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("accepts a q at the limit, counted in characters", async () => {
    expect(parseSearchQuery(new URL(`http://x/?q=${encodeURIComponent("é".repeat(SEARCH_MAX_LENGTH))}`)).kind).toBe(
      "ok",
    );
    expect(parseSearchQuery(new URL(`http://x/?q=${encodeURIComponent("😀".repeat(SEARCH_MAX_LENGTH))}`)).kind).toBe(
      "ok",
    );
  });

  it("trims before checking for control characters", () => {
    expect(parseSearchQuery(new URL("http://x/?q=%09%0Aabc%0D%0A"))).toEqual({ kind: "ok", q: "abc" });
  });
});

describe("upstream failure", () => {
  it("answers 503 subgraph_unavailable when a search query fails", async () => {
    stubSubgraph({ Resolve: new Error("ECONNREFUSED") });
    const res = await search(`?q=${ADDRESS}`);
    expect(res.status).toBe(503);
    expect(res.headers.get("retry-after")).toBe("30");
    const html = await res.text();
    expect(html).toContain('<code translate="no">subgraph_unavailable</code>');
    expect(html).toContain("<dt>Indexed to</dt><dd>block 64907247 at");
  });

  it("answers 429 with the upstream Retry-After when a search query is rate limited", async () => {
    stubSubgraph({ Resolve: () => new Response("slow down", { status: 429, headers: { "Retry-After": "12" } }) });
    const res = await search(`?q=${ADDRESS}`);
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("12");
    const html = await res.text();
    expect(html).toContain('<code translate="no">rate_limited</code>');
    // _meta was read before the search query: the page states the indexed block, not unknown.
    expect(html).toContain("<dt>Indexed to</dt><dd>block 64907247 at");
    expect(html).not.toContain("<dt>Indexed to</dt><dd>unknown</dd>");
  });

  it("keeps the nav's failure message on a rate-limited search query", async () => {
    stubSubgraph({ Resolve: () => new Response("slow down", { status: 429 }) });
    const { resolveSearch } = await import("@/lib/search");
    expect(await resolveSearch(ADDRESS)).toEqual({ error: "Search failed — check the subgraph connection." });
  });

  it("answers 405 to POST", () => {
    expect(POST().status).toBe(405);
  });
});
