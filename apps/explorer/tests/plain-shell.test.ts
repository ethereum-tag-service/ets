// @vitest-environment node
/**
 * Page shell (PLAIN-HTML.md §3, P6, P7), the shared stylesheet with its
 * phone restack (§9, §13 decision 2, ADR-003) and the §10 error helper.
 */
import { createHash } from "node:crypto";
import { GET as restackGET, POST as restackPOST } from "@/app/restack.css/route";
import { errorBody, errorResponse, methodNotAllowedJson, upstreamErrorResponse } from "@/lib/plain/errors";
import { graphqlMain } from "@/lib/plain/graphql-page";
import { endpointText } from "@/lib/plain/html";
import { CACHE_CONTROL, RESTACK_STYLESHEET_PATH, scanUrl } from "@/lib/plain/http";
import { COLUMN_SETS, type ColumnSet, table } from "@/lib/plain/list";
import type { IndexedMeta } from "@/lib/plain/meta";
import { DATA_ENDPOINTS, NETWORK, networkHeaders } from "@/lib/plain/network";
import { HAND_WRITTEN_RULES, PALETTE_SUPPORTS, RESTACK_BREAKPOINT, RESTACK_CSS } from "@/lib/plain/restack";
import {
  JSON_LD_SCRIPT_TAG,
  RESTACK_STYLESHEET_HREF,
  RESTACK_VERSION,
  assertNoRouteScript,
  pageFooter,
  primaryNav,
  renderPage,
  searchForm,
} from "@/lib/plain/shell";
import { deployments } from "@ethereum-tag-service/contracts/src/deployments";
import { describe, expect, it } from "vitest";
import { clientScripts } from "./helpers/plain-scripts";

function preview(html: string): string {
  return html.replace(/https:\/\/sepolia\.scan\.ets\.xyz(\/[^"\s<]*)/g, (_, path: string) => scanUrl(path));
}

const META: IndexedMeta = {
  deployment: "QmVzYYJzDsEt9oBTLirapZrkYX5HY6SZZNtQ2xP5wik5UF",
  hasIndexingErrors: false,
  block: { number: 64907247, hash: "0x5aa6a89b3d44", timestamp: Date.parse("2026-11-28T22:01:58Z") / 1000 },
};

/**
 * The §3 contracts, derived here from `packages/contracts/src/deployments.ts`
 * `staging` (the footer's source of truth), lowercased, in source order. A
 * contracts redeploy changes this list and the footer together.
 */
const SPEC_CONTRACTS = Object.entries(deployments.staging.contracts).map(([name, address]) => [
  name,
  (address as string).toLowerCase(),
]);

const SPEC_ENDPOINT = "https://gateway.thegraph.com/api/deployments/id/QmVzYYJzDsEt9oBTLirapZrkYX5HY6SZZNtQ2xP5wik5UF";

/** The public data endpoint for Base Sepolia (`apps/data-endpoint/SPEC.md`). */
const DATA_ENDPOINT = "https://sepolia.data.ets.xyz/graphql";

describe("network identity", () => {
  it("reads name, chain id and contracts in source order from packages/config and packages/contracts", () => {
    expect(NETWORK.name).toBe("Base Sepolia");
    expect(NETWORK.chainId).toBe(84532);
    expect(NETWORK.chainId).toBe(deployments.staging.chainId);
    expect(SPEC_CONTRACTS.length).toBeGreaterThan(0);
    expect(NETWORK.contracts).toEqual(SPEC_CONTRACTS);
  });

  it("names the data endpoint by chain: Base Sepolia's, and none for a chain without one", () => {
    expect(NETWORK.dataEndpoint).toBe(DATA_ENDPOINT);
    expect(DATA_ENDPOINTS).toEqual({ 84532: DATA_ENDPOINT });
    expect(DATA_ENDPOINTS[8453]).toBeUndefined();
  });

  it("states identity in machine-view headers", () => {
    expect(networkHeaders(META)).toEqual({
      "ETS-Chain-Id": "84532",
      "ETS-Network": "Base Sepolia",
      "ETS-Subgraph-Deployment": META.deployment,
      "ETS-Indexed-Block": "64907247",
    });
    expect(networkHeaders(null)).toEqual({ "ETS-Chain-Id": "84532", "ETS-Network": "Base Sepolia" });
  });
});

describe("§3 footer", () => {
  const network = { ...NETWORK, subgraphUrl: SPEC_ENDPOINT, subgraphNeedsKey: true };
  const contractLine = (name: string, address: string) =>
    `<dd><code translate="no">${name}</code> <a href="https://sepolia.basescan.org/address/${address}" rel="external"><code translate="no">${address}</code></a></dd>`;
  const catalog = preview(`<footer>
<h2>Network</h2>
<dl>
<dt>Network</dt><dd>Base Sepolia</dd>
<dt>Chain id</dt><dd>84532</dd>
<dt>Contracts</dt>
<dd><code translate="no">core</code> <a href="https://sepolia.basescan.org/address/0x9200b9bf715892ad2761d7e932b29e6f0940b78b" rel="external"><code translate="no">0x9200b9bf715892ad2761d7e932b29e6f0940b78b</code></a></dd>
<dt>GraphQL</dt><dd><code translate="no">https:/<wbr>/<wbr>sepolia.data.ets.xyz/<wbr>graphql</code></dd>
<dd>No API key. Queries only.</dd>
<dt>Indexed to</dt><dd>block 64907247 at <time datetime="2026-11-28T22:01:58Z">2026-11-28 22:01 UTC</time></dd>
</dl>
<p><a href="https://sepolia.scan.ets.xyz/about">About Tagscan</a> · <a href="https://ets.xyz">ets.xyz</a> · <a href="https://github.com/ethereum-tag-service/ets/issues">Feedback</a></p>
</footer>`);
  /**
   * The catalog shows one contract `dd` (core, at its address when the
   * catalog was written); it repeats once per contract, at the addresses
   * deployments.ts holds today.
   */
  const CATALOG_CONTRACT_LINE = /<dd><code translate="no">core<\/code> <a [^\n]*<\/dd>/;
  const expected = catalog.replace(
    CATALOG_CONTRACT_LINE,
    SPEC_CONTRACTS.map(([name, address]) => contractLine(name, address)).join("\n"),
  );

  it("renders the catalog footer with every contract", () => {
    expect(catalog).toMatch(CATALOG_CONTRACT_LINE);
    expect(expected).not.toBe(catalog);
    expect(pageFooter(META, network)).toBe(expected);
  });

  it("adds the indexing-errors line after the dl", () => {
    expect(pageFooter({ ...META, hasIndexingErrors: true }, network)).toBe(
      expected.replace("</dl>\n", "</dl>\n<p>Subgraph reports indexing errors.</p>\n"),
    );
  });

  it("states unknown indexed state when the subgraph was not read", () => {
    const html = pageFooter(null, network);
    expect(html).toContain(`<dt>GraphQL</dt><dd><code translate="no">${endpointText(DATA_ENDPOINT)}</code></dd>`);
    expect(html).toContain("<dt>Indexed to</dt><dd>unknown</dd>");
  });

  it("names the public data endpoint, not the subgraph endpoint, deployment or The Graph", () => {
    for (const html of [pageFooter(META, network), pageFooter(META)]) {
      expect(html).toContain(`<code translate="no">${endpointText(DATA_ENDPOINT)}</code>`);
      expect(html).not.toContain("gateway.thegraph.com");
      expect(html).not.toContain("QmVzYYJzDsEt9oBT");
      expect(html).not.toContain("The Graph");
      expect(html).not.toContain("<dt>Subgraph</dt>");
    }
  });

  it("is the same whether or not Tagscan's own subgraph read takes a key", () => {
    expect(pageFooter(META, { ...network, subgraphNeedsKey: false, subgraphUrl: "http://localhost:8000/x" })).toBe(
      expected,
    );
  });

  it("leaves the GraphQL entry out on a network with no data endpoint", () => {
    expect(pageFooter(META, { ...network, dataEndpoint: null })).toBe(
      expected.replace(/\n<dt>GraphQL<\/dt>.*\n<dd>No API key\. Queries only\.<\/dd>/, ""),
    );
  });

  it("breaks the endpoint so the footer wraps at 390px without a stylesheet (§9)", () => {
    const graphql = pageFooter(META, network).match(/<dt>GraphQL<\/dt><dd>(.*)<\/dd>/)![1];
    expect(endpointText(`https://x.example/${"a".repeat(26)}/b`)).toBe(
      `https:/<wbr>/<wbr>x.example/<wbr>${"a".repeat(16)}<wbr>${"a".repeat(10)}/<wbr>b`,
    );
    for (const run of graphql.replace(/<[^>]*>/g, " ").split(/[\s,]+/)) expect(run.length).toBeLessThanOrEqual(25);
    // `<wbr>` adds no characters: the text is the full endpoint.
    expect(graphql.replace(/<[^>]*>/g, "")).toBe(DATA_ENDPOINT);
  });
});

describe("GraphQL page on a network with no data endpoint", () => {
  it("names no endpoint and gives no curl", () => {
    const parts = { heading: "Activity", views: "", query: "{ x }", variables: {}, jsonUrl: scanUrl("/activity.json") };
    const none = graphqlMain(META, parts, { ...NETWORK, dataEndpoint: null });
    expect(none).not.toContain("<h2>Endpoint</h2>");
    expect(none).not.toContain("<h2>curl</h2>");
    expect(none).not.toContain("GraphQL endpoint");
    expect(none).not.toContain("No API key");
    const some = graphqlMain(META, parts);
    expect(some).toContain("<h2>Endpoint</h2>");
    expect(some).toContain("<h2>curl</h2>");
  });
});

describe("P6 and P7", () => {
  it("renders the catalog search form", () => {
    expect(searchForm()).toBe(
      preview(`<search>
<form action="https://sepolia.scan.ets.xyz/search" method="get">
<label for="q">Search</label>
<input id="q" name="q" type="search" required>
<button type="submit">Search</button>
</form>
</search>`),
    );
  });

  it("renders the catalog navigation with aria-current on the current list", () => {
    expect(primaryNav({ item: "activity", aria: "page" })).toBe(
      preview(`<nav aria-label="Primary">
<a href="https://sepolia.scan.ets.xyz/">Home</a> |
<a href="https://sepolia.scan.ets.xyz/activity" aria-current="page">Activity</a> |
<a href="https://sepolia.scan.ets.xyz/channels">Channels</a> |
<a href="https://sepolia.scan.ets.xyz/users">Users</a> |
<a href="https://sepolia.scan.ets.xyz/targets">Targets</a> |
<a href="https://sepolia.scan.ets.xyz/tags">Tags</a> |
<a href="https://sepolia.scan.ets.xyz/docs/concepts">Concepts</a>
</nav>`),
    );
    expect(primaryNav({ item: "targets", aria: "true" })).toContain(
      `<a href="${scanUrl("/targets")}" aria-current="true">Targets</a>`,
    );
    expect(primaryNav()).not.toContain("aria-current");
  });
});

describe("renderPage", () => {
  const page = (main: string) =>
    renderPage({
      title: "T",
      canonical: scanUrl("/activity"),
      alternates: ['<link rel="alternate" x>'],
      main,
      meta: META,
    });

  it("wraps header, main and footer with no script and the document declarations", () => {
    const html = page("<h1>Hi</h1>");
    expect(clientScripts(html)).toEqual([]);
    expect(html).toContain('<meta charset="utf-8">');
    expect(html).toContain('<meta name="color-scheme" content="light dark">');
    expect(html).toContain(`<link rel="canonical" href="${scanUrl("/activity")}">\n<link rel="alternate" x>\n`);
    expect(html).toMatch(
      /<body>\n<header>\n[\s\S]*<\/header>\n<main>\n<h1>Hi<\/h1>\n<\/main>\n<footer>[\s\S]*<\/footer>\n<\/body>/,
    );
  });

  it("lets JSON-LD through in head and body", () => {
    const jsonLd = `${JSON_LD_SCRIPT_TAG}\n{"a":1}\n</script>`;
    expect(JSON_LD_SCRIPT_TAG).toBe('<script type="application/ld+json">');
    const html = renderPage({ title: "T", head: `${jsonLd}\n`, main: jsonLd, meta: META });
    expect(html.match(/<script\b[^>]*>/g)).toEqual([JSON_LD_SCRIPT_TAG, JSON_LD_SCRIPT_TAG]);
  });

  it.each([
    ["an inline script in head", { head: "<script>alert(1)</script>\n", main: "<p>x</p>" }],
    ["an external script in head", { head: '<script src="/x.js" defer></script>\n', main: "<p>x</p>" }],
    ["a module script in main", { main: '<script type="module">x()</script>' }],
    ["an upper-case script in main", { main: "<SCRIPT>x()</SCRIPT>" }],
    ["JSON-LD with an extra attribute", { main: '<script type="application/ld+json" id="x">{}</script>' }],
    ["an unterminated script tag", { main: "<p>x</p><script" }],
    ["a script among the alternates", { main: "<p>x</p>", alternates: ['<script src="/x.js"></script>'] }],
  ])("rejects %s from a route (no route script except JSON-LD, ADR-003)", (_, parts) => {
    expect(() => renderPage({ title: "T", meta: META, ...parts })).toThrow(/route markup carries a script/);
  });

  it("checks each route part, not the shell's own markup", () => {
    expect(assertNoRouteScript("<p>x</p>")).toBe("<p>x</p>");
    expect(() => assertNoRouteScript("<script>x()</script>")).toThrow(/route markup carries a script/);
    // The shell's header and footer carry no script today, so every page holds JSON-LD at most.
    expect(clientScripts(renderPage({ title: "T", main: "<p>x</p>", meta: META }))).toEqual([]);
  });

  it("lets escaped user text that spells a script through as text", () => {
    const html = renderPage({ title: "<script>x</script>", main: "<p>&lt;script&gt;</p>", meta: META });
    expect(clientScripts(html)).toEqual([]);
  });

  it("links the shared stylesheet once from every page, with or without a table (§13 decision 2)", () => {
    const link = `<link rel="stylesheet" href="${RESTACK_STYLESHEET_HREF}">`;
    for (const html of [page("<p>no table</p>"), page(table({ columnSet: "records", caption: "c", rows: [] }))]) {
      const head = html.slice(0, html.indexOf("</head>"));
      expect(head.match(/<link rel="stylesheet"[^>]*>/g)).toEqual([link]);
      expect(html).not.toMatch(/<style\b|\sstyle=/);
    }
    expect(RESTACK_STYLESHEET_HREF).toBe(`${RESTACK_STYLESHEET_PATH}?v=${RESTACK_VERSION}`);
  });
});

/** Splits CSS into top-level blocks, failing on any rule or text outside a block. */
function topLevelBlocks(css: string): Array<{ prelude: string; body: string }> {
  const blocks: Array<{ prelude: string; body: string }> = [];
  let depth = 0;
  let start = 0;
  let preludeEnd = 0;
  for (let i = 0; i < css.length; i++) {
    if (css[i] === "{") {
      if (depth === 0) preludeEnd = i;
      depth += 1;
    } else if (css[i] === "}") {
      depth -= 1;
      if (depth === 0) {
        blocks.push({ prelude: css.slice(start, preludeEnd).trim(), body: css.slice(preludeEnd + 1, i) });
        start = i + 1;
      }
    }
  }
  expect(depth).toBe(0);
  expect(css.slice(start).trim()).toBe("");
  return blocks;
}

/** The style rules of `css`, with the rules inside an at-rule block flattened in. */
function styleRules(css: string): Array<{ prelude: string; body: string }> {
  return topLevelBlocks(css).flatMap((block) => (block.prelude.startsWith("@") ? styleRules(block.body) : [block]));
}

/** What a selector may name (§13 decision 2): elements, `aria-current` and the M1 table classes. */
const STYLED_ELEMENTS = [
  ...["a", "body", "button", "caption", "code", "data", "dd", "details", "dl", "dt", "footer", "h1", "h2", "header"],
  ...["input", "main", "mark", "p", "pre", "search", "table", "tbody", "td", "th", "thead", "tr"],
];

describe("shared stylesheet", () => {
  it("is base rules, then one phone media query, with the palette behind one @supports (§13 decision 2)", () => {
    const blocks = topLevelBlocks(RESTACK_CSS);
    const atRules = blocks.filter((b) => b.prelude.startsWith("@")).map((b) => b.prelude);
    expect(atRules).toEqual([`@supports ${PALETTE_SUPPORTS}`, `@media ${RESTACK_BREAKPOINT}`]);
    expect(blocks.at(-1)?.prelude).toBe(`@media ${RESTACK_BREAKPOINT}`);
    expect(RESTACK_BREAKPOINT).toBe("(max-width: 40em)");
    expect(blocks.length - atRules.length).toBeGreaterThan(0);
  });

  it("keeps the hand-written rules under 40; the rest are the generated restack labels", () => {
    expect(HAND_WRITTEN_RULES.length).toBeLessThan(40);
    const labels = Object.values(COLUMN_SETS).reduce((n, columns) => n + columns.length, 0);
    const rules = styleRules(RESTACK_CSS);
    expect(rules).toHaveLength(HAND_WRITTEN_RULES.length + labels);
    for (const rule of HAND_WRITTEN_RULES) expect(RESTACK_CSS).toContain(rule);
    const generated = rules.filter((r) => r.prelude.includes(":nth-child("));
    expect(generated).toHaveLength(labels);
    for (const { prelude } of generated)
      expect(prelude).toMatch(/^table\.[a-z]+ > tbody > tr > :nth-child\(\d+\)::before$/);
  });

  it("selects elements, aria-current and the M1 table classes only", () => {
    const classes = Object.keys(COLUMN_SETS);
    for (const { prelude } of styleRules(RESTACK_CSS)) {
      // What is left of a selector once the pseudo-classes and combinators it may use are taken out.
      const names = prelude
        .replace(/::before|:root|:visited|:focus-visible|:nth-child\(\d+\)|:is\(|\)/g, " ")
        .replace(/[>,]/g, " ")
        .split(/\s+/)
        .filter(Boolean);
      for (const name of names) {
        const [element, className, ...rest] = name === "a[aria-current]" ? ["a"] : name.split(".");
        expect(rest, prelude).toEqual([]);
        expect(STYLED_ELEMENTS, prelude).toContain(element);
        if (className !== undefined) {
          expect(element, prelude).toBe("table");
          expect(classes, prelude).toContain(className);
        }
      }
    }
    expect(RESTACK_CSS).not.toMatch(/(^|[^-])role|data-/);
  });

  it("ships no web font, image, import or script hook", () => {
    expect(RESTACK_CSS).not.toMatch(/@font-face|@import|url\(|expression\(|javascript:/i);
    expect(RESTACK_CSS).toContain('font: 1rem / 1.5 Palatino, "Palatino Linotype", Georgia, serif;');
  });

  it("states every colour for light and dark, and falls back to system colours without light-dark()", () => {
    const [fallback, supports] = topLevelBlocks(RESTACK_CSS);
    expect(fallback.prelude).toBe(":root");
    expect(supports.prelude).toBe(`@supports ${PALETTE_SUPPORTS}`);
    const names = (body: string) => [...body.matchAll(/(--[a-z]+):/g)].map((m) => m[1]);
    const palette = [...supports.body.matchAll(/(--[a-z]+): light-dark\(#[0-9a-f]{6}, #[0-9a-f]{6}\);/g)].map(
      (m) => m[1],
    );
    expect(palette).toEqual(["--ink", "--muted", "--ground", "--shade", "--rule", "--link", "--visited", "--mark"]);
    expect(names(supports.body)).toEqual(palette);
    // `--mark` has no system fallback: its only use, the `mark` rule, sits inside the same @supports.
    expect(names(fallback.body)).toEqual(palette.filter((name) => name !== "--mark"));
    expect(fallback.body).not.toMatch(/#|light-dark|color-mix/);
    expect(styleRules(supports.body).map((r) => r.prelude)).toEqual([":root", "mark"]);
    // Every colour a rule uses is a declared custom property, never a literal.
    const used = new Set([...RESTACK_CSS.matchAll(/var\((--[a-z]+)\)/g)].map((m) => m[1]));
    expect([...used].sort()).toEqual([...palette].sort());
    const outsidePalette = RESTACK_CSS.replace(supports.body, "").replace(PALETTE_SUPPORTS, "");
    expect(outsidePalette).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(|hsl\(|color-mix\(/i);
  });

  it("keeps every text and link colour at WCAG AA (4.5:1) on every ground, light and dark", () => {
    const [, supports] = topLevelBlocks(RESTACK_CSS);
    const palette = new Map(
      [...supports.body.matchAll(/--([a-z]+): light-dark\((#[0-9a-f]{6}), (#[0-9a-f]{6})\);/g)].map(
        (m) => [m[1], { light: m[2], dark: m[3] }] as const,
      ),
    );
    /** WCAG 2.1 relative luminance of `#rrggbb`. */
    const luminance = (hex: string) => {
      const [r, g, b] = [1, 3, 5]
        .map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255)
        .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const contrast = (a: string, b: string) => {
      const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
      return (hi + 0.05) / (lo + 0.05);
    };
    expect(contrast("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrast("#767676", "#ffffff")).toBeGreaterThanOrEqual(4.5);
    expect(contrast("#777777", "#ffffff")).toBeLessThan(4.5);

    // Each ground with every colour of text the stylesheet can put on it.
    const pairs: [ground: string, texts: string[]][] = [
      // The page: body text, `dt` and the footer (muted), links.
      ["ground", ["ink", "muted", "link", "visited"]],
      // The header row. No rule puts muted text there; it is held to AA so a later rule can.
      ["shade", ["ink", "muted", "link", "visited"]],
      // M5 `<mark>`: `color: inherit` text and the tag link.
      ["mark", ["ink", "link", "visited"]],
    ];
    const checked: string[] = [];
    for (const scheme of ["light", "dark"] as const) {
      for (const [ground, texts] of pairs) {
        for (const text of texts) {
          const [bg, fg] = [palette.get(ground), palette.get(text)];
          expect(bg, ground).toBeDefined();
          expect(fg, text).toBeDefined();
          const ratio = contrast(fg![scheme], bg![scheme]);
          expect(ratio, `${text} on ${ground}, ${scheme}: ${ratio.toFixed(2)}`).toBeGreaterThanOrEqual(4.5);
          checked.push(`${scheme}:${text}/${ground}`);
        }
      }
    }
    expect(checked).toHaveLength(22);
    // Every palette colour is a ground or a text colour above, except the grid line, which is decoration.
    const covered = new Set(pairs.flatMap(([ground, texts]) => [ground, ...texts]));
    expect([...palette.keys()].filter((name) => !covered.has(name))).toEqual(["rule"]);
  });

  it("gives every table its own sideways scroll box and wraps long values at every width", () => {
    const base = topLevelBlocks(RESTACK_CSS)
      .filter((b) => !b.prelude.startsWith("@"))
      .map((b) => `${b.prelude} {${b.body}}`);
    expect(base).toContain(
      "table { display: block; max-width: 100%; overflow-x: auto; border-collapse: collapse; margin: 1rem 0; font-variant-numeric: tabular-nums; }",
    );
    expect(base).toContain("h1, p, dd, pre { overflow-wrap: anywhere; }");
    expect(base).toContain("pre { white-space: pre-wrap; }");
    expect(base).toContain("table.network td { overflow-wrap: anywhere; }");
    // Inside a cell, `anywhere` would shrink the column to one character: an observation's Target data.
    expect(base).toContain("td :is(p, dd) { overflow-wrap: break-word; }");
  });

  it("holds the restack rules, and nothing else, inside the media query", () => {
    const media = topLevelBlocks(RESTACK_CSS).at(-1)!;
    const inside = styleRules(media.body).map((r) => r.prelude);
    expect(inside.filter((p) => !p.includes(":nth-child("))).toEqual([
      "body",
      "dl",
      "dd",
      "table, caption, thead, tbody, th, td",
      "thead",
      "tr",
      "th, td",
      ":is(th, td)::before",
    ]);
    // Every generated label rule is inside it: above the breakpoint no cell shows a label.
    expect(RESTACK_CSS.replace(media.body, "")).not.toContain("::before");
  });

  it.each(Object.keys(COLUMN_SETS) as ColumnSet[])("labels every %s column with its <th> text", (set) => {
    const headers = [
      ...table({ columnSet: set, caption: "c", rows: [] }).matchAll(/<th scope="col">([^<]*)<\/th>/g),
    ].map((m) => m[1]);
    const labels: string[] = [];
    for (const m of RESTACK_CSS.matchAll(
      new RegExp(
        `table\\.${set} > tbody > tr > :nth-child\\((\\d+)\\)::before \\{ content: "([^"]*): "; content: "\\2: " / ""; \\}`,
        "g",
      ),
    )) {
      labels[Number(m[1]) - 1] = m[2];
    }
    expect(headers.length).toBeGreaterThan(0);
    expect(labels).toEqual(headers);
  });

  it("covers every column set, and only column sets", () => {
    const keyed = new Set([...RESTACK_CSS.matchAll(/table\.([a-z]+) > tbody/g)].map((m) => m[1]));
    expect([...keyed].sort()).toEqual(Object.keys(COLUMN_SETS).sort());
    expect([...keyed].sort()).toEqual(
      ["channels", "network", "observations", "operations", "records", "tags", "targets", "users"].sort(),
    );
  });

  it("restacks the caption as a full-width block and starts the caption and row header at the start edge", () => {
    expect(RESTACK_CSS).toContain("  table, caption, thead, tbody, th, td { display: block; }\n");
    // The start edge is a base rule now, so it holds at every width.
    expect(RESTACK_CSS).toContain("\ncaption { font-weight: bold; text-align: start; padding-bottom: 0.5rem; }\n");
    expect(RESTACK_CSS).toMatch(/\nth, td \{ [^}]*text-align: start; [^}]*\}\n/);
  });

  it("restacks each row as one wrapping line box, so short cells share a line (ets-zpdc.7)", () => {
    const media = topLevelBlocks(RESTACK_CSS).at(-1)!;
    const row = styleRules(media.body).find((r) => r.prelude === "tr");
    expect(row?.body).toContain("display: flex; flex-wrap: wrap;");
    // Cells keep markup order (no `order`, no grid placement), so the row header starts each box.
    expect(media.body).not.toMatch(/\border:|grid-(row|column|area)/);
    // The labels are muted, so a value stands apart from its label when cells share a line.
    expect(media.body).toContain("  :is(th, td)::before { color: var(--muted); }\n");
    // A flex item stops at its min-content width; an observation's Target data (hex chunks, a long
    // URL in a description) would widen the row past the screen without `min-width: 0`.
    expect(media.body).toContain("  th, td { border: 0; padding: 0; min-width: 0; }\n");
  });

  it("keeps Operations and Observations at 14px on phones too, over the phone row size", () => {
    expect(RESTACK_CSS).toContain(
      "\ntable.operations :is(caption, tr), table.observations :is(caption, tr) { font-size: 0.875rem; }\n",
    );
    const media = topLevelBlocks(RESTACK_CSS).at(-1)!;
    expect(styleRules(media.body).find((r) => r.prelude === "tr")?.body).toContain("font-size: 0.9375rem;");
  });

  it("wraps long values page-wide so 390px has no sideways scroll", () => {
    expect(RESTACK_CSS).toContain("  body { overflow-wrap: anywhere; padding: 0.75rem 1rem 2rem; }\n");
    // `pre` wraps at every width (ets-jo22), so the rule is a base rule, outside the media query.
    expect(RESTACK_CSS).toContain("\npre { white-space: pre-wrap; }\n");
  });

  it("keeps the table markup free of ARIA roles (Chromium keeps table semantics under display: block)", () => {
    const html = table({ columnSet: "records", caption: "c", rows: [['<th scope="row">r</th>', "<td>t</td>"]] });
    expect(html).not.toContain("role=");
  });

  it.each(Object.keys(COLUMN_SETS) as ColumnSet[])(
    'opens the %s table with tabindex="0", so a keyboard can scroll it inside its box',
    (set) => {
      const html = table({ columnSet: set, caption: "c", rows: [] });
      expect(html.match(/<table\b[^>]*>/g)).toEqual([`<table class="${set}" tabindex="0">`]);
      expect(html.startsWith(`<table class="${set}" tabindex="0">\n<caption>c</caption>`)).toBe(true);
    },
  );

  it("shows which table has keyboard focus, in the link colour", () => {
    expect(RESTACK_CSS).toContain("\ntable:focus-visible { outline: 2px solid var(--link); outline-offset: 2px; }\n");
  });

  it("is served as text/css with a body-hash ETag and 304", async () => {
    const res = restackGET(new Request("http://localhost/restack.css"));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/css; charset=utf-8");
    expect(await res.text()).toBe(RESTACK_CSS);
    const etag = res.headers.get("etag")!;
    expect(etag).toMatch(/^"[0-9a-f]{16}"$/);
    const again = restackGET(new Request("http://localhost/restack.css", { headers: { "If-None-Match": etag } }));
    expect(again.status).toBe(304);
    expect(await again.text()).toBe("");
    expect(again.headers.get("x-robots-tag")).toBeNull();
  });

  it("answers 405 with Allow to a non-GET method", async () => {
    const res = restackPOST();
    expect(res.status).toBe(405);
    expect(res.headers.get("allow")).toBe("GET, HEAD");
    expect(res.headers.get("content-type")).toMatch(/^text\/html/);
    expect(await res.text()).toContain('<code translate="no">method_not_allowed</code>');
  });

  it("is immutable at its content-hash URL and short-lived at any other", async () => {
    expect(RESTACK_VERSION).toBe(createHash("sha256").update(RESTACK_CSS).digest("hex").slice(0, 16));
    const versioned = restackGET(new Request(`http://localhost${RESTACK_STYLESHEET_HREF}`));
    expect(versioned.headers.get("cache-control")).toBe(CACHE_CONTROL.stylesheet);
    expect(versioned.headers.get("cache-control")).toContain("immutable");
    expect(versioned.headers.get("etag")).toBe(`"${RESTACK_VERSION}"`);
    for (const url of ["http://localhost/restack.css", "http://localhost/restack.css?v=0123456789abcdef"]) {
      const res = restackGET(new Request(url));
      expect(res.status).toBe(200);
      expect(await res.text()).toBe(RESTACK_CSS);
      expect(res.headers.get("cache-control")).toBe(CACHE_CONTROL.stylesheetUnversioned);
    }
  });
});

describe("§10 errors", () => {
  it.each([
    ["invalid_input", 400, false],
    ["invalid_cursor", 400, false],
    ["not_found", 404, false],
    ["method_not_allowed", 405, false],
    ["rate_limited", 429, true],
    ["subgraph_unavailable", 503, true],
    ["subgraph_behind", 503, true],
  ] as const)("%s answers %i in HTML and JSON alike", async (code, status, retryable) => {
    const html = errorResponse(code, { message: "m", meta: META });
    const json = errorResponse(code, { message: "m", meta: META }, "json");
    expect(html.status).toBe(status);
    expect(json.status).toBe(status);
    expect(json.headers.get("content-type")).toBe("application/json");
    expect(json.headers.get("cache-control")).toBe(html.headers.get("cache-control"));
    expect(json.headers.get("retry-after")).toBe(html.headers.get("retry-after"));
    expect(html.headers.get("retry-after") !== null).toBe(retryable);
    expect(await json.json()).toEqual({ error: { status, code, message: "m", retryable, indexedBlock: 64907247 } });
  });

  it("renders the catalog envelope with null indexedBlock when the subgraph was not read", () => {
    expect(JSON.stringify(errorBody("not_found", { message: "No tagging record 123 on Base Sepolia." }))).toBe(
      `{"error":{"status":404,"code":"not_found","message":"No tagging record 123 on Base Sepolia.","retryable":false,"indexedBlock":null}}`,
    );
  });

  it("gives HTML error pages the normal header and footer, and no script", async () => {
    const html = await errorResponse("not_found", { message: "No page at this address.", meta: META }).text();
    expect(html).toContain("<header>");
    expect(html).toContain("<title>404 Not found - Tagscan</title>");
    // §5.5: an error page has no description block.
    expect(html).not.toContain('name="description"');
    expect(html).not.toContain("og:");
    // §10: the status and its reason phrase in the h1, the message in a <p>, then the dl.
    expect(html).toContain(`<main>
<h1>404 Not found</h1>
<p>No page at this address.</p>
<dl>
<dt>Code</dt><dd><code translate="no">not_found</code></dd>
<dt>Retryable</dt><dd>no</dd>
<dt>Indexed to</dt><dd>block 64907247 at <time datetime="2026-11-28T22:01:58Z">2026-11-28 22:01 UTC</time></dd>
</dl>
</main>`);
    expect(html).toContain("<footer>\n<h2>Network</h2>");
    expect(clientScripts(html)).toEqual([]);
  });

  it("maps an upstream 429 to the JSON envelope with Retry-After, Link and identity", async () => {
    const res = upstreamErrorResponse({ kind: "rate_limited", retryAfterSeconds: 12 }, "json", {
      describedBy: scanUrl("/activity/graphql"),
    });
    expect(res.status).toBe(429);
    expect(res.headers.get("content-type")).toBe("application/json");
    expect(res.headers.get("retry-after")).toBe("12");
    expect(res.headers.get("cache-control")).toBe(CACHE_CONTROL.noStore);
    expect(res.headers.get("link")).toBe(`<${scanUrl("/activity/graphql")}>; rel="describedby"`);
    expect(res.headers.get("ets-chain-id")).toBe("84532");
    expect(res.headers.get("ets-indexed-block")).toBeNull();
    expect(await res.json()).toEqual({
      error: {
        status: 429,
        code: "rate_limited",
        message: "The subgraph is rate limiting Tagscan.",
        retryable: true,
        indexedBlock: null,
      },
    });
  });

  it("maps an unreadable subgraph to the JSON envelope, with the indexed state when _meta was read", async () => {
    const res = upstreamErrorResponse({ kind: "unavailable" }, "json", { meta: META });
    expect(res.status).toBe(503);
    expect(res.headers.get("content-type")).toBe("application/json");
    expect(res.headers.get("retry-after")).not.toBeNull();
    expect(res.headers.get("link")).toBeNull();
    expect(res.headers.get("ets-subgraph-deployment")).toBe(META.deployment);
    expect(res.headers.get("ets-indexed-block")).toBe("64907247");
    expect((await res.json()).error).toEqual({
      status: 503,
      code: "subgraph_unavailable",
      message: "The subgraph could not be read.",
      retryable: true,
      indexedBlock: 64907247,
    });
  });

  it("carries network identity on the JSON envelope and Allow on 405", async () => {
    const res = methodNotAllowedJson();
    expect(res.status).toBe(405);
    expect(res.headers.get("allow")).toBe("GET, HEAD");
    expect(res.headers.get("ets-chain-id")).toBe("84532");
    expect((await res.json()).error.indexedBlock).toBeNull();
  });
});
