// @vitest-environment node
/**
 * GA4 on the plain-HTML scanner (`ets-o1lk.17`; PLAIN-HTML.md §1 register,
 * ADR-003 "Enhancements"): the shell emits Google's gtag.js snippet only
 * with a valid measurement id, on a production deployment, with no preview
 * prefix; only on HTML pages; and the route script guard still rejects
 * every route-supplied script.
 */
import type { AnalyticsEnv } from "@/lib/plain/shell";
import { afterEach, describe, expect, it, vi } from "vitest";
import { META, NOW, activityRecords, stubListSubgraph } from "./helpers/plain-list-subgraph";
import { clientScripts } from "./helpers/plain-scripts";

const ID = "G-TEST123";
const ON: AnalyticsEnv = { measurementId: ID, vercelEnv: "production", previewPrefix: "" };

const SNIPPET = `<script async src="https://www.googletagmanager.com/gtag/js?id=G-TEST123"></script>
<script>
window.dataLayer = window.dataLayer || [];
function gtag(){dataLayer.push(arguments);}
gtag('js', new Date());
gtag('config', 'G-TEST123', {"surface":"scanner","env":"production"});
</script>
`;

/** The shell module loaded fresh. */
async function loadShell() {
  vi.resetModules();
  return import("@/lib/plain/shell");
}

function stubAnalyticsEnv(measurementId = ID, vercelEnv = "production") {
  vi.stubEnv("NEXT_PUBLIC_GA_MEASUREMENT_ID", measurementId);
  vi.stubEnv("VERCEL_ENV", vercelEnv);
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("analyticsHead", () => {
  it("emits the gtag.js loader and config for a valid id on production with no preview prefix", async () => {
    const { analyticsHead } = await loadShell();
    expect(analyticsHead(ON)).toBe(SNIPPET);
  });

  it("emits nothing when the measurement id is unset or empty", async () => {
    const { analyticsHead } = await loadShell();
    expect(analyticsHead({ ...ON, measurementId: undefined })).toBe("");
    expect(analyticsHead({ ...ON, measurementId: "" })).toBe("");
  });

  it.each([
    ["a Universal Analytics id", "UA-12345-1"],
    ["a lower-case id", "g-test123"],
    ["a bare prefix", "G-"],
    ["markup", 'G-1"></script><script>alert(1)</script>'],
    ["a quote", "G-1'"],
    ["whitespace", " G-TEST123"],
  ])("rejects %s as the measurement id", async (_, measurementId) => {
    const { analyticsHead } = await loadShell();
    expect(analyticsHead({ ...ON, measurementId })).toBe("");
  });

  it.each([["preview"], ["development"], [undefined]])("emits nothing when VERCEL_ENV is %s", async (vercelEnv) => {
    const { analyticsHead } = await loadShell();
    expect(analyticsHead({ ...ON, vercelEnv })).toBe("");
  });

  it("emits nothing under a preview prefix", async () => {
    const { analyticsHead } = await loadShell();
    expect(analyticsHead({ ...ON, previewPrefix: "/plain" })).toBe("");
  });

  it("reads NEXT_PUBLIC_GA_MEASUREMENT_ID and VERCEL_ENV from the environment", async () => {
    const { analyticsHead } = await loadShell();
    stubAnalyticsEnv();
    expect(analyticsHead()).toBe(SNIPPET);
    stubAnalyticsEnv(ID, "preview");
    expect(analyticsHead()).toBe("");
  });

  it("reads NEXT_PUBLIC_VERCEL_ENV first, so the build-inlined value opens the gate without VERCEL_ENV at runtime", async () => {
    const { analyticsEnv, analyticsHead } = await loadShell();
    vi.stubEnv("NEXT_PUBLIC_GA_MEASUREMENT_ID", ID);
    vi.stubEnv("VERCEL_ENV", undefined);
    vi.stubEnv("NEXT_PUBLIC_VERCEL_ENV", "production");
    expect(analyticsEnv().vercelEnv).toBe("production");
    expect(analyticsHead()).toBe(SNIPPET);
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_VERCEL_ENV", "preview");
    expect(analyticsHead()).toBe("");
  });
});

describe("measurement id with surrounding whitespace", () => {
  it.each([
    ["a trailing newline", `${ID}\n`],
    ["spaces", `  ${ID}  `],
    ["CR+LF", `${ID}\r\n`],
  ])("trims %s: the gate is valid and the snippet carries the bare id", async (_, stored) => {
    const { analyticsEnv, analyticsGate, analyticsHead } = await loadShell();
    vi.stubEnv("NEXT_PUBLIC_GA_MEASUREMENT_ID", stored);
    vi.stubEnv("NEXT_PUBLIC_VERCEL_ENV", "production");
    const env = analyticsEnv();
    expect(env.measurementId).toBe(ID);
    expect(analyticsGate(env)).toMatchObject({ measurementId: "valid", renders: true });
    const head = analyticsHead();
    expect(head).toBe(SNIPPET);
    expect(head).toContain(`gtag/js?id=${ID}"`);
    expect(head).toContain(`gtag('config', '${ID}',`);
  });
});

describe("analyticsGate and the /internal/status Analytics section", () => {
  it.each([
    ["unset", { measurementId: undefined }, "unset", false],
    ["invalid", { measurementId: "UA-1" }, "invalid", false],
    ["valid but preview", { vercelEnv: "preview" }, "valid", false],
    ["valid with no environment", { vercelEnv: undefined }, "valid", false],
    ["valid under a prefix", { previewPrefix: "/plain" }, "valid", false],
    ["valid on production", {}, "valid", true],
  ] as const)("states the id as %s without its value", async (_, over, idState, renders) => {
    const { analyticsGate } = await loadShell();
    const gate = analyticsGate({ ...ON, ...over });
    expect(gate).toEqual({
      measurementId: idState,
      vercelEnv: "vercelEnv" in over ? over.vercelEnv : "production",
      previewPrefix: "previewPrefix" in over ? over.previewPrefix : "",
      renders,
    });
    expect(JSON.stringify(gate)).not.toContain(ID);
  });

  it("renders the gate on /internal/status, never the measurement id", async () => {
    await loadShell();
    const { analyticsSection, renderStatus } = await import("@/lib/plain/status");
    vi.stubEnv("NEXT_PUBLIC_GA_MEASUREMENT_ID", ID);
    vi.stubEnv("VERCEL_ENV", undefined);
    vi.stubEnv("NEXT_PUBLIC_VERCEL_ENV", "production");
    const status = renderStatus({ meta: { kind: "ok", meta: META }, chainHead: 1, wallets: null, nowMs: NOW * 1000 });
    expect(status).toContain(`<h2>Analytics</h2>
<dl>
<dt>Snippet on pages</dt><dd>Rendered</dd>
<dt>Renders when</dt><dd>Measurement id valid, environment <code translate="no">production</code> and preview prefix empty</dd>
<dt>Measurement id</dt><dd>set, valid</dd>
<dt>Environment</dt><dd><code translate="no">production</code></dd>
<dt>Preview prefix</dt><dd>empty</dd>
</dl>`);
    expect(status).not.toContain(ID);
    const closed = analyticsSection({
      measurementId: "invalid",
      vercelEnv: undefined,
      previewPrefix: "",
      renders: false,
    });
    expect(closed).toContain("<dt>Snippet on pages</dt><dd>Not rendered</dd>");
    expect(closed).toContain("<dt>Measurement id</dt><dd>set, invalid</dd>");
    expect(closed).toContain("<dt>Environment</dt><dd>unset</dd>");
    expect(
      analyticsSection({ measurementId: "unset", vercelEnv: "<x>", previewPrefix: "/p", renders: false }),
    ).toContain(
      '<dt>Environment</dt><dd><code translate="no">&lt;x&gt;</code></dd>\n<dt>Preview prefix</dt><dd><code translate="no">/p</code></dd>',
    );
  });
});

describe("renderPage with analytics on", () => {
  it("puts the snippet in head once, after the route head, and the document otherwise unchanged", async () => {
    const { renderPage } = await loadShell();
    const parts = { title: "T", head: '<link rel="next" href="/x">\n', main: "<p>x</p>", meta: META };
    const without = renderPage(parts);
    stubAnalyticsEnv();
    const html = renderPage(parts);
    expect(html).toBe(without.replace("</head>", `${SNIPPET}</head>`));
    expect(html.split("googletagmanager.com").length).toBe(2);
    expect(clientScripts(html)).toEqual([]);
  });

  it.each([
    ["an inline script", { head: "<script>gtag('config', 'G-X')</script>\n", main: "<p>x</p>" }],
    ["the gtag loader", { main: '<script async src="https://www.googletagmanager.com/gtag/js?id=G-X"></script>' }],
    ["the shell's own snippet", { main: SNIPPET }],
  ])("still rejects %s from a route", async (_, parts) => {
    const { renderPage } = await loadShell();
    stubAnalyticsEnv();
    expect(() => renderPage({ title: "T", meta: META, ...parts })).toThrow(/route markup carries a script/);
  });

  it("leaves the snippet out of a page that opts out, and out of /internal/status", async () => {
    const { renderPage } = await loadShell();
    const { renderStatus } = await import("@/lib/plain/status");
    stubAnalyticsEnv();
    expect(renderPage({ title: "T", main: "<p>x</p>", meta: META, analytics: false })).not.toContain("<script");
    const status = renderStatus({ meta: { kind: "ok", meta: META }, chainHead: 1, wallets: null, nowMs: NOW * 1000 });
    expect(status).toContain('<meta http-equiv="refresh"');
    expect(status).not.toContain("<script");
  });
});

describe("machine views carry no analytics", () => {
  it("leaves .json, .atom, error JSON, sitemap and robots without the snippet; the HTML page has it", async () => {
    vi.useFakeTimers({ now: NOW * 1000, toFake: ["Date"] });
    await loadShell();
    stubAnalyticsEnv();
    const table = await import("@/app/activity/route");
    const json = await import("@/app/activity.json/route");
    const atom = await import("@/app/activity.atom/route");
    const sitemap = await import("@/app/sitemap.xml/route");
    const robots = await import("@/app/robots.txt/route");
    const at = (path: string) => new Request(`http://localhost${path}`);

    stubListSubgraph(activityRecords(3), "taggingRecords", "timestamp");
    const page = await table.GET(at("/activity"));
    expect(page.headers.get("Content-Type")).toMatch(/^text\/html/);
    expect(await page.text()).toContain(SNIPPET);

    const machine = [
      await json.GET(at("/activity.json")),
      await atom.GET(at("/activity.atom")),
      await json.GET(at("/activity.json?after=not-a-cursor")),
      robots.GET(at("/robots.txt")),
    ];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        const { query } = JSON.parse(String(init.body)) as { query: string };
        const windows = Object.fromEntries([...query.matchAll(/(\w+_\d+): /g)].map(([, alias]) => [alias, []]));
        return Response.json({ data: { ...windows, _meta: META } });
      }),
    );
    machine.push(await sitemap.GET(at("/sitemap.xml")));

    expect(machine.map((res) => [res.status, res.headers.get("Content-Type")?.split(";")[0]])).toEqual([
      [200, "application/json"],
      [200, "application/atom+xml"],
      [400, "application/json"],
      [200, "text/plain"],
      [200, "application/xml"],
    ]);
    for (const res of machine) {
      const body = await res.text();
      expect(body).not.toContain("googletagmanager");
      expect(body).not.toContain("gtag(");
    }
  });
});
