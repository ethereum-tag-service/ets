// @vitest-environment node
/**
 * List views (PLAIN-HTML.md §8): Table, JSON pass-through, GraphQL page and
 * Atom on /activity, cursor pagination (§8.5) against an in-memory
 * subgraph, and the §10 errors of machine views.
 */
import { GET as atomGET, POST as atomPOST } from "@/app/activity.atom/route";
import { GET as jsonGET, POST as jsonPOST } from "@/app/activity.json/route";
import { GET as graphqlGET } from "@/app/activity/graphql/route";
import { GET as tableGET } from "@/app/activity/route";
import { listVariables, parsePageRequest, resolvePage } from "@/lib/plain/cursor";
import { FEEDBACK_URL, scanUrl } from "@/lib/plain/http";
import { ACTIVITY_QUERY } from "@/lib/plain/queries";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { META, NOW, activityRecords, answer, stubListSubgraph } from "./helpers/plain-list-subgraph";
import { clientScripts } from "./helpers/plain-scripts";

const RECORDS = activityRecords(130);
/** List order: timestamp desc, then id desc in string order. */
const LIST_ORDER = answer(RECORDS, "timestamp", { first: 1000, orderDirection: "desc", where: {} }).map((r) => r.id);

const req = (query = "", headers: Record<string, string> = {}) =>
  new Request(`http://localhost/activity${query}`, { headers });

/** Record ids in table rows, in document order. */
function tableIds(html: string): string[] {
  return [...html.matchAll(/<th scope="row"><a href="[^"]*\/records\/(\d+)"/g)].map((m) => m[1]);
}

function atomIds(xml: string): string[] {
  return [...xml.matchAll(/<entry>\s*<id>[^<]*\/records\/(\d+)<\/id>/g)].map((m) => m[1]);
}

function links(header: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of (header ?? "").matchAll(/<([^>]+)>; rel="([^"]+)"/g)) out[m[2]] = m[1];
  return out;
}

function atomLink(xml: string, rel: string): string | null {
  return new RegExp(`<link rel="${rel}"[^>]* href="([^"]+)"/>`).exec(xml)?.[1].replace(/&amp;/g, "&") ?? null;
}

const queryOf = (url: string) => new URL(url).search;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW * 1000);
  stubListSubgraph(RECORDS, "taggingRecords", "timestamp");
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("cursor parsing (§8.5)", () => {
  it.each([
    ["before=abc"],
    ["before=1:"],
    ["before=:1"],
    ["before=01:1"],
    ["before=1:01"],
    ["before=1:2:3"],
    ["before=1:0xfa8a61d4d5fa9743e640a21ba95c4913ff2a2b18"],
    ["before=1:2&after=1:2"],
    ["before=1:2&before=1:3"],
    ["after="],
  ])("rejects %s", (query) => {
    expect(parsePageRequest(new URLSearchParams(query), "decimal")).toBeNull();
  });

  it("accepts address ids for address lists, lowercase only", () => {
    const a = "0xfa8a61d4d5fa9743e640a21ba95c4913ff2a2b18";
    expect(parsePageRequest(new URLSearchParams(`after=5:${a}`), "address")).toEqual({
      kind: "after",
      cursor: { sortValue: "5", id: a },
    });
    expect(parsePageRequest(new URLSearchParams(`after=5:${a.toUpperCase()}`), "address")).toBeNull();
  });

  it("ignores other parameters", () => {
    expect(parsePageRequest(new URLSearchParams("sort=cost:asc&utm=x"), "decimal")).toEqual({ kind: "first" });
  });

  it("builds the §8.5 variables, nesting the cursor inside a scope filter", () => {
    const before = { kind: "before", cursor: { sortValue: "10", id: "7" } } as const;
    expect(listVariables({ kind: "first" }, "timestamp")).toEqual({ first: 50, orderDirection: "desc", where: {} });
    expect(listVariables(before, "timestamp")).toEqual({
      first: 50,
      orderDirection: "desc",
      where: { or: [{ timestamp_lt: "10" }, { timestamp: "10", id_lt: "7" }] },
    });
    expect(listVariables({ kind: "after", cursor: before.cursor }, "timestamp", { tags_: { id: "1" } })).toEqual({
      first: 51,
      orderDirection: "asc",
      where: { and: [{ tags_: { id: "1" } }, { or: [{ timestamp_gt: "10" }, { timestamp: "10", id_gt: "7" }] }] },
    });
  });

  it("pages an entity-scoped list across ties with no gap or duplicate", () => {
    const scoped = RECORDS.map((r, i) => ({ ...r, scope: String(i % 2) }));
    const scope = { scope: "1" };
    const expected = answer(scoped, "timestamp", { first: 1000, orderDirection: "desc", where: scope }).map(
      (r) => r.id,
    );
    const seen: string[] = [];
    let page = parsePageRequest(new URLSearchParams(), "decimal");
    for (let n = 0; n < 5 && page; n++) {
      const rows = answer(scoped, "timestamp", listVariables(page, "timestamp", scope));
      const resolved = resolvePage(page, rows, "timestamp");
      if (resolved.kind !== "page") throw new Error("unexpected redirect");
      seen.push(...resolved.rows.map((r) => r.id));
      if (resolved.cursors.isLastPage) break;
      page = parsePageRequest(new URLSearchParams(`before=${resolved.cursors.lastCursor}`), "decimal");
    }
    expect(seen).toEqual(expected);
  });
});

describe("cursor paging across timestamp ties", () => {
  it("fixture: ties straddle page boundaries and ids are unique", () => {
    expect(new Set(LIST_ORDER).size).toBe(130);
    const ts = (id: string) => RECORDS.find((r) => r.id === id)?.timestamp;
    expect(ts(LIST_ORDER[49])).toBe(ts(LIST_ORDER[50]));
    expect(ts(LIST_ORDER[99])).toBe(ts(LIST_ORDER[100]));
  });

  it("walks forward through JSON Link rel=next and back through Atom rel=previous", async () => {
    const forward: string[] = [];
    let url: string | null = scanUrl("/activity.json");
    let lastPage = "";
    while (url) {
      const res = await jsonGET(new Request(url));
      expect(res.status).toBe(200);
      const body = await res.json();
      forward.push(...body.data.taggingRecords.map((r: { id: string }) => r.id));
      lastPage = url;
      url = links(res.headers.get("link")).next ?? null;
    }
    expect(forward).toEqual(LIST_ORDER);

    const pages: string[][] = [];
    let atomUrl: string | null = scanUrl(`/activity.atom${queryOf(lastPage)}`);
    while (atomUrl) {
      const res = await atomGET(new Request(atomUrl));
      if (res.status === 307) {
        expect(res.headers.get("location")).toBe("/activity.atom");
        atomUrl = scanUrl("/activity.atom");
        continue;
      }
      const xml = await res.text();
      pages.unshift(atomIds(xml));
      atomUrl = atomLink(xml, "previous");
    }
    expect(pages.flat()).toEqual(LIST_ORDER);
  });

  it("an after page shows the same rows in HTML and Atom, and the JSON holds 51 ascending rows", async () => {
    const cursor = `${RECORDS.find((r) => r.id === LIST_ORDER[110])?.timestamp}:${LIST_ORDER[110]}`;
    const html = await (await tableGET(req(`?after=${cursor}`))).text();
    const xml = await (await atomGET(req(`?after=${cursor}`))).text();
    const json = await (await jsonGET(req(`?after=${cursor}`))).json();
    expect(tableIds(html)).toEqual(LIST_ORDER.slice(60, 110));
    expect(atomIds(xml)).toEqual(LIST_ORDER.slice(60, 110));
    expect(json.data.taggingRecords.map((r: { id: string }) => r.id)).toEqual(LIST_ORDER.slice(59, 110).reverse());
  });
});

describe("GET /activity (Table)", () => {
  it("renders the first page with views line, JSON-LD, head links and no client script", async () => {
    const res = await tableGET(req());
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(clientScripts(html)).toEqual([]);
    expect(html).toContain(`<link rel="canonical" href="${scanUrl("/activity")}">`);
    // §5.5: the title and description are the M12 Dataset's name and description.
    expect(html).toContain(`<title>ETS tagging records, Base Sepolia - Tagscan</title>
<meta name="description" content="Tagging records from the Ethereum Tag Service on Base Sepolia (chain 84532), as indexed by the ETS subgraph: who tagged which target, with which tags, through which channel.">`);
    expect(html).toContain(
      `<link rel="alternate" type="application/json" href="${scanUrl("/activity.json")}" title="Tagging records as JSON">`,
    );
    expect(html).toContain(
      `<p>View: <a href="${scanUrl("/activity")}" aria-current="page">Table</a> | <a href="${scanUrl("/activity.json")}">JSON</a> | <a href="${scanUrl("/activity/graphql")}">GraphQL</a> | <a href="${scanUrl("/activity.atom")}">Atom</a></p>`,
    );
    expect(html).toContain('<table class="records" tabindex="0">\n<caption>Tagging records, newest first</caption>');
    expect(html).toContain(`<link rel="next" href="${scanUrl("/activity")}?before=`);
    expect(html).not.toContain('rel="prev"');
    expect(html).toContain(`<a href="${scanUrl("/activity")}" aria-current="page">Activity</a>`);
    expect(tableIds(html)).toEqual(LIST_ORDER.slice(0, 50));

    const ld = /<script type="application\/ld\+json">\n([\s\S]*?)\n<\/script>/.exec(html)?.[1] ?? "";
    const dataset = JSON.parse(ld);
    expect(dataset).toMatchObject({
      "@context": "https://schema.org",
      "@type": "Dataset",
      name: "ETS tagging records, Base Sepolia",
      url: scanUrl("/activity"),
      dateModified: new Date(META.block.timestamp * 1000).toISOString().replace(".000", ""),
      distribution: [
        { "@type": "DataDownload", encodingFormat: "application/json", contentUrl: scanUrl("/activity.json") },
        { "@type": "DataDownload", encodingFormat: "application/atom+xml", contentUrl: scanUrl("/activity.atom") },
      ],
    });
  });

  it("a before page is canonical with its cursor, carries it on every view link, and has no JSON-LD", async () => {
    const q = `?before=${RECORDS.find((r) => r.id === LIST_ORDER[49])?.timestamp}:${LIST_ORDER[49]}`;
    const html = await (await tableGET(req(q))).text();
    expect(html).toContain(`<link rel="canonical" href="${scanUrl("/activity")}${q}">`);
    expect(html).toContain(`<a href="${scanUrl("/activity.json")}${q}">JSON</a>`);
    expect(html).toContain(`<link rel="alternate" type="application/atom+xml" href="${scanUrl("/activity.atom")}${q}"`);
    expect(html).not.toContain("application/ld+json");
    expect(html).toContain(`<a href="${scanUrl("/activity")}">First</a>`);
    expect(html).toContain('rel="prev">Previous 50</a>');
    expect(tableIds(html)).toEqual(LIST_ORDER.slice(50, 100));
  });

  it("an after page has no canonical and is noindex, follow", async () => {
    const q = `?after=${RECORDS.find((r) => r.id === LIST_ORDER[120])?.timestamp}:${LIST_ORDER[120]}`;
    const res = await tableGET(req(q));
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).not.toContain('rel="canonical"');
    // §5.5: the description block stays, without og:url.
    expect(html).toContain('<meta property="og:title" content="ETS tagging records, Base Sepolia - Tagscan">');
    expect(html).not.toContain("og:url");
    expect(res.headers.get("x-robots-tag")).toBe("noindex, follow");
  });

  it("a well-formed before cursor past the end answers 200 with an empty table and a First link", async () => {
    const res = await tableGET(req("?before=1:1"));
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(html).toContain("<caption>No records</caption>");
    expect(html).toContain(`<a href="${scanUrl("/activity")}">First</a>`);
    expect(html).not.toContain('rel="next"');
  });

  it("answers 400 invalid_cursor in HTML without reading the subgraph", async () => {
    const fetchMock = stubListSubgraph(RECORDS, "taggingRecords", "timestamp");
    const res = await tableGET(req("?before=nope"));
    expect(res.status).toBe(400);
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(await res.text()).toContain('<code translate="no">invalid_cursor</code>');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("answers 307 to the bare URL when an after cursor reaches the first page", async () => {
    const q = `?after=${RECORDS.find((r) => r.id === LIST_ORDER[30])?.timestamp}:${LIST_ORDER[30]}`;
    const res = await tableGET(req(q));
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("/activity");
  });
});

describe("GET /activity.json", () => {
  it("passes the subgraph response through with ETS headers and Link continuation", async () => {
    const res = await jsonGET(req());
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/json");
    expect(res.headers.get("ets-chain-id")).toBe("84532");
    expect(res.headers.get("ets-network")).toBe("Base Sepolia");
    expect(res.headers.get("ets-subgraph-deployment")).toBe(META.deployment);
    expect(res.headers.get("ets-indexed-block")).toBe(String(META.block.number));
    const l = links(res.headers.get("link"));
    expect(l.describedby).toBe(scanUrl("/activity/graphql"));
    expect(l.next).toMatch(new RegExp(`^${scanUrl("/activity.json")}\\?before=\\d+:\\d+$`));
    expect(l.prev).toBeUndefined();
    expect(l.first).toBeUndefined();
    const expected = {
      data: {
        taggingRecords: answer(RECORDS, "timestamp", { first: 50, orderDirection: "desc", where: {} }),
        _meta: META,
      },
    };
    expect(await res.text()).toBe(JSON.stringify(expected));
  });

  it("sends the declared query as its one subgraph request", async () => {
    const fetchMock = stubListSubgraph(RECORDS, "taggingRecords", "timestamp");
    await jsonGET(req());
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const sent = JSON.parse(String(fetchMock.mock.calls[0][1].body));
    expect(sent).toEqual({ query: ACTIVITY_QUERY, variables: { first: 50, orderDirection: "desc", where: {} } });
  });

  it("a cursor page links next, prev, first and describedby with the cursor", async () => {
    const q = `?before=${RECORDS.find((r) => r.id === LIST_ORDER[49])?.timestamp}:${LIST_ORDER[49]}`;
    const l = links((await jsonGET(req(q))).headers.get("link"));
    expect(l.first).toBe(scanUrl("/activity.json"));
    expect(l.prev).toMatch(/\/activity\.json\?after=/);
    expect(l.describedby).toBe(`${scanUrl("/activity/graphql")}${q}`);
  });

  it("answers 400 invalid_cursor as JSON with ETS headers and describedby", async () => {
    const res = await jsonGET(req("?before=1:2&after=1:2"));
    expect(res.status).toBe(400);
    expect(res.headers.get("content-type")).toBe("application/json");
    expect(res.headers.get("ets-chain-id")).toBe("84532");
    expect(links(res.headers.get("link")).describedby).toBe(scanUrl("/activity/graphql"));
    expect((await res.json()).error).toMatchObject({ status: 400, code: "invalid_cursor", indexedBlock: null });
  });

  it("answers 503 subgraph_unavailable when the body carries errors beside data", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ data: { taggingRecords: [], _meta: META }, errors: [{ message: "x" }] })),
    );
    const res = await jsonGET(req());
    expect(res.status).toBe(503);
    expect(res.headers.get("content-type")).toBe("application/json");
    expect(res.headers.get("retry-after")).toBe("30");
    expect(res.headers.get("ets-chain-id")).toBe("84532");
    expect(links(res.headers.get("link")).describedby).toBe(scanUrl("/activity/graphql"));
    expect((await res.json()).error.code).toBe("subgraph_unavailable");
  });

  it("answers 307 to /activity.json for a short after result", async () => {
    const res = await jsonGET(req(`?after=${RECORDS.find((r) => r.id === LIST_ORDER[5])?.timestamp}:${LIST_ORDER[5]}`));
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("/activity.json");
  });
});

describe.each([
  [".json", jsonGET, jsonPOST],
  [".atom", atomGET, atomPOST],
])("304 and 405 on /activity%s", (_suffix, get, post) => {
  it("a 304 on a cursor page repeats every header of the 200, Link included", async () => {
    const q = `?before=${RECORDS.find((r) => r.id === LIST_ORDER[49])?.timestamp}:${LIST_ORDER[49]}`;
    const ok = await get(req(q));
    const res = await get(req(q, { "If-None-Match": ok.headers.get("etag") as string }));
    expect(res.status).toBe(304);
    expect(await res.text()).toBe("");
    const without = (h: Headers) => [...h].filter(([name]) => name !== "content-type");
    expect(without(res.headers)).toEqual(without(ok.headers));
    expect(res.headers.get("link")).toBe(ok.headers.get("link"));
    expect(links(res.headers.get("link")).describedby).toBe(`${scanUrl("/activity/graphql")}${q}`);
  });

  it("answers 405 as JSON with identity headers and describedby", async () => {
    const res = post();
    expect(res.status).toBe(405);
    expect(res.headers.get("content-type")).toBe("application/json");
    expect(res.headers.get("allow")).toBe("GET, HEAD");
    expect(res.headers.get("ets-chain-id")).toBe("84532");
    expect(links(res.headers.get("link")).describedby).toBe(scanUrl("/activity/graphql"));
    expect((await res.json()).error.code).toBe("method_not_allowed");
  });
});

describe("GET /activity.atom", () => {
  it("serves an Atom feed of the HTML page's rows with paging links and identity headers", async () => {
    const res = await atomGET(req());
    const xml = await res.text();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/atom+xml");
    expect(res.headers.get("ets-subgraph-deployment")).toBe(META.deployment);
    expect(links(res.headers.get("link")).describedby).toBe(scanUrl("/activity/graphql"));
    expect(xml.startsWith('<?xml version="1.0" encoding="utf-8"?>\n<feed xmlns="http://www.w3.org/2005/Atom">')).toBe(
      true,
    );
    expect(xml).toContain(`<id>${scanUrl("/activity")}</id>`);
    expect(xml).toContain(
      `<subtitle>Base Sepolia, chain 84532. Indexed to block ${META.block.number}. Testnet. Data may be reset at any time and has no financial value.</subtitle>`,
    );
    expect(atomLink(xml, "self")).toBe(scanUrl("/activity.atom"));
    expect(atomLink(xml, "first")).toBe(scanUrl("/activity.atom"));
    expect(atomLink(xml, "next")).toMatch(/\/activity\.atom\?before=/);
    expect(atomLink(xml, "previous")).toBeNull();
    expect(atomIds(xml)).toEqual(LIST_ORDER.slice(0, 50));
    expect(xml).toContain('<category term="#ethereum"/>');
    expect(xml).toContain('<link rel="related" href="https://ethereum.org/en/roadmap/"/>');
    // The feedback link is in the HTML footer only (PLAIN-HTML.md §3).
    expect(xml).not.toContain(FEEDBACK_URL);
  });

  it("answers 400 invalid_cursor with the JSON envelope", async () => {
    const res = await atomGET(req("?after=x"));
    expect(res.status).toBe(400);
    expect(res.headers.get("content-type")).toBe("application/json");
    expect(links(res.headers.get("link")).describedby).toBe(scanUrl("/activity/graphql"));
    expect((await res.json()).error.code).toBe("invalid_cursor");
  });
});

describe("GET /activity/graphql", () => {
  it("shows the endpoint, network table, exact query, variables, curl and the JSON link", async () => {
    const fetchMock = stubListSubgraph(RECORDS, "taggingRecords", "timestamp");
    const q = "?before=1795000600:42";
    const res = await graphqlGET(req(`/graphql${q}`));
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(res.headers.get("x-robots-tag")).toBe("noindex, follow");
    expect(clientScripts(html)).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(html).toContain(`<a href="${scanUrl("/activity")}" aria-current="true">Activity</a>`);
    expect(html).toContain(`<a href="${scanUrl("/activity/graphql")}${q}" aria-current="page">GraphQL</a>`);
    // The public data endpoint, keyless: its terms, no Authorization header in the curl.
    expect(html).toContain(
      '<h2>Endpoint</h2>\n<p><code translate="no">https://sepolia.data.ets.xyz/graphql</code></p>\n<p>No API key. Queries only.</p>\n<p>Limits: 10 queries per minute per IP; <code translate="no">first</code> at most 1000; <code translate="no">skip</code> at most 5000.</p>',
    );
    // The owner-approved line, as text.
    expect(html.replace(/<[^>]*>/g, "")).toContain(
      "Limits: 10 queries per minute per IP; first at most 1000; skip at most 5000.",
    );
    expect(html).toContain("&#39;https://sepolia.data.ets.xyz/graphql&#39;</code></pre>");
    expect(html).not.toContain("Authorization");
    expect(html).not.toContain("Studio");
    expect(html).toContain('<table class="network" tabindex="0">');
    expect(html).toContain(
      '<th scope="row">GraphQL endpoint</th>\n<td><code translate="no">https://sepolia.data.ets.xyz/graphql</code></td>',
    );
    // The layer below (subgraph endpoint, deployment, The Graph) is on /about only.
    expect(html).not.toContain(META.deployment);
    expect(html).not.toContain("The Graph");
    expect(html).not.toContain("SUBGRAPH_URL");
    const escaped = ACTIVITY_QUERY.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    expect(html).toContain(`<pre translate="no"><code>${escaped}</code></pre>`);
    expect(html).toContain("&quot;timestamp_lt&quot;: &quot;1795000600&quot;");
    expect(html).toContain(
      "curl -s -X POST -H &#39;Content-Type: application/json&#39; --data &#39;{&quot;query&quot;:",
    );
    expect(html).toContain(`<a href="${scanUrl("/activity.json")}${q}">`);
    // §5.5: a GraphQL page has a title and no description block.
    expect(html).toContain("<title>Activity GraphQL query - Tagscan</title>");
    expect(html).not.toContain('name="description"');
    expect(html).not.toContain("og:");
  });

  it("answers 400 invalid_cursor in HTML", async () => {
    const res = await graphqlGET(req("/graphql?before=x"));
    expect(res.status).toBe(400);
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
  });
});
