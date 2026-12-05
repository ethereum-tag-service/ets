// @vitest-environment node
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { GET as aboutGET, POST as aboutPOST } from "@/app/about/route";
import { GET as termGET } from "@/app/docs/concepts/[term]/route";
import { GET as conceptsGET } from "@/app/docs/concepts/route";
import { GET as statusGET, POST as statusPOST } from "@/app/internal/status/route";
import { type TermSlug, listTerms } from "@/lib/copy";
import { SELECTION_POLICY_COPY } from "@/lib/observations";
import { ENTITY_ROUTES, listPath } from "@/lib/plain/about";
import { CONSUMER_POLICIES, TERM_SCOPES, type TermScope } from "@/lib/plain/concepts";
import { ERROR_STATUS } from "@/lib/plain/errors";
import { endpointText, escapeHtml, fullId, uriText } from "@/lib/plain/html";
import { FEEDBACK_URL, SOURCE_REPO, scanUrl } from "@/lib/plain/http";
import { channelLink, rowHeader, tagLink, userLink } from "@/lib/plain/links";
import { PAGE_SIZE, pageNav } from "@/lib/plain/list";
import type { IndexedMeta } from "@/lib/plain/meta";
import { NETWORK, NETWORK_HEADER_NAMES, networkHeaders } from "@/lib/plain/network";
import { RESTACK_STYLESHEET_HREF } from "@/lib/plain/shell";
import { HEALTHY_LAG_SECONDS, STATUS_REFRESH_META, subgraphHealth } from "@/lib/plain/status";
import { SYSTEM_WALLETS } from "@/lib/status";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clientScripts } from "./helpers/plain-scripts";

const statusReads = vi.hoisted(() => ({
  fetchChainHead: vi.fn<() => Promise<number>>(),
  fetchWalletBalances: vi.fn(),
}));

vi.mock("@/lib/status", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/status")>()),
  ...statusReads,
}));

/** The repository root: every repo path a page links must exist under it. */
const REPO_ROOT = resolve(__dirname, "../../..");

const NOW = 1795903318;
const DEPLOYMENT = "QmVzYYJzDsEt9oBTLirapZrkYX5HY6SZZNtQ2xP5wik5UF";

function meta(timestamp = NOW - 4, hasIndexingErrors = false): IndexedMeta {
  return {
    deployment: DEPLOYMENT,
    hasIndexingErrors,
    block: { number: 64907247, hash: "0x5aa6a89b3d44297c695061c8e5f9bb1cd9f995d9a71bc5b53380926289bcbefb", timestamp },
  };
}

function stubMeta(response: Response | Error) {
  const fetchMock = vi.fn(async () => {
    if (response instanceof Error) throw response;
    return response.clone();
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const okMeta = (m = meta()) => Response.json({ data: { _meta: m } });
const request = (path: string, headers: Record<string, string> = {}) =>
  new Request(`http://localhost${path}`, { headers });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW * 1000);
  statusReads.fetchChainHead.mockResolvedValue(64907267);
  statusReads.fetchWalletBalances.mockResolvedValue({
    wallets: [
      {
        label: "Deployer",
        role: "ETSAdmin; holds the admin role",
        address: "0x79ad5B204d8050A762925C093e90214AB8aCc262",
        balanceEth: "0.5000",
        thresholdEth: 0.01,
        isLow: false,
      },
      {
        label: "Tagcaster channel",
        role: "Pays tagging fees",
        address: "0xfbE66D895cE170f96AB0EB859D374F0B2EaAC322",
        balanceEth: "0.0200",
        thresholdEth: 0.03,
        isLow: true,
      },
      {
        label: "Tagcaster signer",
        role: "Signs and submits Tagcaster writes; pays gas",
        address: "0xf40fCF53FB64A44315AaF763A0E9cC8361fe73e8",
        balanceEth: "ERROR",
        thresholdEth: 0.01,
        isLow: true,
      },
    ],
    errors: ["Tagcaster signer: boom"],
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("GET /docs/concepts", () => {
  it("lists every glossary term, protocol terms apart from Tagscan terms and policies", async () => {
    stubMeta(okMeta());
    const res = await conceptsGET(request("/docs/concepts"));
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(res.headers.get("etag")).toMatch(/^W\/"b64907247-/);
    expect(clientScripts(html)).toEqual([]);
    // §5.5: the description is the opening paragraph.
    const intro =
      "Terms Tagscan uses. Protocol terms describe what ETS records. Market terms describe the TAG coin market, which ETS does not record. Tagscan terms and policies are Tagscan's own and are not protocol facts.";
    expect(html).toContain(`<h1>Concepts</h1>\n<p>${intro}</p>`);
    expect(html).toContain(
      `<title>Concepts - Tagscan</title>\n<meta name="description" content="${escapeHtml(intro)}">`,
    );
    expect(html).toContain('<link rel="canonical" href="https://sepolia.scan.ets.xyz/docs/concepts">');
    expect(html).toContain('<a href="https://sepolia.scan.ets.xyz/docs/concepts" aria-current="page">Concepts</a>');

    const headings = ["<h2>Protocol terms</h2>", "<h2>Market terms</h2>", "<h2>Tagscan terms</h2>"];
    const bounds = [...headings, "<h2>Tagscan policies</h2>"].map((h) => html.indexOf(h));
    expect(bounds.every((b, i) => b > 0 && (i === 0 || b > bounds[i - 1]))).toBe(true);
    const sections: Record<TermScope, string> = {
      protocol: html.slice(bounds[0], bounds[1]),
      market: html.slice(bounds[1], bounds[2]),
      etscan: html.slice(bounds[2], bounds[3]),
    };
    for (const term of listTerms()) {
      const dt = `<dt><a href="${scanUrl(`/docs/concepts/${term.slug}`)}">${escapeHtml(term.label)}</a></dt><dd>${escapeHtml(term.short)}</dd>`;
      for (const scope of Object.keys(sections) as TermScope[]) {
        if (scope === TERM_SCOPES[term.slug]) expect(sections[scope], term.slug).toContain(dt);
        else expect(sections[scope], term.slug).not.toContain(dt);
      }
    }
    const policies = html.slice(bounds[3], html.indexOf("</main>"));
    expect(policies).toContain(
      `<dt id="observation-selection">Observation selection</dt><dd>${escapeHtml(SELECTION_POLICY_COPY)}</dd>`,
    );
    // Each policy source is its title, then the repo path as a link to the file on GitHub (ets-tnk3).
    expect(policies).toContain(
      `<dd>Source: Tagscan observation selection: <a href="${SOURCE_REPO}/blob/main/apps/explorer/lib/observations.ts" rel="external"><code translate="no">apps/<wbr>explorer/<wbr>lib/<wbr>observations.ts</code></a>; Autonomous target data spec, §11.3: <a href="${SOURCE_REPO}/blob/main/docs/architecture/AUTONOMOUS-TARGET-DATA-SPEC.md" rel="external"><code translate="no">docs/<wbr>architecture/<wbr>AUTONOMOUS-TARGET-DATA-SPEC.md</code></a></dd>`,
    );
    const main = html.slice(0, html.indexOf("<footer>"));
    const githubHrefs = [...main.matchAll(/href="(https:\/\/github\.com[^"]*)"/g)].map(([, href]) => href);
    expect(githubHrefs).toEqual(
      CONSUMER_POLICIES.flatMap((policy) => policy.sources.map(([, path]) => `${SOURCE_REPO}/blob/main/${path}`)),
    );
    for (const policy of CONSUMER_POLICIES) {
      for (const [, path] of policy.sources) expect(existsSync(resolve(REPO_ROOT, path)), path).toBe(true);
    }
    // A page with no table links the shared stylesheet too (§13 decision 2).
    expect(html).toContain(`<link rel="stylesheet" href="${RESTACK_STYLESHEET_HREF}">`);
  });

  /** The decision table in `lib/plain/concepts.ts`: scope, and the `lib/copy.ts` text it rests on. */
  const SCOPE_TABLE: [TermSlug, TermScope, string][] = [
    ["tagging-record", "protocol", "the onchain citation that says who tagged which target"],
    ["tag", "protocol", "the canonical onchain registry entry for a hashtag string"],
    ["target", "protocol", "The protocol stores the target URI"],
    ["channel", "protocol", "The protocol records the channel"],
    ["tagger", "protocol", "Tagscan shows the tagger as a protocol fact"],
    ["attribution-mode", "protocol", "The protocol records the mode"],
    ["tokenized", "protocol", "a registered tag has an attached ERC-20 TAG coin address"],
    ["registered", "protocol", "the tag string exists in the ETS tag registry"],
    ["tag-coin", "protocol", "deployed through the protocol's Clanker integration"],
    ["sponsor-roles", "protocol", "who paid each part of a tagging request"],
    ["operation", "protocol", "a recorded create, append, replace, or remove action"],
    ["provenance", "protocol", "the audit trail for who tagged what, how, where, when, and who paid"],
    ["onchain", "protocol", "recorded by the ETS contracts on Base, not only inferred by Tagscan"],
    ["settlement-payer", "protocol", "ETS keeps that role separate from gas sponsor and fee sponsor"],
    ["tagging-revenue", "protocol", "Cumulative ETS protocol fees collected from tagging records"],
    ["record-type", "protocol", "A required string each tagging record carries"],
    ["target-data-observation", "protocol", "An immutable onchain assertion a producer published about a target"],
    ["volume", "market", "Volume belongs to the TAG coin market, not to tag usage count"],
    ["pool", "market", "market infrastructure around the coin, not the tag registry entry itself"],
    ["trading-revenue", "market", "Cumulative LP fees from TAG coin swaps"],
    ["channel-earnings", "market", "of LP fees on coins of tags published through it"],
    ["record-cost", "etscan", "Cost sums amounts measured at different points"],
    ["target-kind", "etscan", "An explorer-derived classification"],
    ["tag-trading-revenue", "etscan", "Tagscan sums those fees per tag"],
  ];

  it("covers every glossary term exactly once in the scope table", () => {
    expect(SCOPE_TABLE.map(([slug]) => slug).sort()).toEqual(
      listTerms()
        .map((t) => t.slug)
        .sort(),
    );
  });

  it.each(SCOPE_TABLE)("scopes %s as %s, per its copy text", (slug, scope, quote) => {
    expect(TERM_SCOPES[slug]).toBe(scope);
    const term = listTerms().find((t) => t.slug === slug)!;
    expect(`${term.short} ${term.long}`).toContain(quote);
  });

  it("serves without the subgraph, stating Indexed to unknown and not stored", async () => {
    stubMeta(new Error("ECONNREFUSED"));
    const res = await conceptsGET(request("/docs/concepts"));
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("etag")).toBeNull();
    expect(html).toContain("<dt>Indexed to</dt><dd>unknown</dd>");
  });

  it("answers 304 to a matching If-None-Match", async () => {
    stubMeta(okMeta());
    const etag = (await conceptsGET(request("/docs/concepts"))).headers.get("etag")!;
    const res = await conceptsGET(request("/docs/concepts", { "If-None-Match": etag }));
    expect(res.status).toBe(304);
    expect(await res.text()).toBe("");
  });
});

describe("GET /docs/concepts/<term>", () => {
  it("renders the glossary entry as headings, paragraphs and dl", async () => {
    stubMeta(okMeta());
    const res = await termGET(request("/docs/concepts/tagging-record"), { params: { term: "tagging-record" } });
    const html = await res.text();
    const term = listTerms().find((t) => t.slug === "tagging-record")!;
    expect(res.status).toBe(200);
    expect(clientScripts(html)).toEqual([]);
    expect(html).toContain(
      `<h1>Tagging record</h1>\n<p>${escapeHtml(term.short)}</p>\n<h2>Definition</h2>\n<p>${escapeHtml(term.long)}</p>`,
    );
    expect(html).toContain(
      `<title>Tagging record - Concepts - Tagscan</title>\n<meta name="description" content="${escapeHtml(term.short)}">`,
    );
    expect(html).toContain("<dt>Scope</dt><dd>Protocol term</dd>");
    expect(html).toContain(`<dt>Related terms</dt>\n<dd><a href="${scanUrl("/docs/concepts/tag")}">Tag</a></dd>`);
    expect(html).toContain('<link rel="canonical" href="https://sepolia.scan.ets.xyz/docs/concepts/tagging-record">');
    expect(html).toContain('aria-current="true">Concepts</a>');
    expect(html).not.toContain("<h2>Tagscan policy</h2>");
  });

  it("labels market and Tagscan terms and states the policy beside the term it governs", async () => {
    stubMeta(okMeta());
    const kind = await (await termGET(request(""), { params: { term: "target-kind" } })).text();
    expect(kind).toContain("<dt>Scope</dt><dd>Tagscan term. Computed or chosen by Tagscan, not a protocol field.</dd>");
    const volume = await (await termGET(request(""), { params: { term: "volume" } })).text();
    expect(volume).toContain("<dt>Scope</dt><dd>Market term. Not recorded by ETS.</dd>");
    const observation = await (await termGET(request(""), { params: { term: "target-data-observation" } })).text();
    expect(observation).toContain("<dt>Scope</dt><dd>Protocol term</dd>");
    expect(observation).toContain("<h2>Tagscan policy</h2>");
    expect(observation).toContain(escapeHtml(SELECTION_POLICY_COPY));
    expect(observation).toContain(
      `<a href="${SOURCE_REPO}/blob/main/apps/explorer/lib/observations.ts" rel="external"><code translate="no">apps/<wbr>explorer/<wbr>lib/<wbr>observations.ts</code></a>`,
    );
  });

  it.each(["no-such-term", "__proto__", "Tagging-Record"])("answers 404 not_found for %s", async (slug) => {
    stubMeta(okMeta());
    const res = await termGET(request(`/docs/concepts/${slug}`), { params: { term: slug } });
    const html = await res.text();
    expect(res.status).toBe(404);
    expect(res.headers.get("cache-control")).toBe("public, max-age=0, s-maxage=60");
    expect(html).toContain("<h1>404 Not found</h1>");
    expect(html).toContain('<code translate="no">not_found</code>');
  });
});

describe("subgraphHealth", () => {
  it("is healthy under the lag threshold with no indexing errors", () => {
    expect(subgraphHealth(meta(NOW - (HEALTHY_LAG_SECONDS - 1)), NOW * 1000)).toEqual({
      lagSeconds: HEALTHY_LAG_SECONDS - 1,
      healthy: true,
    });
  });

  it("is unhealthy at the threshold, and with indexing errors", () => {
    expect(subgraphHealth(meta(NOW - HEALTHY_LAG_SECONDS), NOW * 1000).healthy).toBe(false);
    expect(subgraphHealth(meta(NOW, true), NOW * 1000)).toEqual({ lagSeconds: 0, healthy: false });
  });

  it("counts clock skew as no lag", () => {
    expect(subgraphHealth(meta(NOW + 30), NOW * 1000).lagSeconds).toBe(0);
  });

  it("restates the API's 100-block line at about 5 blocks a second", () => {
    expect(HEALTHY_LAG_SECONDS).toBe(100 / 5);
  });
});

describe("GET /internal/status", () => {
  it("renders health in seconds of lag, noindex, no store, with the registered meta refresh only", async () => {
    stubMeta(okMeta(meta(NOW - 4)));
    const res = await statusGET();
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(clientScripts(html)).toEqual([]);
    expect(html).toContain(STATUS_REFRESH_META);
    expect(html.match(/<meta http-equiv/g)).toHaveLength(1);
    expect(html).not.toContain('rel="canonical"');
    expect(html).toContain("Not protocol state.");
    expect(html).toContain("<dt>Health</dt><dd>Healthy</dd>\n<dt>Index lag</dt><dd>4 s</dd>");
    expect(html).toContain(
      `<dt>Healthy when</dt><dd>Index lag under ${HEALTHY_LAG_SECONDS} s and no indexing errors</dd>`,
    );
    expect(html).toContain("<dt>Chain head (RPC)</dt><dd>block 64907267</dd>");
    expect(html).toContain("<dt>Blocks behind</dt><dd>20</dd>");
    expect(html).toContain(`<dt>Deployment</dt><dd>${fullId(DEPLOYMENT)}</dd>`);
    expect(html).toContain(
      `<dt>Endpoint</dt><dd><code translate="no">${endpointText(NETWORK.subgraphUrl)}</code></dd>\n<dt>API key</dt><dd>unset</dd>`,
    );
    expect(html).not.toContain("<dt>Version</dt>");
    expect(html).toContain("<dt>Deployer</dt>\n<dd>ETSAdmin; holds the admin role</dd>");
    expect(html).toContain("<dd>0.5000 ETH</dd>\n<dd>Low under 0.01 ETH</dd>\n<dt>");
    expect(html).toContain("<dd>0.0200 ETH</dd>\n<dd>Low under 0.03 ETH</dd>\n<dd>Low</dd>");
    expect(html).toContain("<dd>Balance could not be read.</dd>\n<dd>Low under 0.01 ETH</dd>\n</dl>");
    expect(html).not.toContain(", position ");
  });

  it("watches the Base Sepolia operational wallets, each with its own low threshold", () => {
    expect(SYSTEM_WALLETS.map((w) => [w.label, w.address, w.thresholdEth])).toEqual([
      ["Deployer", "0x79ad5B204d8050A762925C093e90214AB8aCc262", 0.01],
      ["Platform", "0xd0883EC0d40106dbf99bB457A2a97e81444df026", 0.01],
      ["Tagcaster channel", "0xfbE66D895cE170f96AB0EB859D374F0B2EaAC322", 0.03],
      ["Tagcaster signer", "0xf40fCF53FB64A44315AaF763A0E9cC8361fe73e8", 0.01],
    ]);
  });

  it("states an unhealthy subgraph past the lag line", async () => {
    stubMeta(okMeta(meta(NOW - 45)));
    const html = await (await statusGET()).text();
    expect(html).toContain("<dt>Health</dt><dd>Unhealthy</dd>\n<dt>Index lag</dt><dd>45 s</dd>");
  });

  it("serves 200 stating each failed read", async () => {
    stubMeta(new Error("ECONNREFUSED"));
    statusReads.fetchChainHead.mockRejectedValue(new Error("rpc down"));
    statusReads.fetchWalletBalances.mockRejectedValue(new Error("rpc down"));
    const res = await statusGET();
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(html).toContain("<dt>Health</dt><dd>Unknown</dd>\n<dt>Subgraph read</dt><dd>unavailable</dd>");
    expect(html).toContain("<dt>Chain head (RPC)</dt><dd>unavailable</dd>");
    expect(html).toContain("<p>Wallet balances could not be read.</p>");
    expect(html).toContain("<dt>Indexed to</dt><dd>unknown</dd>");
  });

  it("states health Unknown, not Unhealthy, when the subgraph rate limits", async () => {
    stubMeta(new Response("slow down", { status: 429 }));
    const html = await (await statusGET()).text();
    expect(html).toContain("<dt>Health</dt><dd>Unknown</dd>\n<dt>Subgraph read</dt><dd>rate limited</dd>");
    expect(html).not.toContain("Unhealthy");
  });

  it("answers 405 to other methods", () => {
    expect(statusPOST().status).toBe(405);
  });
});

describe("GET /about", () => {
  it("states network identity from config and the subgraph", async () => {
    stubMeta(okMeta());
    const res = await aboutGET(request("/about"));
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(clientScripts(html)).toEqual([]);
    expect(html).toContain('<link rel="canonical" href="https://sepolia.scan.ets.xyz/about">');
    const intro = `Tagscan: the explorer for Ethereum Tag Service. This deployment serves ${NETWORK.name}. One deployment serves one network.`;
    expect(html).toContain(`<title>About Tagscan</title>\n<meta name="description" content="${intro}">`);
    expect(html).toContain(`<h1>About Tagscan</h1>\n<p>${intro}</p>`);
    expect(html).toContain(`<dt>Network</dt><dd>${NETWORK.name}</dd>\n<dt>Chain id</dt><dd>${NETWORK.chainId}</dd>`);
    for (const [name, address] of NETWORK.contracts) {
      expect(html).toContain(
        `<dd><code translate="no">${name}</code> <a href="https://sepolia.basescan.org/address/${address}"`,
      );
    }
    expect(html).toContain(
      `<dt>Subgraph endpoint</dt><dd><code translate="no">${endpointText(NETWORK.subgraphUrl)}</code></dd>\n<dt>Subgraph deployment</dt>`,
    );
    expect(html).not.toContain("Subgraph version");
    expect(html).toContain(`<dt>Subgraph deployment</dt><dd>${fullId(DEPLOYMENT)}</dd>`);
  });

  it("lists entity routes that agree with the link helpers and the navigation", async () => {
    stubMeta(okMeta());
    const html = await (await aboutGET(request("/about"))).text();
    const linked: Record<string, string> = {
      activity: rowHeader("/records", "7"),
      targets: rowHeader("/targets", "7"),
      tags: tagLink({ id: "7", displayVersion: "#x" }),
      channels: channelLink({ id: "0xab" }),
      users: userLink("0xab"),
    };
    for (const entity of ENTITY_ROUTES) {
      expect(html).toContain(`<dd>List: <a href="${scanUrl(listPath(entity.list))}">`);
      expect(html).toContain(uriText(scanUrl(entity.detail)));
      const sample = entity.detail.replace(/<(id|address)>/, entity.idForm === "decimal" ? "7" : "0xab");
      expect(linked[entity.list]).toContain(`href="${scanUrl(sample)}"`);
    }
  });

  it("states formats, pagination, search and every error code from config", async () => {
    stubMeta(okMeta());
    const html = await (await aboutGET(request("/about"))).text();
    expect(html).toContain(uriText(scanUrl("/<list>.json")));
    expect(html).toContain(uriText(scanUrl("/<list>.atom")));
    expect(html).toContain(uriText(scanUrl("/<list>/graphql")));
    expect(pageNav({ first: null, prev: null, next: "x" })).toContain(`Next ${PAGE_SIZE}`);
    expect(html).toContain(`${PAGE_SIZE} rows a page`);
    expect(html).toContain(uriText(scanUrl("/search?q=<text>")));
    for (const [code, status] of Object.entries(ERROR_STATUS)) {
      expect(html).toContain(`<dt><code translate="no">${code}</code></dt><dd>${status}</dd>`);
    }
    expect(Object.keys(networkHeaders(meta()))).toEqual([...NETWORK_HEADER_NAMES]);
    for (const header of NETWORK_HEADER_NAMES) {
      expect(html).toContain(`<code translate="no">${header}</code>`);
    }
    // The error envelope's exception: without _meta, networkHeaders drops the last two.
    expect(Object.keys(networkHeaders(null))).toEqual(NETWORK_HEADER_NAMES.slice(0, 2));
    expect(html).toContain(
      `An error response sent before the subgraph's <code translate="no">_meta</code> was read omits <code translate="no">ETS-Subgraph-Deployment</code> and <code translate="no">ETS-Indexed-Block</code>.`,
    );
    // CORS on the .json views (§8.2, ets-zpdc.8).
    expect(html).toContain(
      `<p>The <code translate="no">.json</code> views send <code translate="no">Access-Control-Allow-Origin: *</code>.</p>`,
    );
  });

  it("states the §8.2/§8.5 cursor contract, with Atom's RFC 5005 previous", async () => {
    stubMeta(okMeta());
    const html = await (await aboutGET(request("/about"))).text();
    const section = html.slice(html.indexOf("<h2>Pagination</h2>"), html.indexOf("<h2>Search</h2>"));
    expect(section).toContain(`JSON is the subgraph's response unchanged: ascending, ${PAGE_SIZE + 1} rows`);
    expect(section).toContain("HTML and Atom show the rows in list order.");
    expect(section).toContain(`With ${PAGE_SIZE} or fewer newer rows, 307 to the bare URL of the same view.`);
    expect(section).toContain('400 <code translate="no">invalid_cursor</code>');
    expect(section).toContain(
      '<dt>JSON</dt><dd>The <code>Link</code> header: <code>rel="first"</code>, <code>rel="prev"</code> and <code>rel="next"</code>',
    );
    expect(section).toContain('<code>rel="describedby"</code> to the list\'s GraphQL page');
    expect(section).toContain(
      '<dt>Atom</dt><dd><code>link</code> elements <code>rel="first"</code>, <code>rel="previous"</code> (RFC 5005)',
    );
    expect(html).not.toContain("same rows, same cursor");
  });

  it("links each source it names to the repository on GitHub (ets-tnk3)", async () => {
    stubMeta(okMeta());
    const html = await (await aboutGET(request("/about"))).text();
    const githubHrefs = [...html.matchAll(/href="(https:\/\/github\.com[^"]*)"/g)].map(([, href]) => href);
    const documents = [
      "docs/design/PLAIN-HTML.md",
      "docs/architecture/ADR-003-ETSCAN-PLAIN-HTML-RENDERING.md",
      "docs/architecture/ETS-PROTOCOL-CONSTITUTION.md",
    ];
    expect(githubHrefs).toEqual([
      // "Other ways to read the same data": the subgraph folder, then the repository.
      `${SOURCE_REPO}/tree/main/apps/data-api`,
      SOURCE_REPO,
      // Sources: the repository, Feedback, then each document.
      SOURCE_REPO,
      FEEDBACK_URL,
      ...documents.map((path) => `${SOURCE_REPO}/blob/main/${path}`),
      // The §3 footer.
      FEEDBACK_URL,
    ]);
    for (const path of ["apps/data-api", ...documents]) expect(existsSync(resolve(REPO_ROOT, path)), path).toBe(true);
    expect(html).toContain(
      '<dt>Your own graph-node</dt><dd>Run graph-node with the open-source subgraph: <a href="https://github.com/ethereum-tag-service/ets/tree/main/apps/data-api" rel="external"><code translate="no">apps/<wbr>data-api</code></a> in <a href="https://github.com/ethereum-tag-service/ets" rel="external"><code translate="no">https:/<wbr>/<wbr>github.com/<wbr>ethereum-tag-service/<wbr>ets</code></a>.</dd>',
    );
    expect(html).toContain(
      '<li>Source repository: <a href="https://github.com/ethereum-tag-service/ets" rel="external"><code translate="no">https:/<wbr>/<wbr>github.com/<wbr>ethereum-tag-service/<wbr>ets</code></a></li>\n<li><a href="https://github.com/ethereum-tag-service/ets/issues" rel="external">Feedback</a></li>',
    );
    expect(html).toContain(
      '<li>Tagscan plain-HTML design language: <a href="https://github.com/ethereum-tag-service/ets/blob/main/docs/design/PLAIN-HTML.md" rel="external"><code translate="no">docs/<wbr>design/<wbr>PLAIN-HTML.md</code></a></li>',
    );
  });

  it("serves without the subgraph, the deployment unknown", async () => {
    stubMeta(new Error("ECONNREFUSED"));
    const res = await aboutGET(request("/about"));
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("<dt>Subgraph deployment</dt><dd>unknown</dd>");
    expect(aboutPOST().status).toBe(405);
  });
});
