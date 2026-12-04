// @vitest-environment node
/**
 * The targets list and the target page (PLAIN-HTML.md §6, §7, §8;
 * `ets-o1lk.8`) against an in-memory subgraph: exact markup, Tagscan's
 * selection and its labeling, every observation classification, hostile
 * producer text, a non-http URI, cursor paging of observations, the JSON
 * pass-through and GraphQL page, and the 404s.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { GET as listAtomGET } from "@/app/targets.atom/route";
import { GET as listJsonGET } from "@/app/targets.json/route";
import { GET as targetGraphqlGET } from "@/app/targets/[id]/graphql/route";
import { GET as targetGET, POST as targetPOST } from "@/app/targets/[id]/route";
import { GET as listGraphqlGET } from "@/app/targets/graphql/route";
import { GET as listGET } from "@/app/targets/route";
import { SELECTION_POLICY_COPY, SELECTION_POLICY_VERSION } from "@/lib/observations";
import { CONSUMER_POLICIES } from "@/lib/plain/concepts";
import { escapeHtml } from "@/lib/plain/html";
import { TARGET_QUERY } from "@/lib/plain/queries";
import { type PlainObservation, type TargetPageTarget, observationRow, selectionBlock } from "@/lib/plain/target-page";
import type { TargetsRow } from "@/lib/plain/targets";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { META, NOW, answer, stubListSubgraph } from "./helpers/plain-list-subgraph";
import { HOSTILE, clientScripts, headTexts } from "./helpers/plain-scripts";
const DOC = readFileSync(resolve(__dirname, "../../../docs/design/PLAIN-HTML.md"), "utf8");
const squash = (s: string) => s.replace(/\s+/g, " ").trim();

const TAGGER = "0xfa8a61d4d5fa9743e640a21ba95c4913ff2a2b18";
const CHANNEL = "0x2a847d17a9b144f186775afc3f73966310424629";
const TX = "0x5aa6a89b3d44297c695061c8e5f9bb1cd9f995d9a71bc5b53380926289bcbefb";
const TARGET_ID = "114160714298935596023826269865944905225944167591834721877466134763650699067322";
const ORIGIN = "https://sepolia.scan.ets.xyz";

type Obs = PlainObservation & { target: string };

/** An observation of `target`: `i` sets its tx hash, block, time and log index. */
function observation(i: number, over: Partial<Obs> = {}): Obs {
  const tx = `0x${(i + 1).toString(16).padStart(64, "0")}`;
  return {
    id: `${tx}00000000`,
    target: TARGET_ID,
    tagger: TAGGER,
    channel: CHANNEL,
    attributionMode: "ASSERTED",
    attributionRank: 0,
    classification: "VALID",
    transactionHash: tx,
    logIndex: "0",
    blockNumber: String(64000000 + i),
    timestamp: String(1795000000 + i * 60),
    title: `Title ${i}`,
    description: null,
    image: null,
    contentType: null,
    semanticType: null,
    publishedAt: null,
    language: null,
    contentDigest: null,
    targetDataVersion: 1,
    targetDataHash: `0x${"ab".repeat(32)}`,
    targetData: "0x7b7d",
    targetDataFeeWei: "100000000000000",
    feeSponsorUser: { id: TAGGER },
    taggingRecordOperation: { id: `${tx}3f000000`, action: "CREATE", taggingRecord: { id: "81639" } },
    ...over,
  };
}

/** The `target` object as the subgraph answers TARGET_QUERY: newest-10 window plus per-rank VALID windows. */
function targetObject(observations: readonly Obs[], over: Partial<TargetPageTarget> = {}): TargetPageTarget {
  const newest = answer(observations, "blockNumber", { first: 10, orderDirection: "desc", where: {} });
  const rank = (r: number) =>
    answer(
      observations.filter((o) => o.classification === "VALID" && o.attributionRank === r),
      "blockNumber",
      { first: 5, orderDirection: "desc", where: {} },
    );
  return {
    id: TARGET_ID,
    targetURI: "https://ethereum.org/en/roadmap/",
    targetType: "URL",
    created: "1795566352",
    taggingRecordCount: "1",
    targetDataObservationCount: String(observations.length),
    targetDataObservations: newest,
    rank2: rank(2),
    rank1: rank(1),
    rank0: rank(0),
    taggingRecords: [
      {
        id: "81639",
        txnHash: TX,
        recordType: "bookmark",
        timestamp: "1795566352",
        gasCostWei: "6505038000000",
        totalFeeWei: "300000000000000",
        lastOperationId: null,
        tags: [{ id: "1", displayVersion: "#ountlive", status: "REGISTERED", coinAddress: null }],
        taggerUser: { id: TAGGER },
        channel: { id: CHANNEL, name: "ETSChannel" },
        operations: [
          {
            id: `${TX}3f000000`,
            action: "CREATE",
            blockNumber: "64000000",
            timestamp: "1795566352",
            transactionHash: TX,
          },
        ],
      },
    ],
    ...over,
  };
}

/** Stubs `fetch` with a subgraph answering TARGET_QUERY for one target (or none). */
function stubTargetSubgraph(target: TargetPageTarget | null, observations: readonly Obs[]) {
  const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
    const { query, variables } = JSON.parse(String(init.body));
    if (!variables) return Response.json({ data: { _meta: META } });
    if (query !== TARGET_QUERY) throw new Error(`unexpected query ${query}`);
    const known = target && variables.id === target.id;
    return Response.json({
      data: {
        target: known ? target : null,
        targetDataObservations: known ? answer(observations, "blockNumber", variables) : [],
        _meta: META,
      },
    });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const pageReq = (segment: string, query = "") =>
  targetGET(new Request(`http://localhost/targets/${segment}${query}`), { params: { id: segment } });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW * 1000);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("selection policy version", () => {
  it("is stated in the Concepts policy entry", () => {
    expect(CONSUMER_POLICIES[0].version).toBe(SELECTION_POLICY_VERSION);
  });
});

describe("§6 selection block", () => {
  it("renders the doc's block exactly for the doc's example", () => {
    const block = /Target page selection block:\n\n```html\n([\s\S]*?)```/.exec(DOC)?.[1] ?? "";
    const selected = observation(0, {
      id: `${TX}00000000`,
      transactionHash: TX,
      attributionMode: "IMPLICIT_SELF",
      attributionRank: 2,
      timestamp: "1795566352",
      title: "Ethereum roadmap",
      description: "ets-ount.15 live smoke observation",
    });
    const target = targetObject([selected]);
    const html = selectionBlock(target, new Set([`o-${TX}00000000`])).replaceAll(
      `${ORIGIN}/users/`,
      "https://sepolia.scan.ets.xyz/users/",
    );
    expect(html).toBe(block.trimEnd());
  });

  it("selects by attribution rank over a newer weaker observation, and skips MALFORMED", async () => {
    const strong = observation(1, { attributionMode: "SELF", attributionRank: 2, title: "Strong" });
    const weak = observation(5, { title: "Newer weak" });
    const malformed = observation(9, { classification: "MALFORMED", attributionRank: 2, title: null });
    const all = [strong, weak, malformed];
    stubTargetSubgraph(targetObject(all), all);
    const html = await (await pageReq(TARGET_ID)).text();
    expect(html).toContain('<dt>Title</dt><dd><cite><bdi dir="auto">Strong</bdi></cite></dd>');
    expect(html).toContain(`<dt>Observation</dt><dd><a href="#o-${strong.id}" translate="no">`);
    const selectedRows = [...html.matchAll(/<tr id="(o-[^"]+)">\n<th[^\n]*\n<td>[^\n]*Tagscan's selection/g)];
    expect(selectedRows.map((m) => m[1])).toEqual([`o-${strong.id}`]);
  });

  it("states None submitted, and None selected when no observation is VALID", () => {
    expect(selectionBlock(targetObject([]), new Set())).toContain("</dl>\n<p>None submitted.</p>\n</section>");
    const bad = [observation(1, { classification: "UNKNOWN", title: null })];
    expect(selectionBlock(targetObject(bad), new Set())).toContain("<p>None selected. No observation is VALID.</p>");
  });

  it("names the policy and its version, and shows the id as text when its row is not on the page", () => {
    const o = observation(1, { attributionRank: 2, attributionMode: "SELF" });
    const html = selectionBlock(targetObject([o]), new Set());
    expect(html).toContain(`<p>${SELECTION_POLICY_COPY}</p>\n<dl>\n<dt>Policy version</dt><dd>1</dd>`);
    expect(html).toContain(`<dt>Observation</dt><dd><code translate="no"><data value="${o.id}">`);
  });
});

describe("observation rows", () => {
  it("renders every provenance column exactly", () => {
    const o = observation(0, {
      id: `${TX}41000000`,
      transactionHash: TX,
      logIndex: "65",
      attributionMode: "SELF",
      attributionRank: 2,
      blockNumber: "64870000",
      timestamp: "1795566352",
      title: "Ethereum roadmap",
      description: "ets-ount.15 live smoke observation",
      language: "en",
    });
    const row = observationRow(o, o.id);
    expect(row.id).toBe(`o-${TX}41000000`);
    const short = (v: string) => `<data value="${v}">${v.slice(0, 6)}…${v.slice(-4)}</data>`;
    const user = `<a href="${ORIGIN}/users/${TAGGER}"><code translate="no">${short(TAGGER)}</code></a>`;
    const tx = `<a href="https://sepolia.basescan.org/tx/${TX}" rel="external">${short(TX)}</a>`;
    expect(row.cells).toEqual([
      `<th scope="row"><a href="#o-${TX}41000000" translate="no">${short(`${TX}41000000`)}</a></th>`,
      `<td><data value="VALID">Valid</data><br><small>Tagscan's selection</small></td>`,
      `<td>${tx}<br>Log index 65</td>`,
      `<td><a href="${ORIGIN}/records/81639" translate="no">81639</a><br><data value="CREATE">Create</data></td>`,
      `<td>${user}</td>`,
      `<td><a href="${ORIGIN}/channels/${CHANNEL}"><code translate="no">${short(CHANNEL)}</code></a></td>`,
      `<td><data value="SELF">Self</data><br>Rank 2</td>`,
      "<td>1</td>",
      `<td>${short(`0x${"ab".repeat(32)}`)}</td>`,
      "<td>64870000</td>",
      '<td><time datetime="2026-11-25T00:25:52Z">2026-11-25 00:25</time></td>',
      `<td><data value="100000000000000">0.0001 ETH</data><br>paid by ${user}</td>`,
      `<td><dl>
<dt>Title</dt><dd><cite><bdi dir="auto">Ethereum roadmap</bdi></cite></dd>
<dt>Description</dt><dd>
<blockquote cite="https://sepolia.basescan.org/tx/${TX}">
<p><bdi dir="auto">ets-ount.15 live smoke observation</bdi></p>
</blockquote>
<p>Submitted in tx ${tx}</p>
</dd>
<dt>Language</dt><dd><bdi dir="auto" translate="no">en</bdi></dd>
<dt>Bytes</dt><dd>2 bytes: <code translate="no">0x7b7d</code></dd>
</dl></td>`,
    ]);
  });

  it.each([
    ["MALFORMED", "Malformed"],
    ["UNKNOWN", "Unknown"],
  ] as const)("labels %s, shows no parsed field and keeps the bytes", (classification, label) => {
    const o = observation(2, { classification, title: "ignored", targetDataVersion: 2 });
    const row = observationRow(o, null);
    expect(row.cells[1]).toBe(`<td><data value="${classification}">${label}</data></td>`);
    expect(row.cells[7]).toBe("<td>2</td>");
    expect(row.cells[12]).toBe(
      '<td><p>Not parsed.</p>\n<dl>\n<dt>Bytes</dt><dd>2 bytes: <code translate="no">0x7b7d</code></dd>\n</dl></td>',
    );
  });

  it("states none for an observation whose input changed no record, and no sponsor for a zero fee", () => {
    const o = observation(3, { taggingRecordOperation: null, feeSponsorUser: null, targetDataFeeWei: "0" });
    const row = observationRow(o, null);
    expect(row.cells[3]).toBe("<td>none</td>");
    expect(row.cells[11]).toBe('<td><data value="0">0 ETH</data></td>');
  });

  it("escapes hostile title, description and parsed text, and never links an image URI", () => {
    const o = observation(4, {
      title: '<script>alert(1)</script>"',
      description: "</blockquote><img src=x onerror=alert(1)>‮gnp.exe",
      image: "javascript:alert(1)",
    });
    const cell = observationRow(o, null).cells[12];
    expect(cell).toContain('<cite><bdi dir="auto">&lt;script&gt;alert(1)&lt;/script&gt;&quot;</bdi></cite>');
    expect(cell).toContain('<p><bdi dir="auto">&lt;/blockquote&gt;&lt;img src=x onerror=alert(1)&gt;‮gnp.exe</bdi></p>');
    expect(cell).toContain('<dt>Image</dt><dd><bdi dir="auto" translate="no">javascript:alert(1)</bdi></dd>');
    expect(cell).not.toMatch(/<script|<img|href="javascript/);
  });
});

describe("GET /targets/<id>", () => {
  it("renders the target page with zero client script, its fields, views and records", async () => {
    const o = observation(1, { attributionMode: "SELF", attributionRank: 2, title: "Roadmap" });
    const fetchMock = stubTargetSubgraph(targetObject([o]), [o]);
    const res = await pageReq(TARGET_ID);
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(res.headers.get("etag")).toMatch(/^W\/"b64907247-/);
    expect(clientScripts(html)).toEqual([]);
    expect(html).not.toContain("application/ld+json");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(fetchMock.mock.calls[0][1].body)).variables).toEqual({
      id: TARGET_ID,
      first: 50,
      orderDirection: "desc",
      where: { target: TARGET_ID },
    });
    const page = `${ORIGIN}/targets/${TARGET_ID}`;
    expect(headTexts(html)).toMatchObject({
      title: "Target https://ethereum.org/en/roadmap/ - Tagscan",
      description:
        "Target on the Ethereum Tag Service, Base Sepolia. Tagging records: 1. Target data observations: 1. URI: https://ethereum.org/en/roadmap/",
    });
    expect(html).toContain(
      '<h1>Target <bdi dir="auto" translate="no">https:/<wbr>/<wbr>ethereum.org/<wbr>en/<wbr>roadmap/<wbr></bdi></h1>',
    );
    expect(html).toContain(`<dl>
<dt>Id</dt><dd><code translate="no">${TARGET_ID}</code></dd>
<dt>URI</dt><dd><a href="https://ethereum.org/en/roadmap/" rel="external nofollow" translate="no"><bdi dir="auto">https:/<wbr>/<wbr>ethereum.org/<wbr>en/<wbr>roadmap/<wbr></bdi></a></dd>
<dt>Target type</dt><dd><data value="URL">Url</data></dd>
<dt>Created</dt><dd><time datetime="2026-11-25T00:25:52Z">2026-11-25 00:25 UTC</time></dd>
<dt>Tagging records</dt><dd>1</dd>
<dt>Target data observations</dt><dd>1</dd>
</dl>`);
    expect(html).toContain(`<link rel="canonical" href="${page}">`);
    expect(html).toContain(
      `<link rel="alternate" type="application/json" href="${page}.json" title="Target-data observations as JSON">`,
    );
    expect(html).not.toContain("application/atom+xml");
    expect(html).toContain(
      `<p>View: <a href="${page}" aria-current="page">Table</a> | <a href="${page}.json">JSON</a> | <a href="${page}/graphql">GraphQL</a></p>`,
    );
    expect(html).toContain(
      '<table class="observations" tabindex="0">\n<caption>Target-data observations, newest first</caption>',
    );
    expect(html).toContain(
      '<table class="records" tabindex="0">\n<caption>Tagging records citing this target, newest first</caption>',
    );
    expect(html).toContain(`<a href="${ORIGIN}/targets" aria-current="true">Targets</a>`);
    expect(html.indexOf("<h2>Tagscan's selection</h2>")).toBeLessThan(html.indexOf("<h2>Observations</h2>"));
    expect(html.indexOf("<h2>Observations</h2>")).toBeLessThan(html.indexOf("<h2>Tagging records</h2>"));
  });

  it("§5.5: a hostile 10 KB URI is cleaned, cut at 200 code points and last in the description", async () => {
    stubTargetSubgraph(targetObject([], { targetURI: HOSTILE.uri }), []);
    const html = await (await pageReq(TARGET_ID)).text();
    const head = headTexts(html);
    expect(head.title).toBe(escapeHtml(`Target ${HOSTILE.uriClean} - Tagscan`));
    expect(head.description).toBe(
      escapeHtml(
        `Target on the Ethereum Tag Service, Base Sepolia. Tagging records: 1. Target data observations: 0. URI: ${HOSTILE.uriClean}`,
      ),
    );
    expect(head.ogTitle).toBe(head.title);
    expect(head.ogDescription).toBe(head.description);
    expect(html.slice(0, html.indexOf("</head>"))).not.toContain("‮");
    expect(clientScripts(html)).toEqual([]);
  });

  it("states the URI as text when it is not http(s)", async () => {
    const target = targetObject([], { targetURI: "ipfs://bafy/x?y=1" });
    stubTargetSubgraph(target, []);
    const html = await (await pageReq(TARGET_ID)).text();
    expect(html).toContain(
      '<dt>URI</dt><dd><bdi dir="auto" translate="no">ipfs:/<wbr>/<wbr>bafy/<wbr>x?<wbr>y=<wbr>1</bdi></dd>',
    );
    expect(html).not.toContain('rel="external nofollow"');
    expect(html).toContain("<caption>No observations</caption>");
  });

  it("pages observations by block, with no gap or repeat across a block tie", async () => {
    // Seven observations per block (ties straddle both page boundaries), four blocks per second.
    const all = Array.from({ length: 120 }, (_, i) =>
      observation(i, {
        blockNumber: String(64000000 + Math.floor(i / 7)),
        timestamp: String(1795000000 + Math.floor(i / 28)),
      }),
    );
    stubTargetSubgraph(targetObject(all), all);
    const ids: string[] = [];
    let query: string | undefined = "";
    for (let n = 0; n < 4 && query !== undefined; n++) {
      const html = await (await pageReq(TARGET_ID, query)).text();
      ids.push(...[...html.matchAll(/<tr id="o-(0x[0-9a-f]+)">/g)].map((m) => m[1]));
      query = /<link rel="next" href="[^"?]*(\?before=[^"]+)">/.exec(html)?.[1];
    }
    const expected = answer(all, "blockNumber", { first: 1000, orderDirection: "desc", where: {} }).map((o) => o.id);
    expect(ids).toEqual(expected);
  });

  it("lists a newer block first when two blocks share a second, and cursors on the block number", async () => {
    // The older block's observation has the larger id: a timestamp order would tie and list it first.
    const older = observation(9, { blockNumber: "64000100", timestamp: "1795566352" });
    const newer = observation(1, { blockNumber: "64000101", timestamp: "1795566352" });
    const fetchMock = stubTargetSubgraph(targetObject([older, newer]), [older, newer]);
    const html = await (await pageReq(TARGET_ID)).text();
    const rows = [...html.matchAll(/<tr id="o-(0x[0-9a-f]+)">/g)].map((m) => m[1]);
    expect(rows).toEqual([newer.id, older.id]);
    expect(TARGET_QUERY).toContain(
      "targetDataObservations(first: $first, where: $where, orderBy: blockNumber, orderDirection: $orderDirection)",
    );
    await pageReq(TARGET_ID, `?before=64000101:${newer.id}`);
    expect(JSON.parse(String(fetchMock.mock.calls[1][1].body)).variables.where).toEqual({
      and: [
        { target: TARGET_ID },
        { or: [{ blockNumber_lt: "64000101" }, { blockNumber: "64000101", id_lt: newer.id }] },
      ],
    });
  });

  it("passes the subgraph response through as JSON with continuation links", async () => {
    const all = Array.from({ length: 60 }, (_, i) => observation(i));
    stubTargetSubgraph(targetObject(all), all);
    const res = await pageReq(`${TARGET_ID}.json`);
    const body = await res.json();
    expect(res.headers.get("content-type")).toBe("application/json");
    expect(res.headers.get("ets-chain-id")).toBe("84532");
    // ets-zpdc.1: a target's page, .json and GraphQL page are held at the edge for five minutes.
    const FIVE_MINUTES = "public, max-age=0, s-maxage=300, stale-while-revalidate=3600";
    expect(res.headers.get("cache-control")).toBe(FIVE_MINUTES);
    const page = await pageReq(TARGET_ID);
    expect(page.status).toBe(200);
    expect(page.headers.get("cache-control")).toBe(FIVE_MINUTES);
    const graphql = await targetGraphqlGET(new Request(`http://localhost/targets/${TARGET_ID}/graphql`), {
      params: { id: TARGET_ID },
    });
    expect(graphql.headers.get("cache-control")).toBe(FIVE_MINUTES);
    expect(body.data.targetDataObservations).toHaveLength(50);
    expect(Object.keys(body.data.targetDataObservations[0])).toEqual(
      expect.arrayContaining([
        "id",
        "tagger",
        "channel",
        "attributionMode",
        "attributionRank",
        "classification",
        "transactionHash",
        "logIndex",
        "blockNumber",
        "timestamp",
        "targetDataVersion",
        "targetDataHash",
        "targetData",
        "targetDataFeeWei",
        "feeSponsorUser",
        "taggingRecordOperation",
      ]),
    );
    const link = res.headers.get("link") ?? "";
    expect(link).toContain(`<${ORIGIN}/targets/${TARGET_ID}.json?before=`);
    expect(link).toContain(`<${ORIGIN}/targets/${TARGET_ID}/graphql>; rel="describedby"`);
  });

  it("shows the GraphQL page with the target's variables", async () => {
    stubTargetSubgraph(targetObject([]), []);
    const res = await targetGraphqlGET(new Request(`http://localhost/targets/${TARGET_ID}/graphql`), {
      params: { id: TARGET_ID },
    });
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(html).toContain("query Target($id: ID!");
    expect(html).toContain(`&quot;id&quot;: &quot;${TARGET_ID}&quot;`);
    expect(html).toContain(`&quot;target&quot;: &quot;${TARGET_ID}&quot;`);
  });

  it("answers 404 for an absent target, in HTML and JSON", async () => {
    stubTargetSubgraph(null, []);
    const html = await pageReq("42");
    expect(html.status).toBe(404);
    expect(await html.text()).toContain("<p>No target 42 on Base Sepolia.</p>");
    const json = await pageReq("42.json");
    expect(json.status).toBe(404);
    expect((await json.json()).error).toMatchObject({ code: "not_found", indexedBlock: 64907247 });
  });

  it.each(["abc", "012", "1.atom", "-1", `${"9".repeat(79)}`])(
    "answers 404 for malformed id %s without a read",
    async (seg) => {
      const fetchMock = stubTargetSubgraph(targetObject([]), []);
      const res = await pageReq(seg);
      expect(res.status).toBe(404);
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it("answers 400 to a malformed observation cursor and 405 JSON to POST on .json", async () => {
    stubTargetSubgraph(targetObject([]), []);
    expect((await pageReq(TARGET_ID, "?before=1:0x12")).status).toBe(400);
    const post = targetPOST(new Request(`http://localhost/targets/${TARGET_ID}.json`, { method: "POST" }), {
      params: { id: `${TARGET_ID}.json` },
    });
    expect(post.status).toBe(405);
    expect(post.headers.get("content-type")).toBe("application/json");
  });
});

/** A targets-list row as TARGETS_QUERY returns it. */
function targetsRow(i: number, over: Partial<TargetsRow> = {}): TargetsRow {
  return {
    id: String(1000 + i),
    targetURI: `https://warpcast.com/~/conversations/0x${i.toString(16).padStart(40, "0")}`,
    targetType: "UNKNOWN",
    created: String(1795000000 + i * 60),
    taggingRecordCount: "1",
    targetDataObservationCount: "0",
    targetDataObservations: [],
    rank2: [],
    rank1: [],
    rank0: [],
    latestRecord: [{ id: String(5000 + i), timestamp: String(1795000000 + i * 60) }],
    ...over,
  };
}

describe("GET /targets", () => {
  const titled = observation(0, { attributionMode: "IMPLICIT_SELF", attributionRank: 2, timestamp: "1795566352" });
  const ROWS = [
    targetsRow(1, {
      targetDataObservationCount: "1",
      targetDataObservations: [titled],
      rank2: [titled],
      latestRecord: [],
    }),
    targetsRow(2),
  ];

  it("renders the M1 targets table: §6 labels with the selection line, counts and times, no popover", async () => {
    stubListSubgraph(ROWS, "targets", "created");
    const res = await listGET(new Request("http://localhost/targets"));
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(clientScripts(html)).toEqual([]);
    expect(html).toContain(
      '<tr><th scope="col">Target</th><th scope="col">Title or URI</th><th scope="col">Records</th><th scope="col">Observations</th><th scope="col">Created (UTC)</th><th scope="col">Latest record (UTC)</th></tr>',
    );
    const user = `<a href="${ORIGIN}/users/${TAGGER}"><code translate="no"><data value="${TAGGER}">0xfa8a…2b18</data></code></a>`;
    expect(html).toContain(`<tr>
<th scope="row"><a href="${ORIGIN}/targets/1002" translate="no">1002</a></th>
<td><a href="${ORIGIN}/targets/1002"><bdi dir="auto" translate="no">https:/<wbr>/<wbr>warpcast.com/<wbr>~/<wbr>conversations/<wbr>0x0000000000000000000000000000000000000002</bdi></a></td>
<td>1</td>
<td>0</td>
<td><time datetime="2026-11-18T11:08:40Z">2026-11-18 11:08</time></td>
<td><a href="${ORIGIN}/records/5002"><time datetime="2026-11-18T11:08:40Z">2026-11-18 11:08</time></a></td>
</tr>`);
    expect(html).toContain(`<td><a href="${ORIGIN}/targets/1001"><cite><bdi dir="auto">Title 0</bdi></cite></a><br>
<small>Tagscan's selection, submitted by ${user}, <data value="IMPLICIT_SELF">Implicit self</data>, observed <time datetime="2026-11-25T00:25:52Z">2026-11-25 00:25 UTC</time></small></td>`);
    expect(html).toContain("<td>none</td>");
    expect(html).not.toContain("popover");
    expect(html).toContain(`policy version ${SELECTION_POLICY_VERSION}. ${SELECTION_POLICY_COPY}`);
    expect(html).toContain('"name": "ETS targets, Base Sepolia"');
    expect(html).toContain('<table class="targets" tabindex="0">\n<caption>Targets, newest first</caption>');
  });

  it("offers JSON, GraphQL and Atom views of the same rows", async () => {
    stubListSubgraph(ROWS, "targets", "created");
    const json = await (await listJsonGET(new Request("http://localhost/targets.json"))).json();
    expect(json.data.targets.map((t: TargetsRow) => t.id)).toEqual(["1002", "1001"]);
    expect(json.data.targets[1].latestRecord).toEqual([]);
    const atom = await (await listAtomGET(new Request("http://localhost/targets.atom"))).text();
    expect(atom).toContain(
      "<title>https://warpcast.com/~/conversations/0x0000000000000000000000000000000000000002</title>",
    );
    expect(atom).toContain(
      '<link rel="related" href="https://warpcast.com/~/conversations/0x0000000000000000000000000000000000000002"/>',
    );
    const graphql = await (await listGraphqlGET(new Request("http://localhost/targets/graphql"))).text();
    expect(graphql).toContain("latestRecord: taggingRecords(first: 1");
  });
});

describe("§7 target page query", () => {
  it("is recorded in PLAIN-HTML.md exactly", () => {
    const section = DOC.slice(DOC.indexOf("### Target page"), DOC.indexOf("## 8. List views"));
    const block = /```graphql\n([\s\S]*?)```/.exec(section)?.[1] ?? "";
    expect(squash(block)).toBe(squash(TARGET_QUERY));
  });
});
