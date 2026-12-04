/**
 * Atom structure (RFC 4287) of list feeds (PLAIN-HTML.md §8.4), parsed as
 * XML. jsdom environment for DOMParser; the route-level checks are in
 * plain-views.test.ts.
 */
import { activityEntry } from "@/lib/plain/activity";
import { type AtomFeed, atomFeed, xmlText } from "@/lib/plain/atom";
import { scanUrl } from "@/lib/plain/http";
import { describe, expect, it } from "vitest";
import { activityRecords } from "./helpers/plain-list-subgraph";

const ATOM = "http://www.w3.org/2005/Atom";
const RFC3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

function feed(overrides: Partial<AtomFeed> = {}): AtomFeed {
  const records = activityRecords(3);
  records[1].tags = [];
  records[1].operations.push({
    id: "0xremove",
    action: "REMOVE",
    blockNumber: String(Number(records[1].operations[0].blockNumber) + 10),
    timestamp: "1795999999",
    transactionHash: `0x${"11".repeat(32)}`,
  });
  records[1].lastOperationId = "0xremove";
  records[2].lastOperationId = null;
  records[2].operations.push({ ...records[2].operations[0], id: "0xsameblock", action: "APPEND" });
  records[0].target.targetURI = "https://example.com/a?b=1&c=<2>\u0007";
  return {
    id: scanUrl("/activity"),
    title: "Tagscan tagging records, Base Sepolia",
    subtitle: "Base Sepolia, chain 84532.",
    self: scanUrl("/activity.atom"),
    alternate: scanUrl("/activity"),
    first: scanUrl("/activity.atom"),
    next: `${scanUrl("/activity.atom")}?before=1:2`,
    previous: `${scanUrl("/activity.atom")}?after=3:4`,
    emptyUpdated: 1795000000,
    entries: records.map(activityEntry),
    ...overrides,
  };
}

function parse(xml: string): Document {
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  expect(doc.getElementsByTagName("parsererror")).toHaveLength(0);
  return doc;
}

const children = (el: Element, name: string) => [...el.children].filter((c) => c.localName === name);
const text = (el: Element, name: string) => children(el, name)[0]?.textContent ?? null;

describe("Atom feed structure (RFC 4287)", () => {
  it("is well-formed with the required feed and entry elements", () => {
    const doc = parse(atomFeed(feed()));
    const root = doc.documentElement;
    expect(root.localName).toBe("feed");
    expect(root.namespaceURI).toBe(ATOM);
    for (const name of ["id", "title", "updated"]) expect(children(root, name), name).toHaveLength(1);
    expect(children(root, "author")).toHaveLength(1);
    expect(text(children(root, "author")[0], "name")).toBe("Tagscan");
    expect(text(root, "updated")).toMatch(RFC3339);
    const rels = children(root, "link").map((l) => l.getAttribute("rel"));
    expect(rels).toEqual(["self", "alternate", "first", "previous", "next"]);
    expect(children(root, "link")[0].getAttribute("type")).toBe("application/atom+xml");

    const entries = children(root, "entry");
    expect(entries).toHaveLength(3);
    for (const e of entries) {
      for (const name of ["id", "title", "updated", "published"]) expect(children(e, name), name).toHaveLength(1);
      expect(text(e, "updated")).toMatch(RFC3339);
      expect(text(e, "published")).toMatch(RFC3339);
      const alternate = children(e, "link").find((l) => l.getAttribute("rel") === "alternate");
      expect(alternate?.getAttribute("href")).toBe(text(e, "id"));
      expect(alternate?.getAttribute("type")).toBe("text/html");
      const author = children(e, "author")[0];
      expect(text(author, "name")).toBe("0xfa8a61d4d5fa9743e640a21ba95c4913ff2a2b18");
      expect(text(author, "uri")).toBe(scanUrl("/users/0xfa8a61d4d5fa9743e640a21ba95c4913ff2a2b18"));
    }
  });

  it("states activity entry semantics per §8.4", () => {
    const [created, removed, ambiguous] = children(parse(atomFeed(feed())).documentElement, "entry");
    expect(text(created, "title")).toBe("#ountlive, #ethereum on https://example.com/a?b=1&c=<2>�");
    expect(children(created, "category").map((c) => c.getAttribute("term"))).toEqual(["#ountlive", "#ethereum"]);
    expect(text(created, "summary")).toMatch(/^Latest operation: CREATE in tx 0x0{64}\.$/);
    const related = children(created, "link").find((l) => l.getAttribute("rel") === "related");
    expect(related?.getAttribute("href")).toBe("https://example.com/a?b=1&c=<2>�");

    expect(text(removed, "title")).toMatch(/^none on /);
    expect(text(removed, "updated")).toBe("2026-11-30T00:53:19Z");
    expect(text(removed, "summary")).toBe(`Latest operation: REMOVE in tx 0x${"11".repeat(32)}.`);
    expect(children(removed, "category")).toHaveLength(0);

    expect(text(ambiguous, "summary")).toBe("Operation order within one block is not indexed.");
  });

  it("feed updated is the newest entry updated, else the indexed block time", () => {
    const doc = parse(atomFeed(feed()));
    expect(text(doc.documentElement, "updated")).toBe("2026-11-30T00:53:19Z");
    const empty = parse(atomFeed(feed({ entries: [], next: null, previous: null })));
    expect(text(empty.documentElement, "updated")).toBe("2026-11-18T11:06:40Z");
    expect(children(empty.documentElement, "link").map((l) => l.getAttribute("rel"))).toEqual([
      "self",
      "alternate",
      "first",
    ]);
  });

  it("replaces characters XML forbids", () => {
    expect(xmlText("a\u0000b\uD800c\u0009")).toBe("a�b�c\u0009");
    expect(xmlText("😀 & <")).toBe("😀 &amp; &lt;");
  });
});
