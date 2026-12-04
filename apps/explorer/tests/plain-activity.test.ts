// @vitest-environment node
/**
 * The Activity page (PLAIN-HTML.md §8.1, bead ets-o1lk.5) on fixture records,
 * asserted against the exact catalog markup: a titled target with its M6
 * line and P5 popover, a tokenized tag (M5), a REMOVE with an empty tag set
 * (M8), an untitled target, a channel with an empty name (M1), a null cost
 * (M9), and a repeated target reusing its popover (P5). The generic views,
 * cursors and headers are covered in plain-views.test.ts.
 */
import { GET as tableGET } from "@/app/activity/route";
import { SELECTION_POLICY_COPY } from "@/lib/observations";
import { ACTIVITY, ACTIVITY_COLUMNS, ACTIVITY_INTRO, type ActivityRow } from "@/lib/plain/activity";
import { scanUrl } from "@/lib/plain/http";
import { COLUMN_SETS } from "@/lib/plain/list";
import { RESTACK_STYLESHEET_HREF } from "@/lib/plain/shell";
import type { ObservationDisplayData } from "@/lib/subgraph";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NOW, stubListSubgraph } from "./helpers/plain-list-subgraph";
import { clientScripts } from "./helpers/plain-scripts";

/** Catalog URL on the canonical origin → the same path through `scanUrl`. */
function preview(html: string): string {
  return html.replace(/https:\/\/sepolia\.scan\.ets\.xyz(\/[^"\s<]*)/g, (_, path: string) => scanUrl(path));
}

const RECORD_ID = "81639033491039322280286806452557286093792368146561654840947354462816074287106";
const REMOVED_ID = "81639033491039322280286806452557286093792368146561654840947354462816074287107";
const REPEAT_ID = "81639033491039322280286806452557286093792368146561654840947354462816074287108";
const TITLED_TARGET = "114160714298935596023826269865944905225944167591834721877466134763650699067322";
const URI_TARGET = "111227786253723435953350062659287167311711247785971524451904856702701475758971";
const TAGGER = "0xfa8a61d4d5fa9743e640a21ba95c4913ff2a2b18";
const CHANNEL = "0x2a847d17a9b144f186775afc3f73966310424629";
const UNNAMED_CHANNEL = "0x9e4ed13e31cdbf45886ec52308aa013367ba34b6";
const TX = "0x5aa6a89b3d44297c695061c8e5f9bb1cd9f995d9a71bc5b53380926289bcbefb";
const REMOVE_TX = "0x1111111111111111111111111111111111111111111111111111111111111111";
const CREATED = 1795566352;

const OBSERVATION: ObservationDisplayData = {
  id: `${TX}00000000`,
  tagger: TAGGER,
  channel: CHANNEL,
  attributionMode: "IMPLICIT_SELF",
  attributionRank: 2,
  classification: "VALID",
  transactionHash: TX,
  logIndex: "0",
  blockNumber: "64000000",
  timestamp: String(CREATED),
  title: "Ethereum roadmap",
  description: "ets-ount.15 live smoke observation",
  image: null,
  contentType: null,
  semanticType: null,
  publishedAt: null,
  language: null,
  contentDigest: null,
};

const titledTarget = {
  id: TITLED_TARGET,
  targetURI: "https://ethereum.org/en/roadmap/",
  targetDataObservationCount: "1",
  targetDataObservations: [OBSERVATION],
  rank2: [OBSERVATION],
  rank1: [],
  rank0: [],
};

const TAGGED: ActivityRow = {
  id: RECORD_ID,
  txnHash: TX,
  recordType: "bookmark",
  timestamp: String(CREATED),
  gasCostWei: "6505038000000",
  totalFeeWei: "300000000000000",
  lastOperationId: `${TX}00000000`,
  tags: [
    { id: "1", displayVersion: "#ountlive", status: "REGISTERED", coinAddress: null },
    {
      id: "2",
      displayVersion: "#ethereum",
      status: "TOKENIZED",
      coinAddress: "0x5ad6f0ad81bb38ddc09edbf7b817c476796e7a88",
    },
  ],
  target: titledTarget,
  taggerUser: { id: TAGGER },
  channel: { id: CHANNEL, name: "ETSChannel" },
  operations: [
    { id: `${TX}00000000`, action: "CREATE", blockNumber: "64000000", timestamp: String(CREATED), transactionHash: TX },
  ],
};

const REMOVED: ActivityRow = {
  id: REMOVED_ID,
  txnHash: TX,
  recordType: "bookmark",
  timestamp: String(CREATED - 60),
  gasCostWei: null,
  totalFeeWei: "300000000000000",
  lastOperationId: `${REMOVE_TX}01000000`,
  tags: [],
  target: {
    id: URI_TARGET,
    targetURI: "https://warpcast.com/~/conversations/0xc6a2379c4e176b1eb13ee244aecb4974e33b2181",
    targetDataObservationCount: "0",
    targetDataObservations: [],
    rank2: [],
    rank1: [],
    rank0: [],
  },
  taggerUser: { id: TAGGER },
  channel: { id: UNNAMED_CHANNEL, name: "" },
  operations: [
    {
      id: `${REMOVE_TX}01000000`,
      action: "REMOVE",
      blockNumber: "64000100",
      timestamp: String(CREATED),
      transactionHash: REMOVE_TX,
    },
    {
      id: `${TX}00000000`,
      action: "CREATE",
      blockNumber: "64000000",
      timestamp: String(CREATED - 60),
      transactionHash: TX,
    },
  ],
};

/** A second record on the titled target: its details button reuses the first row's popover. */
const REPEAT: ActivityRow = { ...TAGGED, id: REPEAT_ID, timestamp: String(CREATED - 120) };

const ROW_HEADER = `<th scope="row"><a href="https://sepolia.scan.ets.xyz/records/81639033491039322280286806452557286093792368146561654840947354462816074287106" translate="no"><data value="81639033491039322280286806452557286093792368146561654840947354462816074287106">816390…7106</data></a></th>`;
const TAGGER_CELL = `<td><a href="https://sepolia.scan.ets.xyz/users/0xfa8a61d4d5fa9743e640a21ba95c4913ff2a2b18"><code translate="no"><data value="0xfa8a61d4d5fa9743e640a21ba95c4913ff2a2b18">0xfa8a…2b18</data></code></a></td>`;
const TITLED_LABEL = `<td><a href="https://sepolia.scan.ets.xyz/targets/114160714298935596023826269865944905225944167591834721877466134763650699067322"><cite><bdi dir="auto">Ethereum roadmap</bdi></cite></a><br>
<small>Tagscan's selection, submitted by <a href="https://sepolia.scan.ets.xyz/users/0xfa8a61d4d5fa9743e640a21ba95c4913ff2a2b18"><code translate="no"><data value="0xfa8a61d4d5fa9743e640a21ba95c4913ff2a2b18">0xfa8a…2b18</data></code></a>, <data value="IMPLICIT_SELF">Implicit self</data>, observed <time datetime="2026-11-25T00:25:52Z">2026-11-25 00:25 UTC</time></small><br>
<button type="button" popovertarget="t-114160714298935596023826269865944905225944167591834721877466134763650699067322">details</button>`;
const TITLED_POPOVER = `<div popover id="t-114160714298935596023826269865944905225944167591834721877466134763650699067322">
<dl>
<dt>URI</dt><dd><a href="https://ethereum.org/en/roadmap/" rel="external nofollow" translate="no"><bdi dir="auto">https:/<wbr>/<wbr>ethereum.org/<wbr>en/<wbr>roadmap/<wbr></bdi></a></dd>
<dt>Target data observations</dt><dd>1</dd>
</dl>
<p><a href="https://sepolia.scan.ets.xyz/targets/114160714298935596023826269865944905225944167591834721877466134763650699067322">Open target page</a></p>
<button type="button" popovertarget="t-114160714298935596023826269865944905225944167591834721877466134763650699067322" popovertargetaction="hide">Close</button>
</div></td>`;
const TAGS_CELL = `<td><a href="https://sepolia.scan.ets.xyz/tags/1" translate="no"><bdi dir="auto">#ountlive</bdi></a>, <mark><data value="0x5ad6f0ad81bb38ddc09edbf7b817c476796e7a88"><a href="https://sepolia.scan.ets.xyz/tags/2" translate="no"><bdi dir="auto">#ethereum</bdi></a></data></mark></td>`;

const EXPECTED_TAGGED = [
  ROW_HEADER,
  `<td><bdi dir="auto">bookmark</bdi></td>`,
  `${TITLED_LABEL}\n${TITLED_POPOVER}`,
  TAGS_CELL,
  TAGGER_CELL,
  `<td><a href="https://sepolia.scan.ets.xyz/channels/0x2a847d17a9b144f186775afc3f73966310424629" translate="no"><bdi dir="auto">ETSChannel</bdi></a></td>`,
  `<td><time datetime="2026-11-25T00:25:52Z">2026-11-25 00:25</time></td>`,
  `<td><data value="306505038000000">0.00031 ETH</data></td>`,
];

const EXPECTED_REMOVED = [
  `<th scope="row"><a href="https://sepolia.scan.ets.xyz/records/81639033491039322280286806452557286093792368146561654840947354462816074287107" translate="no"><data value="81639033491039322280286806452557286093792368146561654840947354462816074287107">816390…7107</data></a></th>`,
  `<td><bdi dir="auto">bookmark</bdi><br><data value="REMOVE">Remove</data> in tx <a href="https://sepolia.basescan.org/tx/0x1111111111111111111111111111111111111111111111111111111111111111" rel="external"><data value="0x1111111111111111111111111111111111111111111111111111111111111111">0x1111…1111</data></a></td>`,
  `<td><a href="https://sepolia.scan.ets.xyz/targets/111227786253723435953350062659287167311711247785971524451904856702701475758971"><bdi dir="auto" translate="no">https:/<wbr>/<wbr>warpcast.com/<wbr>~/<wbr>conversations/<wbr>0xc6a2379c4e176b1eb13ee244aecb4974e33b2181</bdi></a><br>
<button type="button" popovertarget="t-111227786253723435953350062659287167311711247785971524451904856702701475758971">details</button>
<div popover id="t-111227786253723435953350062659287167311711247785971524451904856702701475758971">
<dl>
<dt>URI</dt><dd><a href="https://warpcast.com/~/conversations/0xc6a2379c4e176b1eb13ee244aecb4974e33b2181" rel="external nofollow" translate="no"><bdi dir="auto">https:/<wbr>/<wbr>warpcast.com/<wbr>~/<wbr>conversations/<wbr>0xc6a2379c4e176b1eb13ee244aecb4974e33b2181</bdi></a></dd>
<dt>Target data observations</dt><dd>0</dd>
</dl>
<p><a href="https://sepolia.scan.ets.xyz/targets/111227786253723435953350062659287167311711247785971524451904856702701475758971">Open target page</a></p>
<button type="button" popovertarget="t-111227786253723435953350062659287167311711247785971524451904856702701475758971" popovertargetaction="hide">Close</button>
</div></td>`,
  "<td>none</td>",
  TAGGER_CELL,
  `<td><a href="https://sepolia.scan.ets.xyz/channels/0x9e4ed13e31cdbf45886ec52308aa013367ba34b6"><code translate="no"><data value="0x9e4ed13e31cdbf45886ec52308aa013367ba34b6">0x9e4e…34b6</data></code></a></td>`,
  `<td><time datetime="2026-11-25T00:24:52Z">2026-11-25 00:24</time></td>`,
  "<td>—</td>",
];

const EXPECTED_REPEAT = [
  `<th scope="row"><a href="https://sepolia.scan.ets.xyz/records/81639033491039322280286806452557286093792368146561654840947354462816074287108" translate="no"><data value="81639033491039322280286806452557286093792368146561654840947354462816074287108">816390…7108</data></a></th>`,
  `<td><bdi dir="auto">bookmark</bdi></td>`,
  `${TITLED_LABEL}</td>`,
  TAGS_CELL,
  TAGGER_CELL,
  EXPECTED_TAGGED[5],
  `<td><time datetime="2026-11-25T00:23:52Z">2026-11-25 00:23</time></td>`,
  EXPECTED_TAGGED[7],
];

const EXPECTED_COLUMNS = `<details>
<summary>What the columns mean</summary>
<dl>
<dt>Record</dt><dd>One tagging record. The id opens its full history.</dd>
<dt>Type</dt><dd>The record type set by the tagger or channel, such as bookmark. When the record&#39;s latest operation is a Remove, the cell adds it with its transaction; the record persists.</dd>
<dt>Target</dt><dd>What was tagged: the target-data title Tagscan selected, else the URI. Selection: strongest attribution, then newest block, then highest log index. No observation is canonical truth.</dd>
<dt>Tags</dt><dd>The tags the record holds after its latest operation, none when a Remove left no tag. Highlighted tags are tokenized.</dd>
<dt>Tagger</dt><dd>The address that tagged.</dd>
<dt>Channel</dt><dd>The channel that facilitated the record: its name, else its address.</dd>
<dt>Created (UTC)</dt><dd>Block time of the transaction that created the record.</dd>
<dt>Cost</dt><dd>Gas plus ETS protocol fees: gasCostWei + totalFeeWei, summed in wei and shown in ETH.</dd>
</dl>
</details>`;

describe("Activity rows (M1, M5, M6, M8, M9, P5)", () => {
  it("renders each fixture row's cells exactly as the catalog", () => {
    const rows = ACTIVITY.renderRows([TAGGED, REMOVED, REPEAT]);
    expect(rows[0]).toEqual(EXPECTED_TAGGED.map(preview));
    expect(rows[1]).toEqual(EXPECTED_REMOVED.map(preview));
    expect(rows[2]).toEqual(EXPECTED_REPEAT.map(preview));
  });

  it("selects over the merged rank windows, so newer weak observations cannot evict the winner", () => {
    const spam = Array.from({ length: 10 }, (_, i) => ({
      ...OBSERVATION,
      id: `0xspam${i}`,
      attributionMode: "ASSERTED" as const,
      attributionRank: 0,
      blockNumber: String(64000001 + i),
      timestamp: String(CREATED + 1 + i),
      title: "Attacker title",
    }));
    // The newest-10 window holds only spam; the winner arrives through rank2 alone.
    const evicted: ActivityRow = {
      ...TAGGED,
      target: { ...titledTarget, targetDataObservations: spam, rank2: [OBSERVATION], rank0: spam },
    };
    const [cells] = ACTIVITY.renderRows([evicted]);
    expect(cells[2]).toContain('<cite><bdi dir="auto">Ethereum roadmap</bdi></cite>');
    expect(cells[2]).not.toContain("Attacker title");
    expect(cells[2].startsWith(preview(TITLED_LABEL))).toBe(true);
  });

  it("emits one popover per target and a details button on every row", () => {
    const cells = ACTIVITY.renderRows([TAGGED, REMOVED, REPEAT]).map((r) => r[2]);
    expect(cells.map((c) => (c.match(/>details<\/button>/g) ?? []).length)).toEqual([1, 1, 1]);
    expect(cells.map((c) => (c.match(/<div popover /g) ?? []).length)).toEqual([1, 1, 0]);
  });
});

describe("Activity intro and column definitions (§8.1, P4)", () => {
  it("states the order and the tokenized highlight in one paragraph", () => {
    expect(ACTIVITY_INTRO).toBe(
      "<p>Each row is one tagging record: who tagged which target, with which tags, through which channel. Newest first by creation time. Times are UTC. Highlighted tags are tokenized.</p>",
    );
  });

  it("defines every records column, in table order, with the catalog's Record, Target and Cost text", () => {
    expect(ACTIVITY_COLUMNS).toBe(EXPECTED_COLUMNS);
    const terms = [...ACTIVITY_COLUMNS.matchAll(/<dt>([^<]*)<\/dt>/g)].map((m) => m[1]);
    expect(terms).toEqual(COLUMN_SETS.records);
    expect(SELECTION_POLICY_COPY).toBe(
      "Shown by default: strongest attribution, then newest block, then highest log index. No observation is canonical truth.",
    );
  });
});

describe("GET /activity on fixture records", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW * 1000, toFake: ["Date"] });
    stubListSubgraph([TAGGED, REMOVED, REPEAT], "taggingRecords", "timestamp");
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("renders the page in §8.1 order with the exact table and no client script", async () => {
    const res = await tableGET(new Request("http://localhost/activity"));
    const html = await res.text();
    expect(res.status).toBe(200);

    expect(html).toContain('<script type="application/ld+json">');
    expect(clientScripts(html)).toEqual([]);
    expect(html).toContain(`<link rel="stylesheet" href="${RESTACK_STYLESHEET_HREF}">`);
    expect(html).not.toContain("<style");
    expect(html).not.toContain(" style=");
    expect(html).not.toContain("<del");

    const main = /<main>\n([\s\S]*)\n<\/main>/.exec(html)?.[1] ?? "";
    const views = `<p>View: <a href="${scanUrl("/activity")}" aria-current="page">Table</a> | <a href="${scanUrl("/activity.json")}">JSON</a> | <a href="${scanUrl("/activity/graphql")}">GraphQL</a> | <a href="${scanUrl("/activity.atom")}">Atom</a></p>`;
    const head = COLUMN_SETS.records.map((l) => `<th scope="col">${l}</th>`).join("");
    const body = [EXPECTED_TAGGED, EXPECTED_REMOVED, EXPECTED_REPEAT]
      .map((cells) => `<tr>\n${cells.map(preview).join("\n")}\n</tr>\n`)
      .join("");
    const table = `<table class="records" tabindex="0">\n<caption>Tagging records, newest first</caption>\n<thead>\n<tr>${head}</tr>\n</thead>\n<tbody>\n${body}</tbody>\n</table>`;
    // Three rows are the last page: no cursor links, so no Pages nav.
    expect(main).toBe(["<h1>Activity</h1>", ACTIVITY_INTRO, views, EXPECTED_COLUMNS, table].join("\n"));
  });
});
