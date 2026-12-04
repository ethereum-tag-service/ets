// @vitest-environment node
import { META_TEXT_MAX, escapeHtml, htmlDocument, metaText, rfc3339, timeElement } from "@/lib/plain/html";
import {
  SUBGRAPH_BEHIND_SECONDS,
  buildId,
  indexLagSeconds,
  isNotModified,
  isSubgraphBehind,
  validatorsFor,
} from "@/lib/plain/http";
import { type IndexedMeta, parseMeta, parseRetryAfter } from "@/lib/plain/meta";
import { describe, expect, it } from "vitest";

const META: IndexedMeta = {
  deployment: "QmVzYYJzDsEt9oBTLirapZrkYX5HY6SZZNtQ2xP5wik5UF",
  hasIndexingErrors: false,
  block: { number: 64907247, hash: "0xabcdef0123456789aa", timestamp: 1795903318 },
};

describe("validatorsFor", () => {
  it("names block number, block hash, subgraph deployment and build in a weak ETag", () => {
    const v = validatorsFor(META, "abc1234");
    expect(v.etag).toBe('W/"b64907247-abcdef012345-tQ2xP5wik5UF-abc1234"');
    expect(v.lastModified).toBe(new Date(1795903318 * 1000).toUTCString());
  });

  const base = validatorsFor(META, "build-a").etag;

  it("changes with the block number alone", () => {
    const next = { ...META, block: { ...META.block, number: META.block.number + 1 } };
    expect(validatorsFor(next, "build-a").etag).not.toBe(base);
  });

  it("changes with the block hash alone", () => {
    const next = { ...META, block: { ...META.block, hash: "0x1111110123456789aa" } };
    expect(validatorsFor(next, "build-a").etag).not.toBe(base);
  });

  it("changes with the subgraph deployment alone", () => {
    const next = { ...META, deployment: "QmNewDeploymentAfterRepublish123456789abcdefgh" };
    expect(validatorsFor(next, "build-a").etag).not.toBe(base);
  });

  it("changes with the build alone", () => {
    expect(validatorsFor(META, "build-b").etag).not.toBe(base);
  });
});

describe("buildId", () => {
  it("prefers the Vercel deployment id, then the commit SHA, then local", () => {
    expect(
      buildId({ VERCEL_DEPLOYMENT_ID: "dpl_7Gw5ZMBpQA8h9GF832KGp7nwbuh3", VERCEL_GIT_COMMIT_SHA: "f7aec765f7d7" }),
    ).toBe("7Gw5ZMBpQA8h");
    expect(buildId({ VERCEL_GIT_COMMIT_SHA: "f7aec765f7d735f483cb" })).toBe("f7aec765f7d7");
    expect(buildId({})).toBe("local");
  });
});

describe("isNotModified", () => {
  const v = validatorsFor(META, "abc1234");

  it("matches If-None-Match with weak comparison, in a list, and *", () => {
    expect(isNotModified(new Headers({ "if-none-match": v.etag }), v)).toBe(true);
    expect(isNotModified(new Headers({ "if-none-match": v.etag.slice(2) }), v)).toBe(true);
    expect(isNotModified(new Headers({ "if-none-match": `"other", ${v.etag}` }), v)).toBe(true);
    expect(isNotModified(new Headers({ "if-none-match": "*" }), v)).toBe(true);
    expect(isNotModified(new Headers({ "if-none-match": '"other"' }), v)).toBe(false);
  });

  it("never honours If-Modified-Since, even when it matches Last-Modified", () => {
    expect(isNotModified(new Headers({ "if-modified-since": v.lastModified }), v)).toBe(false);
    const h = new Headers({ "if-none-match": '"other"', "if-modified-since": v.lastModified });
    expect(isNotModified(h, v)).toBe(false);
    expect(isNotModified(new Headers(), v)).toBe(false);
  });
});

describe("subgraph_behind", () => {
  const at = (lag: number) => (META.block.timestamp + lag) * 1000;

  it("measures lag from the indexed block time and never goes negative", () => {
    expect(indexLagSeconds(META, at(42))).toBe(42);
    expect(indexLagSeconds(META, at(-5))).toBe(0);
  });

  it("trips only past the threshold", () => {
    expect(isSubgraphBehind(META, at(SUBGRAPH_BEHIND_SECONDS))).toBe(false);
    expect(isSubgraphBehind(META, at(SUBGRAPH_BEHIND_SECONDS + 1))).toBe(true);
  });
});

describe("parseMeta", () => {
  it("accepts the subgraph host's _meta shape and lowercases the hash", () => {
    const raw = { deployment: "Qm1", hasIndexingErrors: true, block: { number: 5, hash: "0xABC", timestamp: 9 } };
    expect(parseMeta(raw)).toEqual({
      deployment: "Qm1",
      hasIndexingErrors: true,
      block: { number: 5, hash: "0xabc", timestamp: 9 },
    });
  });

  it("rejects missing or malformed fields", () => {
    expect(parseMeta(null)).toBeNull();
    expect(parseMeta({ deployment: "Qm1", hasIndexingErrors: false, block: null })).toBeNull();
    expect(
      parseMeta({ deployment: "Qm1", hasIndexingErrors: false, block: { number: "x", hash: "0x", timestamp: 1 } }),
    ).toBeNull();
  });

  it("accepts decimal-integer strings for block number and timestamp", () => {
    const raw = { deployment: "Qm1", hasIndexingErrors: false, block: { number: "5", hash: "0xab", timestamp: "9" } };
    expect(parseMeta(raw)?.block).toEqual({ number: 5, hash: "0xab", timestamp: 9 });
  });

  it.each([null, "", " ", true, false, -1, 1.5, "1.5", "0x10", "1e3", [], {}])(
    "rejects a block timestamp of %j instead of coercing it",
    (timestamp) => {
      const raw = { deployment: "Qm1", hasIndexingErrors: false, block: { number: 5, hash: "0xab", timestamp } };
      expect(parseMeta(raw)).toBeNull();
    },
  );

  it.each(["0x", '0xab"', "0xab cd", "abcd", "0xzz", "0xäb", ""])(
    "rejects a block hash of %j before it reaches the ETag",
    (hash) => {
      const raw = { deployment: "Qm1", hasIndexingErrors: false, block: { number: 5, hash, timestamp: 9 } };
      expect(parseMeta(raw)).toBeNull();
    },
  );

  it.each(["", 'Qm"1', "Qm 1", "Qm-1", "Qmé", "Qm1\n"])("rejects a deployment of %j", (deployment) => {
    const raw = { deployment, hasIndexingErrors: false, block: { number: 5, hash: "0xab", timestamp: 9 } };
    expect(parseMeta(raw)).toBeNull();
  });

  it.each([null, "", true])("rejects a block number of %j", (number) => {
    const raw = { deployment: "Qm1", hasIndexingErrors: false, block: { number, hash: "0xab", timestamp: 9 } };
    expect(parseMeta(raw)).toBeNull();
  });
});

describe("parseRetryAfter", () => {
  it("passes through only a non-negative integer", () => {
    expect(parseRetryAfter("12")).toBe(12);
    expect(parseRetryAfter("0")).toBe(0);
    expect(parseRetryAfter(" 7 ")).toBe(7);
    for (const bad of ["-5", "12abc", "1.5", "", "Fri, 31 Dec 1999 23:59:59 GMT", null]) {
      expect(parseRetryAfter(bad)).toBeNull();
    }
  });
});

describe("html helpers", () => {
  it("escapes text and attribute metacharacters", () => {
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe("&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;");
  });

  it("formats M4 times", () => {
    expect(rfc3339(1795566352)).toBe("2026-11-25T00:25:52Z");
    expect(timeElement(1795566352)).toBe('<time datetime="2026-11-25T00:25:52Z">2026-11-25 00:25 UTC</time>');
    expect(timeElement(1795566352, false)).toBe('<time datetime="2026-11-25T00:25:52Z">2026-11-25 00:25</time>');
  });

  it("emits a document with no script element", () => {
    const doc = htmlDocument({ title: "a < b", body: "<main></main>" });
    expect(doc.startsWith("<!doctype html>\n")).toBe(true);
    expect(doc).toContain("<title>a &lt; b</title>");
    expect(doc).toContain('<meta name="color-scheme" content="light dark">');
    expect(doc).not.toMatch(/<script/i);
  });

  it("emits no description block for a page without a description", () => {
    const doc = htmlDocument({ title: "T", canonical: "https://sepolia.scan.ets.xyz/x", body: "" });
    expect(doc).not.toContain('name="description"');
    expect(doc).not.toContain("og:");
    expect(doc).not.toContain("twitter:");
  });

  it("emits the §5.5 description block after the title, text only, escaped", () => {
    const doc = htmlDocument({
      title: 'Tag #a"b - Tagscan',
      description: "Tag #a\"b <on> ETS & 'more'.",
      canonical: "https://sepolia.scan.ets.xyz/tags/2",
      body: "",
    });
    expect(doc).toContain(`<title>Tag #a&quot;b - Tagscan</title>
<meta name="description" content="Tag #a&quot;b &lt;on&gt; ETS &amp; &#39;more&#39;.">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Tagscan">
<meta property="og:title" content="Tag #a&quot;b - Tagscan">
<meta property="og:description" content="Tag #a&quot;b &lt;on&gt; ETS &amp; &#39;more&#39;.">
<meta property="og:url" content="https://sepolia.scan.ets.xyz/tags/2">
<meta name="twitter:card" content="summary">
<link rel="canonical" href="https://sepolia.scan.ets.xyz/tags/2">
`);
    expect(doc).not.toContain("og:image");
  });

  it("metaText cleans user text for a title or description (§5.5 rules 3 and 4)", () => {
    expect(metaText("  a \t\n b  ")).toBe("a b");
    expect(metaText("a\u0000b\u001fc\u007fd\u0085e\u009ff")).toBe("abcdef");
    expect(metaText("‪gnp‮.⁦e⁩x‎e‏‫‬‭⁧⁨")).toBe("gnp.exe");
    expect(metaText("a ‮ b")).toBe("a b");
    expect(metaText("‮ \n")).toBe("");
    expect(metaText(null)).toBe("");
    expect(metaText("x".repeat(META_TEXT_MAX))).toBe("x".repeat(META_TEXT_MAX));
    expect(metaText("x".repeat(META_TEXT_MAX + 1))).toBe(`${"x".repeat(META_TEXT_MAX)}…`);
    // Cut by code point: an astral character is never split into a lone surrogate.
    const cut = metaText("😀".repeat(META_TEXT_MAX + 5));
    expect(cut).toBe(`${"😀".repeat(META_TEXT_MAX)}…`);
    expect(Array.from(cut)).toHaveLength(META_TEXT_MAX + 1);
  });

  it("leaves og:url out of the block on a page with no canonical URL", () => {
    const doc = htmlDocument({ title: "T", description: "D.", body: "" });
    expect(doc).toContain(
      '<meta property="og:description" content="D.">\n<meta name="twitter:card" content="summary">',
    );
    expect(doc).not.toContain("og:url");
  });
});
