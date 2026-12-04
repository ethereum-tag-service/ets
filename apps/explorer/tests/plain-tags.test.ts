// @vitest-environment node
/**
 * Tags (ets-o1lk.7): the /tags list in its four views with cursor
 * paging (PLAIN-HTML.md §8), the dropped `filter` parameter, and the tag
 * page /tags/<id> (§7 "Tag page") with exact markup for a tokenized
 * and a plain tag, its scoped records table and its 404s.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { GET as atomGET } from "@/app/tags.atom/route";
import { GET as jsonGET } from "@/app/tags.json/route";
import { GET as tagGET } from "@/app/tags/[id]/route";
import { GET as graphqlGET } from "@/app/tags/graphql/route";
import { GET as tableGET } from "@/app/tags/route";
import { escapeHtml } from "@/lib/plain/html";
import { scanUrl } from "@/lib/plain/http";
import { TAGS_QUERY, TAG_QUERY } from "@/lib/plain/queries";
import { RESTACK_CSS } from "@/lib/plain/restack";
import { RESTACK_STYLESHEET_HREF } from "@/lib/plain/shell";
import { TAGS, type TagDetail, type TagRow, tagEntry, tagFields } from "@/lib/plain/tags";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { META, NOW, activityRecords, answer, stubListSubgraph } from "./helpers/plain-list-subgraph";
import { HOSTILE, clientScripts, headTexts } from "./helpers/plain-scripts";

const CREATOR = "0xfa8a61d4d5fa9743e640a21ba95c4913ff2a2b18";
const CHANNEL = { id: "0x2a847d17a9b144f186775afc3f73966310424629", name: "ETSChannel" };
const COIN = "0x5ad6f0ad81bb38ddc09edbf7b817c476796e7a88";

/** `count` tags in groups of five sharing one timestamp; every seventh is tokenized. */
function tagRows(count: number): TagRow[] {
  return Array.from({ length: count }, (_, i) => {
    const tokenized = i % 7 === 0;
    const timestamp = String(1795000000 + Math.floor(i / 5) * 60);
    return {
      id: String(1 + ((i * 37) % 1009)),
      displayVersion: `#tag${i}`,
      status: tokenized ? "TOKENIZED" : "REGISTERED",
      coinAddress: tokenized ? COIN : null,
      timestamp,
      mintedAt: tokenized ? String(Number(timestamp) + 30) : "0",
      creatorUser: { id: CREATOR },
      channel: CHANNEL,
      tagAppliedInTaggingRecord: String(i % 4),
    };
  });
}

const TAG_LIST = tagRows(120);
const LIST_ORDER = answer(TAG_LIST, "timestamp", { first: 1000, orderDirection: "desc", where: {} }).map((t) => t.id);
const cursorAt = (n: number) => `${TAG_LIST.find((t) => t.id === LIST_ORDER[n])?.timestamp}:${LIST_ORDER[n]}`;

const ETHEREUM: TagDetail = {
  id: "2",
  displayVersion: "#ethereum",
  machineName: "ethereum",
  status: "TOKENIZED",
  coinAddress: COIN,
  timestamp: "1795566352",
  mintedAt: "1795622056",
  creatorUser: { id: CREATOR },
  channel: CHANNEL,
  minter: { id: "0xc2e3b4a0070ecbde6c60ce6262e983b68d5228a8" },
  mintChannel: CHANNEL,
  mintTxHash: "0x43b03a825665bd0aa5d5f6b99502142fceef69814ccf0247e935a388e3fd961a",
  tagAppliedInTaggingRecord: "1",
  tagRemovedFromTaggingRecord: "0",
};

const OUNTLIVE: TagDetail = {
  id: "1",
  displayVersion: "#ountlive",
  machineName: "ountlive",
  status: "REGISTERED",
  coinAddress: null,
  timestamp: "1795566000",
  mintedAt: "0",
  creatorUser: { id: CREATOR },
  channel: { id: CHANNEL.id, name: "" },
  minter: null,
  mintChannel: null,
  mintTxHash: null,
  tagAppliedInTaggingRecord: "130",
  tagRemovedFromTaggingRecord: "2",
};

/** Records carrying tag 1 (#ountlive) and tag 2 (#ethereum), with ties across page boundaries. */
const RECORDS = activityRecords(130);
const RECORD_ORDER = answer(RECORDS, "timestamp", { first: 1000, orderDirection: "desc", where: {} }).map((r) => r.id);

/** The in-memory subgraph for TAG_QUERY: the tag by id, records scoped by `tags_`. */
function stubTagSubgraph(tags: readonly TagDetail[] = [ETHEREUM, OUNTLIVE]) {
  const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
    const { query, variables } = JSON.parse(String(init.body));
    if (query !== TAG_QUERY) throw new Error("unexpected query");
    const { id, where, ...rest } = variables;
    const scope = { tags_: { id } };
    const cursor = where.and ? where.and[1] : {};
    expect(where.and ? where.and[0] : where).toEqual(scope);
    const scoped = RECORDS.filter((r) => r.tags.some((t) => t.id === id));
    return Response.json({
      data: {
        tag: tags.find((t) => t.id === id) ?? null,
        taggingRecords: answer(scoped, "timestamp", { ...rest, where: cursor }),
        _meta: META,
      },
    });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const listReq = (path = "", query = "") => new Request(`http://localhost/tags${path}${query}`);
const tagReq = (id: string, query = "", headers: Record<string, string> = {}) =>
  new Request(`http://localhost/tags/${id}${query}`, { headers });
const getTag = (id: string, query = "", headers: Record<string, string> = {}) =>
  tagGET(tagReq(id, query, headers), { params: { id } });

const rowIds = (html: string, kind: string) =>
  [...html.matchAll(new RegExp(`<th scope="row"><a href="[^"]*/${kind}/(\\d+)"`, "g"))].map((m) => m[1]);
const atomIds = (xml: string) => [...xml.matchAll(/<entry>\s*<id>[^<]*\/tags\/(\d+)<\/id>/g)].map((m) => m[1]);

function links(header: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of (header ?? "").matchAll(/<([^>]+)>; rel="([^"]+)"/g)) out[m[2]] = m[1];
  return out;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW * 1000);
  stubListSubgraph(TAG_LIST, "tags", "timestamp");
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("tags list rows", () => {
  it("renders a tokenized and a plain tag with the exact M1/M5 cells", () => {
    const [tokenized, plain] = TAGS.renderRows([ETHEREUM, OUNTLIVE]);
    expect(tokenized).toEqual([
      `<th scope="row"><a href="${scanUrl("/tags/2")}" translate="no">2</a></th>`,
      `<td><mark><data value="${COIN}"><a href="${scanUrl("/tags/2")}" translate="no"><bdi dir="auto">#ethereum</bdi></a></data></mark></td>`,
      '<td><data value="TOKENIZED">Tokenized</data></td>',
      "<td>1</td>",
      `<td><a href="${scanUrl(`/users/${CREATOR}`)}"><code translate="no"><data value="${CREATOR}">0xfa8a…2b18</data></code></a></td>`,
      `<td><a href="${scanUrl(`/channels/${CHANNEL.id}`)}" translate="no"><bdi dir="auto">ETSChannel</bdi></a></td>`,
      '<td><time datetime="2026-11-25T00:25:52Z">2026-11-25 00:25</time></td>',
    ]);
    expect(plain.slice(1, 4)).toEqual([
      `<td><a href="${scanUrl("/tags/1")}" translate="no"><bdi dir="auto">#ountlive</bdi></a></td>`,
      '<td><data value="REGISTERED">Registered</data></td>',
      "<td>130</td>",
    ]);
    expect(plain[5]).toBe(
      `<td><a href="${scanUrl(`/channels/${CHANNEL.id}`)}"><code translate="no"><data value="${CHANNEL.id}">0x2a84…4629</data></code></a></td>`,
    );
  });

  it("labels restacked cells from the tags column set", () => {
    expect(RESTACK_CSS).toContain('table.tags > tbody > tr > :nth-child(4)::before { content: "Times applied: "');
  });

  it("builds §8.4 entries: updated is mintedAt when tokenized, summary states the status", () => {
    expect(tagEntry(ETHEREUM)).toEqual({
      url: scanUrl("/tags/2"),
      title: "#ethereum",
      published: 1795566352,
      updated: 1795622056,
      author: { name: CREATOR, uri: scanUrl(`/users/${CREATOR}`) },
      summary: `Status: Tokenized. Coin ${COIN}.`,
    });
    expect(tagEntry(OUNTLIVE)).toMatchObject({ updated: 1795566000, summary: "Status: Registered." });
    expect(tagEntry({ ...ETHEREUM, mintedAt: "0" }).updated).toBe(1795566352);
  });
});

describe("GET /tags and its views", () => {
  it("renders the Table: intro, views line, column definitions, table, JSON-LD and no client script", async () => {
    const res = await tableGET(listReq());
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(clientScripts(html)).toEqual([]);
    expect(html).toContain(`<link rel="canonical" href="${scanUrl("/tags")}">`);
    expect(html).toContain(
      `<link rel="alternate" type="application/json" href="${scanUrl("/tags.json")}" title="Tags as JSON">`,
    );
    expect(html).toContain(
      "<p>Newest first by creation time. Times are UTC.</p>\n<p>Highlighted tags are tokenized.</p>",
    );
    expect(html).toContain("<summary>What the columns mean</summary>");
    expect(html).toContain(`<a href="${scanUrl("/tags")}" aria-current="page">Tags</a>`);
    expect(html).toContain(`<a href="${scanUrl("/tags")}" aria-current="page">Table</a>`);
    expect(html).toContain(
      '<table class="tags" tabindex="0">\n<caption>Tags, newest first</caption>\n<thead>\n<tr><th scope="col">Tag</th><th scope="col">Display version</th><th scope="col">Status</th><th scope="col">Times applied</th><th scope="col">Creator</th><th scope="col">Channel</th><th scope="col">Created (UTC)</th></tr>\n</thead>',
    );
    expect(html).toContain(`<link rel="next" href="${scanUrl("/tags")}?before=${cursorAt(49)}">`);
    expect(rowIds(html, "tags")).toEqual(LIST_ORDER.slice(0, 50));
    const ld = JSON.parse(/<script type="application\/ld\+json">\n([\s\S]*?)\n<\/script>/.exec(html)?.[1] ?? "{}");
    expect(ld).toMatchObject({ "@type": "Dataset", name: "ETS tags, Base Sepolia", url: scanUrl("/tags") });
  });

  it("ignores filter=tradable and drops it from the canonical URL", async () => {
    const fetchMock = stubListSubgraph(TAG_LIST, "tags", "timestamp");
    const html = await (await tableGET(listReq("", "?filter=tradable"))).text();
    expect(html).toContain(`<link rel="canonical" href="${scanUrl("/tags")}">`);
    expect(html).not.toContain("filter");
    expect(rowIds(html, "tags")).toEqual(LIST_ORDER.slice(0, 50));
    expect(JSON.parse(String(fetchMock.mock.calls[0][1].body)).variables.where).toEqual({});
  });

  it("pages forward through JSON rel=next with no gap or duplicate across timestamp ties", async () => {
    const seen: string[] = [];
    let url: string | null = scanUrl("/tags.json");
    while (url) {
      const res = await jsonGET(new Request(url));
      expect(res.status).toBe(200);
      const body = await res.json();
      seen.push(...body.data.tags.map((t: { id: string }) => t.id));
      url = links(res.headers.get("link")).next ?? null;
    }
    expect(seen).toEqual(LIST_ORDER);
  });

  it("an after page shows the same 50 rows in HTML and Atom, noindex and without canonical", async () => {
    const q = `?after=${cursorAt(110)}`;
    const res = await tableGET(listReq("", q));
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(html).not.toContain('rel="canonical"');
    expect(rowIds(html, "tags")).toEqual(LIST_ORDER.slice(60, 110));
    expect(atomIds(await (await atomGET(listReq(".atom", q))).text())).toEqual(LIST_ORDER.slice(60, 110));
    expect((await tableGET(listReq("", `?after=${cursorAt(20)}`))).headers.get("location")).toBe("/tags");
  });

  it("serves JSON as the declared pass-through with identity headers", async () => {
    const fetchMock = stubListSubgraph(TAG_LIST, "tags", "timestamp");
    const res = await jsonGET(listReq(".json"));
    expect(res.headers.get("content-type")).toBe("application/json");
    expect(res.headers.get("ets-chain-id")).toBe("84532");
    expect(links(res.headers.get("link")).describedby).toBe(scanUrl("/tags/graphql"));
    expect(JSON.parse(String(fetchMock.mock.calls[0][1].body)).query).toBe(TAGS_QUERY);
    const body = await res.json();
    expect(body.data.tags).toHaveLength(50);
    expect(new Set(body.data.tags.map((t: TagRow) => t.status))).toEqual(new Set(["REGISTERED", "TOKENIZED"]));
    expect(body.data._meta).toEqual(META);
  });

  it("serves Atom entries with title, published, updated, author and status summary", async () => {
    const res = await atomGET(listReq(".atom"));
    const xml = await res.text();
    expect(res.headers.get("content-type")).toBe("application/atom+xml");
    expect(xml).toContain(`<id>${scanUrl("/tags")}</id>`);
    expect(xml).toContain("<title>Tagscan tags, Base Sepolia</title>");
    expect(atomIds(xml)).toEqual(LIST_ORDER.slice(0, 50));
    const first = TAG_LIST.find((t) => t.id === LIST_ORDER[0]) as TagRow;
    expect(xml).toContain(`<title>${first.displayVersion}</title>`);
    expect(xml).toContain('<summary type="text">Status: Registered.</summary>');
    expect(xml).toContain(`<summary type="text">Status: Tokenized. Coin ${COIN}.</summary>`);
  });

  it("shows the declared query on the GraphQL page", async () => {
    const html = await (await graphqlGET(listReq("/graphql"))).text();
    expect(html).toContain(`<a href="${scanUrl("/tags")}" aria-current="true">Tags</a>`);
    expect(html).toContain(`<a href="${scanUrl("/tags/graphql")}" aria-current="page">GraphQL</a>`);
    expect(html).toContain(`<pre translate="no"><code>${TAGS_QUERY.replace(/</g, "&lt;")}</code></pre>`);
  });
});

describe("tag page fields", () => {
  it("states a tokenized tag's fields, with the M5 Status and Coin pair", () => {
    expect(tagFields(ETHEREUM)).toBe(`<dl>
<dt>Id</dt><dd>2</dd>
<dt>Display version</dt><dd><bdi dir="auto" translate="no">#ethereum</bdi></dd>
<dt>Machine name</dt><dd><bdi dir="auto" translate="no">ethereum</bdi></dd>
<dt>Status</dt><dd><data value="TOKENIZED">Tokenized</data></dd>
<dt>Coin</dt><dd><a href="https://sepolia.basescan.org/address/${COIN}" rel="external"><code translate="no">${COIN}</code></a></dd>
<dt>Clanker</dt><dd><a href="https://clanker.world/clanker/${COIN}" rel="external">Coin on Clanker</a></dd>
<dt>Created</dt><dd><time datetime="2026-11-25T00:25:52Z">2026-11-25 00:25 UTC</time></dd>
<dt>Creator</dt><dd><a href="${scanUrl(`/users/${CREATOR}`)}"><code translate="no"><data value="${CREATOR}">0xfa8a…2b18</data></code></a></dd>
<dt>Channel</dt><dd><a href="${scanUrl(`/channels/${CHANNEL.id}`)}" translate="no"><bdi dir="auto">ETSChannel</bdi></a></dd>
<dt>Tokenized</dt><dd><time datetime="2026-11-25T15:54:16Z">2026-11-25 15:54 UTC</time></dd>
<dt>Minter</dt><dd><a href="${scanUrl("/users/0xc2e3b4a0070ecbde6c60ce6262e983b68d5228a8")}"><code translate="no"><data value="0xc2e3b4a0070ecbde6c60ce6262e983b68d5228a8">0xc2e3…28a8</data></code></a></dd>
<dt>Mint channel</dt><dd><a href="${scanUrl(`/channels/${CHANNEL.id}`)}" translate="no"><bdi dir="auto">ETSChannel</bdi></a></dd>
<dt>Mint tx</dt><dd><a href="https://sepolia.basescan.org/tx/${ETHEREUM.mintTxHash}" rel="external"><data value="${ETHEREUM.mintTxHash}">0x43b0…961a</data></a></dd>
<dt>Times applied</dt><dd>1</dd>
<dt>Times removed</dt><dd>0</dd>
</dl>`);
  });

  it("states a plain tag's fields with no coin, tokenization or mint facts", () => {
    expect(tagFields(OUNTLIVE)).toBe(`<dl>
<dt>Id</dt><dd>1</dd>
<dt>Display version</dt><dd><bdi dir="auto" translate="no">#ountlive</bdi></dd>
<dt>Machine name</dt><dd><bdi dir="auto" translate="no">ountlive</bdi></dd>
<dt>Status</dt><dd><data value="REGISTERED">Registered</data></dd>
<dt>Created</dt><dd><time datetime="2026-11-25T00:20:00Z">2026-11-25 00:20 UTC</time></dd>
<dt>Creator</dt><dd><a href="${scanUrl(`/users/${CREATOR}`)}"><code translate="no"><data value="${CREATOR}">0xfa8a…2b18</data></code></a></dd>
<dt>Channel</dt><dd><a href="${scanUrl(`/channels/${CHANNEL.id}`)}"><code translate="no"><data value="${CHANNEL.id}">0x2a84…4629</data></code></a></dd>
<dt>Times applied</dt><dd>130</dd>
<dt>Times removed</dt><dd>2</dd>
</dl>`);
  });
});

describe("GET /tags/<id>", () => {
  it("§5.5: hostile display text is cleaned, bounded and last in the description", async () => {
    stubTagSubgraph([{ ...ETHEREUM, displayVersion: HOSTILE.tag }]);
    const html = await (await getTag("2")).text();
    const head = headTexts(html);
    expect(head.title).toBe(escapeHtml(`Tag ${HOSTILE.tagClean} - Tagscan`));
    expect(head.description).toBe(
      escapeHtml(
        `Tag on the Ethereum Tag Service, Base Sepolia. Status: Tokenized. Times applied: 1. Display version: ${HOSTILE.tagClean}`,
      ),
    );
    expect(head.ogTitle).toBe(head.title);
    expect(head.ogDescription).toBe(head.description);
    expect(html.slice(0, html.indexOf("</head>"))).not.toContain("‮");
    expect(clientScripts(html)).toEqual([]);
    // The page body keeps P1: the text as given, escaped, inside <bdi>.
    expect(html).toContain(`<h1>Tag <bdi dir="auto" translate="no">${escapeHtml(HOSTILE.tag)}</bdi></h1>`);
  });

  it("states a REGISTERED tag as Registered on the page and in its description", async () => {
    stubTagSubgraph([OUNTLIVE]);
    const html = await (await getTag("1")).text();
    expect(html).toContain('<dt>Status</dt><dd><data value="REGISTERED">Registered</data></dd>');
    expect(headTexts(html).description).toBe(
      "Tag on the Ethereum Tag Service, Base Sepolia. Status: Registered. Times applied: 130. Display version: #ountlive",
    );
  });

  it("§5.5: a display text that is blank once cleaned gives the id in the title and no Display version", async () => {
    stubTagSubgraph([{ ...ETHEREUM, displayVersion: " ‮ " }]);
    const head = headTexts(await (await getTag("2")).text());
    expect(head.title).toBe("Tag 2 - Tagscan");
    expect(head.description).toBe(
      "Tag on the Ethereum Tag Service, Base Sepolia. Status: Tokenized. Times applied: 1.",
    );
  });

  it("renders the tag, its fields and its scoped records table in one subgraph request", async () => {
    const fetchMock = stubTagSubgraph();
    const res = await getTag("2");
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(res.headers.get("etag")).toMatch(/^W\/"b64907247-/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(fetchMock.mock.calls[0][1].body)).variables).toEqual({
      id: "2",
      first: 50,
      orderDirection: "desc",
      where: { tags_: { id: "2" } },
    });
    expect(clientScripts(html)).toEqual([]);
    expect(html).not.toContain("application/ld+json");
    expect(html).toContain(`<title>Tag #ethereum - Tagscan</title>
<meta name="description" content="Tag on the Ethereum Tag Service, Base Sepolia. Status: Tokenized. Times applied: 1. Display version: #ethereum">`);
    expect(html).toContain(`<meta property="og:url" content="${scanUrl("/tags/2")}">`);
    expect(html).toContain(`<link rel="canonical" href="${scanUrl("/tags/2")}">`);
    expect(html).toContain(`<a href="${scanUrl("/tags")}" aria-current="true">Tags</a>`);
    expect(html).toContain('<h1>Tag <bdi dir="auto" translate="no">#ethereum</bdi></h1>\n<dl>\n<dt>Id</dt><dd>2</dd>');
    expect(html).toContain(
      "<h2>Tagging records</h2>\n<p>Newest first by creation time. Times are UTC.</p>\n<p>Highlighted tags are tokenized.</p>\n" +
        '<table class="records" tabindex="0">\n<caption>Tagging records with this tag, newest first</caption>',
    );
    expect(rowIds(html, "records")).toEqual(RECORD_ORDER.slice(0, 50));
    expect(html).toContain(`<link rel="next" href="${scanUrl("/tags/2")}?before=`);
    expect(html).toContain(`<link rel="stylesheet" href="${RESTACK_STYLESHEET_HREF}">`);
  });

  it("pages the records by cursor with the scope nested in and, and links back", async () => {
    const fetchMock = stubTagSubgraph();
    const last = RECORDS.find((r) => r.id === RECORD_ORDER[49]);
    const q = `?before=${last?.timestamp}:${last?.id}`;
    const html = await (await getTag("2", q)).text();
    expect(JSON.parse(String(fetchMock.mock.calls[0][1].body)).variables.where).toEqual({
      and: [
        { tags_: { id: "2" } },
        { or: [{ timestamp_lt: last?.timestamp }, { timestamp: last?.timestamp, id_lt: last?.id }] },
      ],
    });
    expect(html).toContain(`<link rel="canonical" href="${scanUrl("/tags/2")}${q}">`);
    expect(rowIds(html, "records")).toEqual(RECORD_ORDER.slice(50, 100));
    expect(html).toContain(`<a href="${scanUrl("/tags/2")}">First</a>`);
    expect(html).toContain(`<a href="${scanUrl("/tags/2")}?after=`);

    const res = await getTag(
      "2",
      `?after=${RECORDS.find((r) => r.id === RECORD_ORDER[10])?.timestamp}:${RECORD_ORDER[10]}`,
    );
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("/tags/2");
  });

  it("states an empty page past the end as No records with a First link", async () => {
    stubTagSubgraph();
    const html = await (await getTag("1", "?before=1:1")).text();
    expect(html).toContain("<caption>No records</caption>");
    expect(html).toContain(`<a href="${scanUrl("/tags/1")}">First</a>`);
  });

  it("answers 304 to a matching If-None-Match", async () => {
    stubTagSubgraph();
    const ok = await getTag("2");
    const res = await getTag("2", "", { "If-None-Match": ok.headers.get("etag") as string });
    expect(res.status).toBe(304);
    expect(await res.text()).toBe("");
    // ets-zpdc.1: an entity page is held at the edge for five minutes, on 200 and 304.
    const FIVE_MINUTES = "public, max-age=0, s-maxage=300, stale-while-revalidate=3600";
    expect(ok.headers.get("cache-control")).toBe(FIVE_MINUTES);
    expect(res.headers.get("cache-control")).toBe(FIVE_MINUTES);
  });

  it.each(["abc", "02", "-1", "0x2", "1.5", "2 ", ""])(
    "answers 404 for the malformed id %j without a read",
    async (id) => {
      const fetchMock = stubTagSubgraph();
      const res = await getTag(id);
      expect(res.status).toBe(404);
      expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
      expect(await res.text()).toContain('<code translate="no">not_found</code>');
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it("answers 404 for an absent tag, naming the indexed block", async () => {
    stubTagSubgraph();
    const res = await getTag("999999");
    const html = await res.text();
    expect(res.status).toBe(404);
    expect(html).toContain("<p>No tag with this id on Base Sepolia.</p>");
    expect(html).toContain(`<dt>Indexed to</dt><dd>block ${META.block.number} at`);
  });

  it("answers 400 invalid_cursor for a malformed cursor", async () => {
    const fetchMock = stubTagSubgraph();
    expect((await getTag("2", "?before=x")).status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("tag page query", () => {
  it("is recorded exactly in PLAIN-HTML.md §7 Tag page", () => {
    const doc = readFileSync(resolve(__dirname, "../../../docs/design/PLAIN-HTML.md"), "utf8");
    const section = doc.slice(doc.indexOf("### Tag page"), doc.indexOf("## 8. List views"));
    const block = /```graphql\n([\s\S]*?)```/.exec(section)?.[1] ?? "";
    const squash = (s: string) => s.replace(/\s+/g, " ").trim();
    expect(squash(block)).toBe(squash(TAG_QUERY));
  });
});
