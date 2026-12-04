// @vitest-environment node
/**
 * The record page (PLAIN-HTML.md §7, `ets-o1lk.6`): exact markup on
 * fixtures (a titled CREATE, REMOVE, a REPLACE pair in one block, a
 * CORRECTED operation, an untitled target, tokenized tags), its JSON and
 * GraphQL views, and the §10 404 cases.
 */
import { GET as graphqlGET } from "@/app/records/[id]/graphql/route";
import { GET as recordGET, POST as recordPOST } from "@/app/records/[id]/route";
import { escapeHtml } from "@/lib/plain/html";
import { scanUrl } from "@/lib/plain/http";
import { RECORD_QUERY } from "@/lib/plain/queries";
import { operationHistory } from "@/lib/plain/record";
import { type RecordDetail, type RecordOperation, recordMain } from "@/lib/plain/record-page";
import { RESTACK_STYLESHEET_HREF } from "@/lib/plain/shell";
import type { ObservationDisplayData } from "@/lib/subgraph";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { META, NOW } from "./helpers/plain-list-subgraph";
import { HOSTILE, clientScripts, headTexts } from "./helpers/plain-scripts";

const ID = "81639033491039322280286806452557286093792368146561654840947354462816074287106";
const TARGET_ID = "114160714298935596023826269865944905225944167591834721877466134763650699067322";
const TX = "0x5aa6a89b3d44297c695061c8e5f9bb1cd9f995d9a71bc5b53380926289bcbefb";
const TX2 = "0x1111111111111111111111111111111111111111111111111111111111111111";
const TAGGER = "0xfa8a61d4d5fa9743e640a21ba95c4913ff2a2b18";
const SPONSOR = "0x2222222222222222222222222222222222222222";
const CHANNEL = "0x2a847d17a9b144f186775afc3f73966310424629";
/** §5.5: the record description's leading facts, which no user text precedes. */
const FACTS = `Tagging record on the Ethereum Tag Service, Base Sepolia. Tagger: ${TAGGER}. Created: 2026-11-25 00:25 UTC.`;
const COIN = "0x5ad6f0ad81bb38ddc09edbf7b817c476796e7a88";
const CREATE_OP = `${TX}3f000000`;
const OBS_ID = `${TX}41000000`;

const OBSERVATION: ObservationDisplayData = {
  id: OBS_ID,
  tagger: TAGGER,
  channel: CHANNEL,
  attributionMode: "SELF",
  attributionRank: 2,
  classification: "VALID",
  transactionHash: TX,
  logIndex: "65",
  blockNumber: "63222419",
  timestamp: "1795566352",
  title: "Ethereum roadmap",
  description: "ets-ount.15 live smoke observation",
  image: null,
  contentType: null,
  semanticType: null,
  publishedAt: null,
  language: null,
  contentDigest: null,
} as ObservationDisplayData;

function op(overrides: Partial<RecordOperation> = {}): RecordOperation {
  return {
    id: CREATE_OP,
    action: "CREATE",
    blockNumber: "63222419",
    timestamp: "1795566352",
    transactionHash: TX,
    taggerUser: { id: TAGGER },
    gasSponsorUser: { id: TAGGER },
    feeSponsorUser: { id: TAGGER },
    settlementPayer: null,
    attributionMode: "SELF",
    attributionSource: "OBSERVED",
    correctsOperationId: null,
    newTagCount: "2",
    removedTagCount: "0",
    taggingFeeWei: "200000000000000",
    targetDataFeeWei: "100000000000000",
    totalFeeWei: "300000000000000",
    ...overrides,
  };
}

function record(overrides: Partial<RecordDetail> = {}): RecordDetail {
  return {
    id: ID,
    txnHash: TX,
    recordType: "bookmark",
    timestamp: "1795566352",
    attributionMode: "SELF",
    lastOperationId: CREATE_OP,
    tags: [
      { id: "1", displayVersion: "#ountlive", status: "REGISTERED", coinAddress: null },
      { id: "2", displayVersion: "#ethereum", status: "TOKENIZED", coinAddress: COIN },
    ],
    target: {
      id: TARGET_ID,
      targetURI: "https://ethereum.org/en/roadmap/",
      targetType: "UNKNOWN",
      targetTypeKeywords: ["UNKNOWN"],
      targetDataObservationCount: "1",
      targetDataObservations: [OBSERVATION],
      rank2: [OBSERVATION],
      rank1: [],
      rank0: [],
    },
    taggerUser: { id: TAGGER },
    gasPaidBy: { id: TAGGER },
    channel: { id: CHANNEL, name: "ETSChannel" },
    gasCostWei: "6505038000000",
    operations: [op()],
    ...overrides,
  };
}

const user = (a: string) =>
  `<a href="${scanUrl(`/users/${a}`)}"><code translate="no"><data value="${a}">${a.slice(0, 6)}…${a.slice(-4)}</data></code></a>`;
const tx = (h: string) =>
  `<a href="https://sepolia.basescan.org/tx/${h}" rel="external"><data value="${h}">${h.slice(0, 6)}…${h.slice(-4)}</data></a>`;
const short = (v: string) => `<data value="${v}">${v.slice(0, 6)}…${v.slice(-4)}</data>`;

describe("record page markup (§7)", () => {
  it("states every record field in an always-open dl, with M2 links and M4 labels", () => {
    const main = recordMain(record());
    expect(main).toContain(`<h1>Tagging record ${short(ID)}</h1>
<p>View: <a href="${scanUrl(`/records/${ID}`)}" aria-current="page">HTML</a> | <a href="${scanUrl(`/records/${ID}.json`)}">JSON</a> | <a href="${scanUrl(`/records/${ID}/graphql`)}">GraphQL</a></p>
<dl>
<dt>Id</dt><dd><code translate="no">8163903349103932<wbr>2280286806452557<wbr>2860937923681465<wbr>6165484094735446<wbr>2816074287106</code></dd>
<dt>Record type</dt><dd><bdi dir="auto">bookmark</bdi></dd>
<dt>Target</dt><dd><a href="${scanUrl(`/targets/${TARGET_ID}`)}"><bdi dir="auto" translate="no">https:/<wbr>/<wbr>ethereum.org/<wbr>en/<wbr>roadmap/<wbr></bdi></a></dd>
<dt>Tags</dt><dd><a href="${scanUrl("/tags/1")}" translate="no"><bdi dir="auto">#ountlive</bdi></a>, <mark><data value="${COIN}"><a href="${scanUrl("/tags/2")}" translate="no"><bdi dir="auto">#ethereum</bdi></a></data></mark></dd>
<dt>Tagger</dt><dd>${user(TAGGER)}</dd>
<dt>Channel</dt><dd><a href="${scanUrl(`/channels/${CHANNEL}`)}" translate="no"><bdi dir="auto">ETSChannel</bdi></a></dd>
<dt>Attribution mode</dt><dd><data value="SELF">Self</data></dd>
<dt>Created</dt><dd><time datetime="2026-11-25T00:25:52Z">2026-11-25 00:25 UTC</time></dd>
<dt>Transaction</dt><dd>${tx(TX)}</dd>
<dt>Gas paid by</dt><dd>${user(TAGGER)}</dd>
<dt>Latest operation</dt><dd><a href="#op-${CREATE_OP}" translate="no">${short(CREATE_OP)}</a>, <data value="CREATE">Create</data> in tx ${tx(TX)}</dd>
</dl>
<p>Highlighted tags are tokenized.</p>`);
  });

  it("shows the target with the §6 selection block and its provenance", () => {
    const main = recordMain(record());
    expect(main).toContain(`<section>
<h2>Target</h2>
<dl>
<dt>Id</dt><dd><code translate="no">1141607142989355<wbr>9602382626986594<wbr>4905225944167591<wbr>8347218774661347<wbr>63650699067322</code></dd>
<dt>URI</dt><dd><bdi dir="auto" translate="no">https:/<wbr>/<wbr>ethereum.org/<wbr>en/<wbr>roadmap/<wbr></bdi></dd>
<dt>Target type</dt><dd><code translate="no">UNKNOWN</code></dd>
<dt>Keywords</dt><dd><code translate="no">UNKNOWN</code></dd>
<dt>Target data observations</dt><dd>1</dd>
</dl>
</section>
<section>
<h2>Tagscan's selection</h2>
<p>Shown by default: strongest attribution, then newest block, then highest log index. No observation is canonical truth.</p>
<dl>
<dt>Title</dt><dd><cite><bdi dir="auto">Ethereum roadmap</bdi></cite></dd>
<dt>Description</dt><dd>
<blockquote cite="https://sepolia.basescan.org/tx/${TX}">
<p><bdi dir="auto">ets-ount.15 live smoke observation</bdi></p>
</blockquote>
<p>Submitted in tx ${tx(TX)}</p>
</dd>
<dt>Submitted by</dt><dd>${user(TAGGER)}</dd>
<dt>Attribution mode</dt><dd><data value="SELF">Self</data></dd>
<dt>Observed</dt><dd><time datetime="2026-11-25T00:25:52Z">2026-11-25 00:25 UTC</time></dd>
<dt>Observation</dt><dd><a href="${scanUrl(`/targets/${TARGET_ID}`)}#o-${OBS_ID}">${short(OBS_ID)}</a></dd>
</dl>
</section>`);
    // §6 rule 3: the external link is not on the record page.
    expect(main).not.toContain('href="https://ethereum.org');
  });

  it("§6 rule 4: the selected title appears only inside the labeled selection block", () => {
    const main = recordMain(record());
    expect(main.match(/<dt>Target<\/dt>/g)).toHaveLength(1);
    const blocks = main.match(/<section>\n<h2>Tagscan's selection<\/h2>[\s\S]*?<\/section>/g) ?? [];
    expect(blocks).toHaveLength(1);
    const outside = main.replace(blocks[0] ?? "", "");
    expect(outside).not.toContain("Ethereum roadmap");
    expect(outside).not.toContain("<cite>");
    for (const [, dd] of outside.matchAll(/<dt>[^<]*<\/dt><dd>([\s\S]*?)<\/dd>/g)) {
      expect(dd).not.toContain("<cite>");
    }
  });

  it("renders the operations table (class operations) and the SPEC cost section", () => {
    const main = recordMain(record());
    expect(main).toContain(`<table class="operations" tabindex="0">
<caption>Operations, latest first</caption>
<thead>
<tr><th scope="col">Operation</th><th scope="col">Action</th><th scope="col">Block</th><th scope="col">Operation time (UTC)</th><th scope="col">Transaction</th><th scope="col">Tagger</th><th scope="col">Attribution</th><th scope="col">Tags added</th><th scope="col">Tags removed</th><th scope="col">Gas sponsor</th><th scope="col">Fee sponsor</th><th scope="col">Settlement payer</th><th scope="col">Tagging fee</th><th scope="col">Target-data fee</th><th scope="col">Protocol fee</th></tr>
</thead>
<tbody>
<tr>
<th scope="row" id="op-${CREATE_OP}"><code translate="no">${short(CREATE_OP)}</code></th>
<td><data value="CREATE">Create</data></td>
<td>63222419</td>
<td><time datetime="2026-11-25T00:25:52Z">2026-11-25 00:25</time></td>
<td>${tx(TX)}</td>
<td>${user(TAGGER)}</td>
<td><data value="SELF">Self</data><br><data value="OBSERVED">Observed</data></td>
<td>2</td>
<td>0</td>
<td>${user(TAGGER)}</td>
<td>${user(TAGGER)}</td>
<td>none</td>
<td><data value="200000000000000">0.0002 ETH</data></td>
<td><data value="100000000000000">0.0001 ETH</data></td>
<td><data value="300000000000000">0.0003 ETH</data></td>
</tr>
</tbody>
</table>`);
    expect(main).toContain(`<h2>Cost</h2>
<dl>
<dt>Gas (creation)</dt><dd><data value="6505038000000">&lt; 0.00001 ETH</data></dd>
<dt>Tagging fees (all operations)</dt><dd><data value="200000000000000">0.0002 ETH</data></dd>
<dt>Target-data fees (all operations)</dt><dd><data value="100000000000000">0.0001 ETH</data></dd>
<dt>Protocol fees (all operations)</dt><dd><data value="300000000000000">0.0003 ETH</data></dd>
</dl>`);
    expect(main).not.toContain(OPERATION_NOTE);
  });

  it("REMOVE: the record persists, tags state none, the latest operation states Remove with its tx", () => {
    const remove = op({
      id: `${TX2}05000000`,
      action: "REMOVE",
      blockNumber: "63300000",
      timestamp: "1795600000",
      transactionHash: TX2,
      newTagCount: "0",
      removedTagCount: "2",
      gasSponsorUser: { id: SPONSOR },
      feeSponsorUser: null,
      taggingFeeWei: "0",
      targetDataFeeWei: "0",
      totalFeeWei: "0",
    });
    const main = recordMain(record({ tags: [], lastOperationId: remove.id, operations: [remove, op()] }));
    expect(main).toContain("<dt>Tags</dt><dd>none</dd>");
    expect(main).toContain(
      `<dt>Latest operation</dt><dd><a href="#op-${remove.id}" translate="no">${short(remove.id)}</a>, <data value="REMOVE">Remove</data> in tx ${tx(TX2)}</dd>`,
    );
    expect(main).not.toMatch(/<del|<s>|line-through/);
    expect(main).not.toContain("Highlighted tags are tokenized.");
    const rowIds = [...main.matchAll(/<th scope="row" id="op-([^"]+)"/g)].map((m) => m[1]);
    expect(rowIds).toEqual([remove.id, CREATE_OP]);
    expect(main).toContain(`<td>0</td>\n<td>2</td>\n<td>${user(SPONSOR)}</td>\n<td>none</td>\n<td>none</td>`);
    expect(main).toContain(
      '<dt>Protocol fees (all operations)</dt><dd><data value="300000000000000">0.0003 ETH</data></dd>',
    );
  });

  describe("a REPLACE pair in one block (APPEND and REMOVE in one tx)", () => {
    const append = op({ id: `${TX2}03000000`, action: "APPEND", blockNumber: "63300000", transactionHash: TX2 });
    const remove = op({ id: `${TX2}04000000`, action: "REMOVE", blockNumber: "63300000", transactionHash: TX2 });

    it("lastOperationId orders the pair: no same-block statement", () => {
      const r = record({ lastOperationId: remove.id, operations: [append, remove, op()] });
      expect(operationHistory(r).operations.map((o) => o.action)).toEqual(["REMOVE", "APPEND", "CREATE"]);
      const main = recordMain(r);
      expect(main).toContain(`<data value="REMOVE">Remove</data> in tx ${tx(TX2)}</dd>`);
      expect(main).not.toContain(OPERATION_NOTE);
    });

    it("without lastOperationId the block's order is not guessed", () => {
      const r = record({ lastOperationId: null, operations: [append, remove, op()] });
      const history = operationHistory(r);
      expect(history.orderNotIndexed).toBe(true);
      expect(history.operations.map((o) => o.action)).toEqual(["APPEND", "REMOVE", "CREATE"]);
      const main = recordMain(r);
      expect(main).toContain(`<dt>Latest operation</dt><dd>${OPERATION_NOTE}</dd>`);
      expect(main).toContain(`</table>\n<p>${OPERATION_NOTE}</p>\n</section>`);
    });
  });

  it("CORRECTED: states the source and links the superseded operation", () => {
    const corrected = op({
      id: `${TX2}07000000`,
      action: "APPEND",
      blockNumber: "63300001",
      transactionHash: TX2,
      attributionMode: "IMPLICIT_SELF",
      attributionSource: "CORRECTED",
      correctsOperationId: CREATE_OP,
    });
    const main = recordMain(record({ lastOperationId: corrected.id, operations: [corrected, op()] }));
    expect(main).toContain(
      `<td><data value="IMPLICIT_SELF">Implicit self</data><br><data value="CORRECTED">Corrected</data>, corrects <a href="#op-${CREATE_OP}" translate="no">${short(CREATE_OP)}</a></td>`,
    );
  });

  it("an untitled target is labeled by its full URI, with no selection block", () => {
    const uri = "https://warpcast.com/~/conversations/0xc6a2379c4e176b1eb13ee244aecb4974e33b2181";
    const main = recordMain(
      record({
        target: {
          ...record().target,
          targetURI: uri,
          targetTypeKeywords: null,
          targetDataObservationCount: "0",
          targetDataObservations: [],
          rank2: [],
        },
      }),
    );
    const label = `<bdi dir="auto" translate="no">https:/<wbr>/<wbr>warpcast.com/<wbr>~/<wbr>conversations/<wbr>0xc6a2379c4e176b1eb13ee244aecb4974e33b2181</bdi>`;
    expect(main).toContain(`<dt>Target</dt><dd><a href="${scanUrl(`/targets/${TARGET_ID}`)}">${label}</a></dd>`);
    expect(main).toContain(`<dt>URI</dt><dd>${label}</dd>`);
    expect(main).toContain("<dt>Keywords</dt><dd>none</dd>");
    expect(main).toContain("<dt>Target data observations</dt><dd>0</dd>");
    expect(main).not.toContain("Tagscan's selection");
    expect(main).not.toContain("<cite>");
  });

  it("a selected observation with a blank title keeps the URI label and omits Title", () => {
    const blank = { ...OBSERVATION, title: "  " } as ObservationDisplayData;
    const main = recordMain(
      record({ target: { ...record().target, targetDataObservations: [blank], rank2: [blank] } }),
    );
    expect(main).toContain("<h2>Tagscan's selection</h2>");
    expect(main).not.toContain("<dt>Title</dt>");
    expect(main).not.toContain("<cite>");
  });

  it("unknown sums are —, never 0, when the history is not whole", () => {
    const main = recordMain(record({ gasCostWei: null, operations: [], lastOperationId: null }));
    expect(main).toContain("<dt>Gas (creation)</dt><dd>—</dd>");
    expect(main).toContain("<dt>Tagging fees (all operations)</dt><dd>—</dd>");
    expect(main).toContain("<caption>No operations</caption>");
    expect(main).toContain("<dt>Latest operation</dt><dd>none</dd>");
  });
});

const OPERATION_NOTE = "Operation order within one block is not indexed.";

describe("record routes", () => {
  let records: Record<string, RecordDetail>;
  let fetchMock: ReturnType<typeof vi.fn>;
  const req = (path: string, headers: Record<string, string> = {}) =>
    new Request(`http://localhost/records/${path}`, { headers });
  const ctx = (id: string) => ({ params: { id } });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW * 1000);
    records = { [ID]: record() };
    fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      const { query, variables } = JSON.parse(String(init.body));
      if (query !== RECORD_QUERY) throw new Error("unexpected query");
      return Response.json({ data: { taggingRecord: records[variables.id] ?? null, _meta: META } });
    });
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("serves the page: 200 HTML, one request, canonical, JSON alternate, Activity marked, no script", async () => {
    const res = await recordGET(req(ID), ctx(ID));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(res.headers.get("etag")).toMatch(/^W\/"b64907247-/);
    const html = await res.text();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(html).toContain(`<link rel="canonical" href="${scanUrl(`/records/${ID}`)}">`);
    expect(headTexts(html)).toMatchObject({
      title: "Tagging record: #ountlive, #ethereum on https://ethereum.org/en/roadmap/ - Tagscan",
      description: `${FACTS} Channel: ETSChannel. Tags: #ountlive, #ethereum. Target: https://ethereum.org/en/roadmap/`,
    });
    expect(html).toContain(
      `<link rel="alternate" type="application/json" href="${scanUrl(`/records/${ID}.json`)}" title="Tagging record as JSON">`,
    );
    expect(html).toContain(`<a href="${scanUrl("/activity")}" aria-current="true">Activity</a>`);
    expect(html).toContain(`<link rel="stylesheet" href="${RESTACK_STYLESHEET_HREF}">`);
    expect(clientScripts(html)).toEqual([]);
    expect(html).not.toContain("application/ld+json");
  });

  it("§5.5: a record with no tags names its target only in the title, and states Tags: none", async () => {
    records[ID] = record({ tags: [] });
    const head = headTexts(await (await recordGET(req(ID), ctx(ID))).text());
    expect(head.title).toBe("Tagging record on https://ethereum.org/en/roadmap/ - Tagscan");
    expect(head.description).toBe(`${FACTS} Channel: ETSChannel. Tags: none. Target: https://ethereum.org/en/roadmap/`);
  });

  it("§5.5: hostile tag, channel name and URI are cleaned, bounded and after the tagger and time", async () => {
    records[ID] = record({
      tags: [{ id: "9", displayVersion: HOSTILE.tag, status: "REGISTERED", coinAddress: null }],
      channel: { id: CHANNEL, name: HOSTILE.name },
      target: { ...record().target, targetURI: HOSTILE.uri },
    });
    const html = await (await recordGET(req(ID), ctx(ID))).text();
    const head = headTexts(html);
    expect(head.title).toBe(escapeHtml(`Tagging record: ${HOSTILE.tagClean} on ${HOSTILE.uriClean} - Tagscan`));
    expect(head.description).toBe(
      escapeHtml(`${FACTS} Channel: ${HOSTILE.nameClean}. Tags: ${HOSTILE.tagClean}. Target: ${HOSTILE.uriClean}`),
    );
    expect(head.ogTitle).toBe(head.title);
    expect(head.ogDescription).toBe(head.description);
    expect(head.description.length).toBeLessThan(1200);
    expect(html.slice(0, html.indexOf("</head>"))).not.toContain("‮");
    expect(clientScripts(html)).toEqual([]);
  });

  it("§5.5: an unnamed channel is stated by its address", async () => {
    records[ID] = record({ channel: { id: CHANNEL, name: "" } });
    const head = headTexts(await (await recordGET(req(ID), ctx(ID))).text());
    expect(head.description).toContain(`. Channel: ${CHANNEL}. Tags: `);
  });

  it("answers 304 to a matching If-None-Match", async () => {
    const etag = (await recordGET(req(ID), ctx(ID))).headers.get("etag") as string;
    const res = await recordGET(req(ID, { "if-none-match": etag }), ctx(ID));
    expect(res.status).toBe(304);
    expect(await res.text()).toBe("");
  });

  it("holds the page, its .json and its GraphQL page at the edge for an hour, on 200 and 304 (ets-zpdc.1)", async () => {
    const HOUR = "public, max-age=0, s-maxage=3600, stale-while-revalidate=86400";
    const views: [string, () => Promise<Response>, (h: Record<string, string>) => Promise<Response>][] = [
      ["page", () => recordGET(req(ID), ctx(ID)), (h) => recordGET(req(ID, h), ctx(ID))],
      [
        "json",
        () => recordGET(req(`${ID}.json`), ctx(`${ID}.json`)),
        (h) => recordGET(req(`${ID}.json`, h), ctx(`${ID}.json`)),
      ],
      ["graphql", () => graphqlGET(req(`${ID}/graphql`), ctx(ID)), (h) => graphqlGET(req(`${ID}/graphql`, h), ctx(ID))],
    ];
    for (const [name, get, conditional] of views) {
      const ok = await get();
      expect(ok.status, name).toBe(200);
      expect(ok.headers.get("cache-control"), name).toBe(HOUR);
      const notModified = await conditional({ "if-none-match": ok.headers.get("etag") as string });
      expect(notModified.status, name).toBe(304);
      expect(notModified.headers.get("cache-control"), name).toBe(HOUR);
      expect(notModified.headers.get("etag"), name).toBe(ok.headers.get("etag"));
    }
    const absent = await recordGET(req("999"), ctx("999"));
    expect(absent.status).toBe(404);
    expect(absent.headers.get("cache-control")).toBe("public, max-age=0, s-maxage=60");
  });

  it("serves .json as the subgraph's response, with identity and describedby headers", async () => {
    const res = await recordGET(req(`${ID}.json`), ctx(`${ID}.json`));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/json");
    expect(res.headers.get("ets-chain-id")).toBe("84532");
    expect(res.headers.get("ets-indexed-block")).toBe(String(META.block.number));
    expect(res.headers.get("link")).toBe(`<${scanUrl(`/records/${ID}/graphql`)}>; rel="describedby"`);
    expect(await res.json()).toEqual({ data: { taggingRecord: record(), _meta: META } });
  });

  it("serves the GraphQL page with the declared query and its variables", async () => {
    const res = await graphqlGET(req(`${ID}/graphql`), ctx(ID));
    expect(res.status).toBe(200);
    expect(res.headers.get("x-robots-tag")).toBe("noindex, follow");
    const html = await res.text();
    expect(html).toContain(`<link rel="canonical" href="${scanUrl(`/records/${ID}/graphql`)}">`);
    expect(html).toContain(`<a href="${scanUrl(`/records/${ID}/graphql`)}" aria-current="page">GraphQL</a>`);
    expect(html).toContain('<pre translate="no"><code>query Record($id: ID!) {');
    expect(html).toContain(`<pre translate="no"><code>{\n  &quot;id&quot;: &quot;${ID}&quot;\n}</code></pre>`);
    expect(clientScripts(html)).toEqual([]);
  });

  it.each(["abc", "0123", "-1", "1.5", "1e3", `${ID}0`.repeat(2)])(
    "404s a malformed id %s without reading the subgraph",
    async (id) => {
      const res = await recordGET(req(id), ctx(id));
      expect(res.status).toBe(404);
      expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
      expect(await res.text()).toContain("<h1>404 Not found</h1>");
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it("404s an absent record on every view; JSON gets the envelope", async () => {
    const html = await recordGET(req("123"), ctx("123"));
    expect(html.status).toBe(404);
    expect(await html.text()).toContain("<p>No tagging record 123 on Base Sepolia.</p>");

    const json = await recordGET(req("123.json"), ctx("123.json"));
    expect(json.status).toBe(404);
    expect(json.headers.get("content-type")).toBe("application/json");
    expect(json.headers.get("link")).toBe(`<${scanUrl("/records/123/graphql")}>; rel="describedby"`);
    expect(await json.json()).toEqual({
      error: {
        status: 404,
        code: "not_found",
        message: "No tagging record 123 on Base Sepolia.",
        retryable: false,
        indexedBlock: META.block.number,
      },
    });

    expect((await graphqlGET(req("123/graphql"), ctx("123"))).status).toBe(404);
    const malformedJson = await recordGET(req("x.json"), ctx("x.json"));
    expect(malformedJson.status).toBe(404);
    expect(malformedJson.headers.get("content-type")).toBe("application/json");
  });

  it("answers 405 in JSON on .json and in HTML on the page", async () => {
    const json = recordPOST(req(`${ID}.json`), ctx(`${ID}.json`));
    expect(json.status).toBe(405);
    expect(json.headers.get("content-type")).toBe("application/json");
    expect(json.headers.get("link")).toBe(`<${scanUrl(`/records/${ID}/graphql`)}>; rel="describedby"`);
    const page = recordPOST(req(ID), ctx(ID));
    expect(page.status).toBe(405);
    expect(page.headers.get("content-type")).toBe("text/html; charset=utf-8");
  });
});
