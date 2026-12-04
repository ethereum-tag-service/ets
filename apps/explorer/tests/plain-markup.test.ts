// @vitest-environment node
/**
 * The §5 markup catalog of docs/design/PLAIN-HTML.md, asserted exactly. Each
 * expected string is copied from the catalog; `preview()` passes its Tagscan
 * URLs through `scanUrl`, as the helpers do. Since the ets-o1lk.15 cutover
 * that is the identity, and it fails the test if `scanUrl` ever diverges.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { channelDescriptionValue, channelUrlValue } from "@/lib/plain/channels";
import { bdi, descriptionMeta, enumValue, shortValue, timeElement, uriText, wrappingText } from "@/lib/plain/html";
import { scanUrl } from "@/lib/plain/http";
import { channelLink, rowHeader, tagLink, tagList, txLink, userLink } from "@/lib/plain/links";
import { alternateLinks, pageHeadLinks, pageLinks, pageNav, rowCursor, table, viewsLine } from "@/lib/plain/list";
import { costValue, latestOperation, operationHistory, recordCost, typeCell } from "@/lib/plain/record";
import { provenanceQuote, selectionLine, targetCell, targetLabel, targetPopover } from "@/lib/plain/target";
import type { ObservationDisplayData } from "@/lib/subgraph";
import { describe, expect, it } from "vitest";

/** Catalog URL on the canonical origin → the same path through `scanUrl`. */
function preview(html: string): string {
  return html.replace(/https:\/\/sepolia\.scan\.ets\.xyz(\/[^"\s<]*)/g, (_, path: string) => scanUrl(path));
}

const DOC = readFileSync(resolve(__dirname, "../../../docs/design/PLAIN-HTML.md"), "utf8");

/** The first ```html block after `lead` in PLAIN-HTML.md, read from the spec itself. */
function catalogSnippet(lead: string): string {
  const at = DOC.indexOf(lead);
  expect(at).toBeGreaterThan(-1);
  const block = /```html\n([\s\S]*?)\n```/.exec(DOC.slice(at));
  expect(block).not.toBeNull();
  return (block as RegExpExecArray)[1];
}

describe("§5.5 description block", () => {
  it("matches the catalog snippet exactly", () => {
    const title = "Tag #ethereum - Tagscan";
    const description =
      "Tag on the Ethereum Tag Service, Base Sepolia. Status: Tokenized. Times applied: 12. Display version: #ethereum";
    const block = descriptionMeta(title, description, "https://sepolia.scan.ets.xyz/tags/2");
    expect(`<title>${title}</title>\n${block.trimEnd()}`).toBe(catalogSnippet("### 5.5 Titles, descriptions"));
  });
});

const RECORD_ID = "81639033491039322280286806452557286093792368146561654840947354462816074287106";
const TARGET_ID = "114160714298935596023826269865944905225944167591834721877466134763650699067322";
const TAGGER = "0xfa8a61d4d5fa9743e640a21ba95c4913ff2a2b18";
const TX = "0x5aa6a89b3d44297c695061c8e5f9bb1cd9f995d9a71bc5b53380926289bcbefb";
const CREATED = 1795566352;

const OBSERVATION: ObservationDisplayData = {
  id: `${TX}00000000`,
  tagger: TAGGER,
  channel: "0x2a847d17a9b144f186775afc3f73966310424629",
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

const TITLED_TARGET = {
  id: TARGET_ID,
  targetURI: "https://ethereum.org/en/roadmap/",
  targetDataObservationCount: "1",
  targetDataObservations: [OBSERVATION],
};

describe("M2 and M3", () => {
  it("renders the one address-link markup", () => {
    expect(userLink(TAGGER)).toBe(
      preview(
        `<a href="https://sepolia.scan.ets.xyz/users/0xfa8a61d4d5fa9743e640a21ba95c4913ff2a2b18"><code translate="no"><data value="0xfa8a61d4d5fa9743e640a21ba95c4913ff2a2b18">0xfa8a…2b18</data></code></a>`,
      ),
    );
    expect(userLink(TAGGER.toUpperCase().replace("0X", "0x"))).toBe(userLink(TAGGER));
  });

  it("shortens to 6 and 4 characters with the canonical value in <data>", () => {
    expect(shortValue(TX)).toBe(
      `<data value="0x5aa6a89b3d44297c695061c8e5f9bb1cd9f995d9a71bc5b53380926289bcbefb">0x5aa6…befb</data>`,
    );
    expect(shortValue("64907247")).toBe("64907247");
  });

  it("labels enums with their schema value", () => {
    expect(enumValue("REMOVE")).toBe(`<data value="REMOVE">Remove</data>`);
    expect(enumValue("IMPLICIT_SELF")).toBe(`<data value="IMPLICIT_SELF">Implicit self</data>`);
    expect(enumValue("TOKENIZED")).toBe(`<data value="TOKENIZED">Tokenized</data>`);
  });

  it("labels the tag statuses through the plain enum rendering", () => {
    expect(enumValue("REGISTERED")).toBe(`<data value="REGISTERED">Registered</data>`);
    expect(enumValue("TOKENIZED")).toBe(`<data value="TOKENIZED">Tokenized</data>`);
  });

  it("links a channel by name, else by its shortened address", () => {
    const id = "0x2a847d17a9b144f186775afc3f73966310424629";
    expect(channelLink({ id, name: "ETSChannel" })).toBe(
      preview(
        `<a href="https://sepolia.scan.ets.xyz/channels/0x2a847d17a9b144f186775afc3f73966310424629" translate="no"><bdi dir="auto">ETSChannel</bdi></a>`,
      ),
    );
    expect(channelLink({ id, name: " " })).toBe(
      preview(
        `<a href="https://sepolia.scan.ets.xyz/channels/0x2a847d17a9b144f186775afc3f73966310424629"><code translate="no"><data value="0x2a847d17a9b144f186775afc3f73966310424629">0x2a84…4629</data></code></a>`,
      ),
    );
  });
});

describe("M1 list table", () => {
  it("renders the catalog table from the column definitions and cell helpers", () => {
    const html = table({
      columnSet: "records",
      caption: "Tagging records, newest first",
      rows: [
        [
          rowHeader("/records", RECORD_ID),
          typeCell({ recordType: "bookmark", lastOperationId: null, operations: [] }),
          "<td>…target cell (M6)…</td>",
          "<td>…tag links (M5)…</td>",
          `<td>${userLink(TAGGER)}</td>`,
          `<td>${channelLink({ id: "0x2a847d17a9b144f186775afc3f73966310424629", name: "ETSChannel" })}</td>`,
          `<td>${timeElement(CREATED, false)}</td>`,
          `<td>${recordCost({ gasCostWei: "300000000000000", totalFeeWei: "6505038000000" })}</td>`,
        ],
      ],
    });
    expect(html).toBe(
      preview(`<table class="records" tabindex="0">
<caption>Tagging records, newest first</caption>
<thead>
<tr><th scope="col">Record</th><th scope="col">Type</th><th scope="col">Target</th><th scope="col">Tags</th><th scope="col">Tagger</th><th scope="col">Channel</th><th scope="col">Created (UTC)</th><th scope="col">Cost</th></tr>
</thead>
<tbody>
<tr>
<th scope="row"><a href="https://sepolia.scan.ets.xyz/records/81639033491039322280286806452557286093792368146561654840947354462816074287106" translate="no"><data value="81639033491039322280286806452557286093792368146561654840947354462816074287106">816390…7106</data></a></th>
<td><bdi dir="auto">bookmark</bdi></td>
<td>…target cell (M6)…</td>
<td>…tag links (M5)…</td>
<td><a href="https://sepolia.scan.ets.xyz/users/0xfa8a61d4d5fa9743e640a21ba95c4913ff2a2b18"><code translate="no"><data value="0xfa8a61d4d5fa9743e640a21ba95c4913ff2a2b18">0xfa8a…2b18</data></code></a></td>
<td><a href="https://sepolia.scan.ets.xyz/channels/0x2a847d17a9b144f186775afc3f73966310424629" translate="no"><bdi dir="auto">ETSChannel</bdi></a></td>
<td><time datetime="2026-11-25T00:25:52Z">2026-11-25 00:25</time></td>
<td><data value="306505038000000">0.00031 ETH</data></td>
</tr>
</tbody>
</table>`),
    );
  });

  it("renders an empty table body", () => {
    expect(table({ columnSet: "records", caption: "No records", rows: [] })).toContain(
      "<caption>No records</caption>\n<thead>",
    );
    expect(table({ columnSet: "records", caption: "No records", rows: [] })).toContain("<tbody>\n</tbody>");
  });
});

describe("M4 times", () => {
  it("uses absolute UTC with a datetime", () => {
    expect(timeElement(CREATED)).toBe(`<time datetime="2026-11-25T00:25:52Z">2026-11-25 00:25 UTC</time>`);
  });
});

describe("M5 tag links", () => {
  const plain = { id: "1", displayVersion: "#ountlive", status: "REGISTERED", coinAddress: null };
  const tokenized = {
    id: "2",
    displayVersion: "#ethereum",
    status: "TOKENIZED",
    coinAddress: "0x5AD6F0AD81BB38DDC09EDBF7B817C476796E7A88",
  };

  it("labels a blank displayVersion with the tag id, never an empty link", () => {
    for (const displayVersion of ["", "  "]) {
      expect(tagLink({ ...plain, displayVersion })).toBe(`<a href="${scanUrl("/tags/1")}" translate="no">1</a>`);
    }
  });

  it("renders plain and tokenized tags separated by a comma", () => {
    expect(tagLink(plain)).toBe(
      preview(`<a href="https://sepolia.scan.ets.xyz/tags/1" translate="no"><bdi dir="auto">#ountlive</bdi></a>`),
    );
    expect(tagLink(tokenized)).toBe(
      preview(
        `<mark><data value="0x5ad6f0ad81bb38ddc09edbf7b817c476796e7a88"><a href="https://sepolia.scan.ets.xyz/tags/2" translate="no"><bdi dir="auto">#ethereum</bdi></a></data></mark>`,
      ),
    );
    expect(tagList([plain, tokenized])).toBe(`${tagLink(plain)}, ${tagLink(tokenized)}`);
    expect(tagList([])).toBe("none");
  });

  it("does not mark a tokenized status without a coin address", () => {
    expect(tagLink({ ...tokenized, coinAddress: null })).not.toContain("<mark>");
  });

  it("escapes and isolates user text", () => {
    expect(tagLink({ ...plain, displayVersion: `#<b>"x"</b>` })).toContain(
      `<bdi dir="auto">#&lt;b&gt;&quot;x&quot;&lt;/b&gt;</bdi>`,
    );
  });
});

describe("M6 target cell and P5 popover", () => {
  const button = `<button type="button" popovertarget="t-${TARGET_ID}">details</button>`;
  const popover =
    preview(`<div popover id="t-114160714298935596023826269865944905225944167591834721877466134763650699067322">
<dl>
<dt>URI</dt><dd><a href="https://ethereum.org/en/roadmap/" rel="external nofollow" translate="no"><bdi dir="auto">https:/<wbr>/<wbr>ethereum.org/<wbr>en/<wbr>roadmap/<wbr></bdi></a></dd>
<dt>Target data observations</dt><dd>1</dd>
</dl>
<p><a href="https://sepolia.scan.ets.xyz/targets/114160714298935596023826269865944905225944167591834721877466134763650699067322">Open target page</a></p>
<button type="button" popovertarget="t-114160714298935596023826269865944905225944167591834721877466134763650699067322" popovertargetaction="hide">Close</button>
</div>`);
  const titledCell =
    preview(`<td><a href="https://sepolia.scan.ets.xyz/targets/114160714298935596023826269865944905225944167591834721877466134763650699067322"><cite><bdi dir="auto">Ethereum roadmap</bdi></cite></a><br>
<small>Tagscan's selection, submitted by <a href="https://sepolia.scan.ets.xyz/users/0xfa8a61d4d5fa9743e640a21ba95c4913ff2a2b18"><code translate="no"><data value="0xfa8a61d4d5fa9743e640a21ba95c4913ff2a2b18">0xfa8a…2b18</data></code></a>, <data value="IMPLICIT_SELF">Implicit self</data>, observed <time datetime="2026-11-25T00:25:52Z">2026-11-25 00:25 UTC</time></small><br>
<button type="button" popovertarget="t-114160714298935596023826269865944905225944167591834721877466134763650699067322">details</button></td>`);

  it("copies the M6 titled cell and the P5 popover from the spec", () => {
    expect(preview(catalogSnippet("Target cell with a selected\ntitle:"))).toBe(titledCell);
    const p5 = catalogSnippet("#### P5. Target details popover");
    expect(preview(p5)).toBe(`${button}\n${popover}`);
  });

  it("renders the P5 popover", () => {
    expect(targetPopover(TITLED_TARGET)).toBe(popover);
  });

  it("links an account target's URI to its BaseScan address page in the popover", () => {
    const account = { ...TITLED_TARGET, targetURI: "0xFa8A61d4d5fA9743e640A21Ba95C4913fF2a2b18" };
    expect(targetPopover(account)).toContain(
      `<dt>URI</dt><dd><a href="https://sepolia.basescan.org/address/0xFa8A61d4d5fA9743e640A21Ba95C4913fF2a2b18" rel="external nofollow" translate="no"><bdi dir="auto">0xFa8A61d4d5fA9743e640A21Ba95C4913fF2a2b18</bdi></a></dd>`,
    );
  });

  it("escapes a hostile tagger and attribution mode in the M6 line", () => {
    const hostile = {
      ...OBSERVATION,
      tagger: '0x"><script>alert(1)</script>',
      attributionMode: '<img src=x onerror="alert(1)">' as ObservationDisplayData["attributionMode"],
    };
    const line = selectionLine(hostile);
    expect(line).not.toMatch(/<script|<img/i);
    expect(line).toContain(`href="${scanUrl("/users/0x&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;")}"`);
    expect(line).toContain(`<data value="&lt;img src=x onerror=&quot;alert(1)&quot;&gt;">`);
    const label = targetLabel({ ...TITLED_TARGET, targetDataObservations: [hostile] });
    expect(label).not.toMatch(/<script|<img/i);
  });

  it("labels a blank target URI with the target id, never an empty link", () => {
    const blank = { id: "42", targetURI: " ", targetDataObservationCount: "0", targetDataObservations: [] };
    expect(targetLabel(blank)).toBe(`<a href="${scanUrl("/targets/42")}"><bdi dir="auto" translate="no">42</bdi></a>`);
    const long = { ...blank, id: TARGET_ID, targetURI: "" };
    expect(targetLabel(long)).toBe(
      `<a href="${scanUrl(`/targets/${TARGET_ID}`)}"><bdi dir="auto" translate="no">${shortValue(TARGET_ID)}</bdi></a>`,
    );
  });

  it("emits the popover after the button on a target's first row, and the button alone after that", () => {
    const seen = new Set<string>();
    expect(targetCell(TITLED_TARGET, seen)).toBe(titledCell.replace(`${button}</td>`, `${button}\n${popover}</td>`));
    expect(targetCell(TITLED_TARGET, seen)).toBe(titledCell);
  });

  it("labels an untitled target with its full URI, no selection line, and the button, as the spec shows", () => {
    const untitled = {
      id: "111227786253723435953350062659287167311711247785971524451904856702701475758971",
      targetURI: "https://warpcast.com/~/conversations/0xc6a2379c4e176b1eb13ee244aecb4974e33b2181",
      targetDataObservationCount: "0",
      targetDataObservations: [],
    };
    // A repeated target: the cell is the button alone, the popover omitted as in the spec.
    const seen = new Set([untitled.id]);
    expect(targetCell(untitled, seen)).toBe(preview(catalogSnippet("Target cell without a title")));
  });

  it("falls back to the URI when the selected observation's title is blank", () => {
    const blank = { ...TITLED_TARGET, targetDataObservations: [{ ...OBSERVATION, title: "  " }] };
    const cell = targetCell(blank, new Set([TARGET_ID]));
    expect(cell).not.toContain("<cite>");
    expect(cell).not.toContain("<small>");
  });

  it("selects by the §11.3 policy, not the newest observation", () => {
    const newerAsserted = {
      ...OBSERVATION,
      id: "0xnewer",
      attributionMode: "ASSERTED" as const,
      attributionRank: 0,
      timestamp: String(CREATED + 100),
      title: "Newer weaker claim",
    };
    const target = { ...TITLED_TARGET, targetDataObservations: [newerAsserted, OBSERVATION] };
    expect(targetCell(target, new Set([TARGET_ID]))).toContain('<cite><bdi dir="auto">Ethereum roadmap</bdi></cite>');
  });

  it("states a non-linkable URI as text in the popover", () => {
    const html = targetPopover({ ...TITLED_TARGET, targetURI: "javascript:alert(1)" });
    expect(html).toContain(`<dd><bdi dir="auto" translate="no">javascript:alert(1)</bdi></dd>`);
    expect(html).not.toContain('href="javascript');
  });
});

describe("M7 provenance", () => {
  it("pairs the blockquote cite with a visible tx link", () => {
    expect(provenanceQuote("ets-ount.15 live smoke observation", TX)).toBe(
      `<blockquote cite="https://sepolia.basescan.org/tx/0x5aa6a89b3d44297c695061c8e5f9bb1cd9f995d9a71bc5b53380926289bcbefb">
<p><bdi dir="auto">ets-ount.15 live smoke observation</bdi></p>
</blockquote>
<p>Submitted in tx <a href="https://sepolia.basescan.org/tx/0x5aa6a89b3d44297c695061c8e5f9bb1cd9f995d9a71bc5b53380926289bcbefb" rel="external"><data value="0x5aa6a89b3d44297c695061c8e5f9bb1cd9f995d9a71bc5b53380926289bcbefb">0x5aa6…befb</data></a></p>`,
    );
  });
});

describe("M8 REMOVE", () => {
  const REMOVE_TX = `0x${"1".repeat(64)}`;
  const op = (id: string, action: string, blockNumber: string, transactionHash = REMOVE_TX) => ({
    id,
    action,
    blockNumber,
    transactionHash,
  });

  it("keeps recordType and adds the operation, with no <del>", () => {
    const cell = typeCell({
      recordType: "bookmark",
      lastOperationId: "0xb",
      operations: [op("0xb", "REMOVE", "20"), op("0xa", "CREATE", "10", TX)],
    });
    expect(cell).toBe(
      `<td><bdi dir="auto">bookmark</bdi><br><data value="REMOVE">Remove</data> in tx <a href="https://sepolia.basescan.org/tx/0x1111111111111111111111111111111111111111111111111111111111111111" rel="external"><data value="0x1111111111111111111111111111111111111111111111111111111111111111">0x1111…1111</data></a></td>`,
    );
    expect(cell).not.toContain("<del>");
  });

  it("resolves the latest operation by lastOperationId first", () => {
    const record = { lastOperationId: "0xA", operations: [op("0xb", "APPEND", "30"), op("0xa", "REMOVE", "20")] };
    expect(latestOperation(record)).toEqual({ kind: "found", operation: record.operations[1] });
  });

  it("falls back to the newest block when lastOperationId is null or outside the window", () => {
    const ops = [op("0xa", "CREATE", "10"), op("0xb", "REMOVE", "30"), op("0xc", "APPEND", "20")];
    expect(latestOperation({ lastOperationId: null, operations: ops })).toEqual({ kind: "found", operation: ops[1] });
    expect(latestOperation({ lastOperationId: "0xzz", operations: ops })).toEqual({ kind: "found", operation: ops[1] });
  });

  it("does not guess between operations in the same newest block", () => {
    const ops = [op("0xa", "CREATE", "30"), op("0xb", "REMOVE", "30")];
    expect(latestOperation({ lastOperationId: null, operations: ops })).toEqual({ kind: "ambiguous" });
    expect(typeCell({ recordType: "bookmark", lastOperationId: null, operations: ops })).toBe(
      `<td><bdi dir="auto">bookmark</bdi><br><small>Operation order within one block is not indexed.</small></td>`,
    );
  });

  it("does not read an empty or malformed blockNumber as block 0, and does not throw", () => {
    for (const bad of ["", "1.5", "x"]) {
      const ops = [op("0xa", "CREATE", "10"), op("0xb", "REMOVE", bad)];
      expect(latestOperation({ lastOperationId: null, operations: ops })).toEqual({ kind: "ambiguous" });
      const history = operationHistory({ lastOperationId: "0xa", operations: [...ops, op("0xc", "APPEND", "20")] });
      expect(history.operations.map((o) => o.id)).toEqual(["0xa", "0xc", "0xb"]);
      expect(history.orderNotIndexed).toBe(true);
    }
    // lastOperationId still decides when it is in the window.
    const ops = [op("0xa", "CREATE", ""), op("0xb", "REMOVE", "20")];
    expect(latestOperation({ lastOperationId: "0xb", operations: ops })).toEqual({ kind: "found", operation: ops[1] });
  });

  it("renders a non-REMOVE latest operation as the record type alone", () => {
    expect(typeCell({ recordType: "bookmark", lastOperationId: "0xa", operations: [op("0xa", "APPEND", "1")] })).toBe(
      `<td><bdi dir="auto">bookmark</bdi></td>`,
    );
  });
});

describe("M9 cost", () => {
  it("sums gasCostWei and totalFeeWei into <data value> with formatWeiEth text", () => {
    expect(recordCost({ gasCostWei: "300000000000000", totalFeeWei: "6505038000000" })).toBe(
      `<data value="306505038000000">0.00031 ETH</data>`,
    );
    expect(costValue("0", "0")).toBe(`<data value="0">0 ETH</data>`);
    expect(costValue("1", "2")).toBe(`<data value="3">&lt; 0.00001 ETH</data>`);
  });

  it("states an unknown input as — with no <data>, never 0", () => {
    expect(recordCost({ gasCostWei: null, totalFeeWei: "5" })).toBe("—");
    expect(recordCost({ gasCostWei: "5", totalFeeWei: null })).toBe("—");
  });

  it("states an empty or non-integer input as —, never 0 and never a throw", () => {
    for (const bad of ["", "1.5", "-5", " 5", "0x10"]) {
      expect(costValue(bad)).toBe("—");
      expect(recordCost({ gasCostWei: "5", totalFeeWei: bad })).toBe("—");
    }
  });

  it("copies the M9 snippet and its unknown rule from the spec", () => {
    expect(catalogSnippet("#### M9. Cost")).toBe(costValue("300000000000000", "6505038000000"));
    expect(DOC).toContain("is not a decimal integer (an empty string\n  included), the text is `—`");
  });
});

describe("M10 pagination", () => {
  const before = rowCursor(String(CREATED), RECORD_ID);
  const after = rowCursor("1795903000", "12345");

  it("renders the catalog head link and nav on a cursor page", () => {
    const links = pageLinks("/activity", {
      onCursorPage: true,
      firstCursor: after,
      lastCursor: before,
      isLastPage: false,
    });
    expect(pageHeadLinks(links)).toBe(
      preview(`<link rel="prev" href="https://sepolia.scan.ets.xyz/activity?after=1795903000:12345">
<link rel="next" href="https://sepolia.scan.ets.xyz/activity?before=1795566352:81639033491039322280286806452557286093792368146561654840947354462816074287106">
`),
    );
    expect(pageNav(links)).toBe(
      preview(`<nav aria-label="Pages">
<a href="https://sepolia.scan.ets.xyz/activity">First</a> |
<a href="https://sepolia.scan.ets.xyz/activity?after=1795903000:12345" rel="prev">Previous 50</a> |
<a href="https://sepolia.scan.ets.xyz/activity?before=1795566352:81639033491039322280286806452557286093792368146561654840947354462816074287106" rel="next">Next 50</a>
</nav>`),
    );
  });

  it("has no Previous or First on the first page, and no Next on the last", () => {
    const first = pageLinks("/activity", {
      onCursorPage: false,
      firstCursor: after,
      lastCursor: before,
      isLastPage: false,
    });
    expect(first).toEqual({ first: null, prev: null, next: `${scanUrl("/activity")}?before=${before}` });
    const only = pageLinks("/activity", {
      onCursorPage: false,
      firstCursor: after,
      lastCursor: before,
      isLastPage: true,
    });
    expect(pageNav(only)).toBe("");
    expect(pageHeadLinks(only)).toBe("");
  });
});

describe("M11 views line and alternates", () => {
  it("renders the catalog line and head links", () => {
    expect(viewsLine("/activity", "table")).toBe(
      preview(
        `<p>View: <a href="https://sepolia.scan.ets.xyz/activity" aria-current="page">Table</a> | <a href="https://sepolia.scan.ets.xyz/activity.json">JSON</a> | <a href="https://sepolia.scan.ets.xyz/activity/graphql">GraphQL</a> | <a href="https://sepolia.scan.ets.xyz/activity.atom">Atom</a></p>`,
      ),
    );
    expect(alternateLinks("/activity", "Tagging records")).toEqual([
      preview(
        `<link rel="alternate" type="application/json" href="https://sepolia.scan.ets.xyz/activity.json" title="Tagging records as JSON">`,
      ),
      preview(
        `<link rel="alternate" type="application/atom+xml" href="https://sepolia.scan.ets.xyz/activity.atom" title="Tagging records as Atom">`,
      ),
    ]);
  });

  it("carries the cursor on every view link and marks the GraphQL page current there", () => {
    const line = viewsLine("/activity", "graphql", "?before=1:2");
    expect(line.match(/\?before=1:2/g)).toHaveLength(4);
    expect(line).toContain(`<a href="${scanUrl("/activity")}/graphql?before=1:2" aria-current="page">GraphQL</a>`);
  });
});

describe("P1, P2 and the tx link", () => {
  it("breaks displayed URIs after / ? & = without adding characters", () => {
    expect(uriText("https://a.b/c?d=e&f")).toBe("https:/<wbr>/<wbr>a.b/<wbr>c?<wbr>d=<wbr>e&amp;<wbr>f");
    expect(uriText("a/b").replace(/<wbr>/g, "")).toBe("a/b");
  });

  it("breaks a long run of user text every 16 characters without adding or splitting one", () => {
    expect(wrappingText("Tag casts on Farcaster")).toBe("Tag casts on Farcaster");
    expect(wrappingText(`a <b> ${"x".repeat(25)}\n${"y".repeat(26)}`)).toBe(
      `a &lt;b&gt; ${"x".repeat(25)}\n${"y".repeat(16)}<wbr>${"y".repeat(10)}`,
    );
    // An emoji is two UTF-16 units and "e" + U+0301 is one character: a break lands between characters only.
    expect(wrappingText("😀".repeat(20))).toBe("😀".repeat(20));
    expect(wrappingText("😀".repeat(26))).toBe(`${"😀".repeat(16)}<wbr>${"😀".repeat(10)}`);
    expect(wrappingText("é".repeat(26))).toBe(`${"é".repeat(16)}<wbr>${"é".repeat(10)}`);
    expect(wrappingText(`${"&".repeat(30)}`).replace(/<wbr>/g, "")).toBe("&amp;".repeat(30));
  });

  it("a channel URL is a link only when ownerHttpsLink passes it; the text is the value in full", () => {
    expect(channelUrlValue("https://t4.ag")).toBe(
      '<a href="https://t4.ag" rel="external nofollow noopener" translate="no"><bdi dir="auto">https:/<wbr>/<wbr>t4.ag</bdi></a>',
    );
    expect(channelUrlValue("https://example.com/a'b?x=1&y=2")).toBe(
      '<a href="https://example.com/a&#39;b?x=1&amp;y=2" rel="external nofollow noopener" translate="no"><bdi dir="auto">https:/<wbr>/<wbr>example.com/<wbr>a&#39;b?<wbr>x=<wbr>1&amp;<wbr>y=<wbr>2</bdi></a>',
    );
    expect(channelUrlValue("http://example.com")).toBe(
      '<bdi dir="auto" translate="no">http:/<wbr>/<wbr>example.com</bdi>',
    );
    expect(channelUrlValue("javascript:alert(1)")).toBe('<bdi dir="auto" translate="no">javascript:alert(1)</bdi>');
    expect(channelUrlValue(`https://tagcaster.app@evil.example/"><img src=x>`)).toBe(
      '<bdi dir="auto" translate="no">https:/<wbr>/<wbr>tagcaster.app@ev<wbr>il.example/<wbr>&quot;&gt;&lt;img src=<wbr>x&gt;</bdi>',
    );
    const long = `https://example.com/${"a".repeat(180)}`;
    const shown = channelUrlValue(long);
    expect(shown).toContain(`href="${long}"`);
    for (const run of shown.replace(/<[^>]*>/g, " ").split(/\s+/)) expect(run.length).toBeLessThanOrEqual(25);
    for (const absent of [null, undefined, "", "  "]) expect(channelUrlValue(absent)).toBe("none");
  });

  it("a channel description is escaped text in <bdi>, never markup", () => {
    expect(channelDescriptionValue("Tag casts on Farcaster")).toBe('<bdi dir="auto">Tag casts on Farcaster</bdi>');
    expect(channelDescriptionValue('<a href="https://evil.example">x</a> <img src=x>')).toBe(
      '<bdi dir="auto">&lt;a href=&quot;https://ev<wbr>il.example&quot;&gt;x&lt;/a<wbr>&gt; &lt;img src=x&gt;</bdi>',
    );
    expect(channelDescriptionValue("https://evil.example")).toBe('<bdi dir="auto">https://evil.example</bdi>');
    for (const absent of [null, undefined, "", " \n "]) expect(channelDescriptionValue(absent)).toBe("none");
  });

  it("isolates and escapes user text", () => {
    expect(bdi("<x>")).toBe(`<bdi dir="auto">&lt;x&gt;</bdi>`);
  });

  it("links a tx to BaseScan", () => {
    expect(txLink(TX.toUpperCase().replace("0X", "0x"))).toBe(
      `<a href="https://sepolia.basescan.org/tx/${TX}" rel="external">${shortValue(TX)}</a>`,
    );
  });
});
