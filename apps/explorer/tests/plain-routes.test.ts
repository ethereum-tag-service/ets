// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { GET as notFoundGET, POST as notFoundPOST } from "@/app/[...path]/route";
import { GET as homeGET, OPTIONS as homeOPTIONS } from "@/app/route";
import { ACTIVITY, ACTIVITY_INTRO } from "@/lib/plain/activity";
import { SUBGRAPH_BEHIND_SECONDS } from "@/lib/plain/http";
import { DECLARED_HOME } from "@/lib/plain/queries";
import { RESTACK_STYLESHEET_HREF } from "@/lib/plain/shell";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { activityRecords } from "./helpers/plain-list-subgraph";
import { clientScripts } from "./helpers/plain-scripts";

const NOW = 1795903318;

const PLATFORM = { taggingRecordCount: "253", tagCount: "248", taggerCount: "80", channelCountActive: "3" };

/** The home query's response: Platform totals, the latest records, `_meta`. */
function metaBody(timestamp = NOW - 4, hasIndexingErrors = false, platform: unknown = PLATFORM) {
  return {
    data: {
      platform,
      taggingRecords: activityRecords(3),
      _meta: {
        deployment: "QmVzYYJzDsEt9oBTLirapZrkYX5HY6SZZNtQ2xP5wik5UF",
        hasIndexingErrors,
        block: {
          number: 64907247,
          hash: "0x5aa6a89b3d44297c695061c8e5f9bb1cd9f995d9a71bc5b53380926289bcbefb",
          timestamp,
        },
      },
    },
  };
}

function stubUpstream(response: Response | Error | DOMException) {
  const fetchMock = vi.fn(async () => {
    if (!(response instanceof Response)) throw response;
    return response;
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const request = (headers: Record<string, string> = {}) => new Request("http://localhost/", { headers });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW * 1000);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("GET /", () => {
  it("renders server-side HTML with no client script, validators and no robots header", async () => {
    const fetchMock = stubUpstream(Response.json(metaBody()));
    const res = await homeGET(request());
    const html = await res.text();

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(res.headers.get("etag")).toMatch(/^W\/"b64907247-5aa6a89b3d44-/);
    expect(res.headers.get("last-modified")).toBe(new Date((NOW - 4) * 1000).toUTCString());
    expect(res.headers.get("cache-control")).toContain("s-maxage=");
    expect(res.headers.get("x-robots-tag")).toBeNull();
    expect(clientScripts(html)).toEqual([]);
    expect(html).toContain("<h1>Tagscan</h1>");
    expect(html).toContain("<header>");
    expect(html).toContain('<a href="https://sepolia.scan.ets.xyz/" aria-current="page">Home</a>');
    expect(html).toContain('<link rel="canonical" href="https://sepolia.scan.ets.xyz/">');
    expect(html).toContain("<dt>Chain id</dt><dd>84532</dd>");
    expect(html).toContain(
      '<dt>GraphQL</dt><dd><code translate="no">https:/<wbr>/<wbr>sepolia.data.ets.xyz/<wbr>graphql</code></dd>',
    );
    expect(html).not.toContain("QmVzYYJzDsEt9oBT");
    expect(html).toContain("<dt>Indexed to</dt><dd>block 64907247 at <time datetime=");
    expect(html).toContain(`<link rel="stylesheet" href="${RESTACK_STYLESHEET_HREF}">`);
    expect(html).not.toContain("Subgraph reports indexing errors.");
    expect(html).not.toContain("application/ld+json");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("sends the declared home query as its one request", async () => {
    const fetchMock = stubUpstream(Response.json(metaBody()));
    await homeGET(request());
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const init = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(JSON.parse(String(init.body))).toEqual({ query: DECLARED_HOME.query, variables: DECLARED_HOME.variables });
  });

  it("states the Platform totals as a dl, each label linking its list", async () => {
    stubUpstream(Response.json(metaBody()));
    const html = await (await homeGET(request())).text();
    expect(html).toContain(`<h2>Protocol totals</h2>
<dl>
<dt><a href="https://sepolia.scan.ets.xyz/activity">Tagging records</a></dt><dd>253</dd>
<dt><a href="https://sepolia.scan.ets.xyz/tags">Tags</a></dt><dd>248</dd>
<dt><a href="https://sepolia.scan.ets.xyz/users">Taggers</a></dt><dd>80</dd>
<dt><a href="https://sepolia.scan.ets.xyz/channels">Active channels</a></dt><dd>3</dd>
</dl>`);
    expect(html).toContain('<dt>Active channels</dt><dd><code translate="no">Platform.channelCountActive</code>.');
  });

  it("says what ETS is under the h1, linking Concepts and ets.xyz, and describes itself in the head", async () => {
    stubUpstream(Response.json(metaBody()));
    const html = await (await homeGET(request())).text();
    const orientation =
      "The Ethereum Tag Service (ETS) is an onchain registry of tags and tagging records: who tagged which target, with which tags, through which channel. Tagscan shows what the ETS subgraph has indexed on Base Sepolia.";
    expect(html).toContain(`<h1>Tagscan</h1>
<p>${orientation} <a href="https://sepolia.scan.ets.xyz/docs/concepts">Concepts</a> defines the terms. <a href="https://ets.xyz" rel="external">ets.xyz</a> describes the protocol.</p>
<h2>Protocol totals</h2>`);
    expect(html).toContain(`<title>Tagscan: the explorer for Ethereum Tag Service, Base Sepolia</title>
<meta name="description" content="${orientation}">`);
    expect(html).toContain(`<meta property="og:description" content="${orientation}">`);
    expect(html).toContain('<meta property="og:url" content="https://sepolia.scan.ets.xyz/">');
    expect(html).toContain(
      '<p><a href="https://sepolia.scan.ets.xyz/"><b>Tagscan</b></a>: the explorer for Ethereum Tag Service, Base Sepolia</p>',
    );
  });

  it("is recorded in PLAIN-HTML.md §8.6 Home exactly", async () => {
    stubUpstream(Response.json(metaBody()));
    const html = await (await homeGET(request())).text();
    const paragraph = /<h1>Tagscan<\/h1>\n(<p>.*<\/p>)\n/.exec(html)?.[1];
    expect(paragraph).toBeDefined();
    expect(readFileSync(resolve(__dirname, "../../../docs/design/PLAIN-HTML.md"), "utf8")).toContain(
      `\`\`\`html\n${paragraph}\n\`\`\``,
    );
  });

  it("defines the totals in plain words, naming the Platform field and no event or flag", async () => {
    stubUpstream(Response.json(metaBody()));
    const html = await (await homeGET(request())).text();
    expect(html).toContain(
      '<dt>Taggers</dt><dd><code translate="no">Platform.taggerCount</code>. Tagger addresses, each counted once. The Users list holds every address the subgraph indexes as a user; taggers are those with the Tagger role.</dd>',
    );
    expect(html).toContain(
      '<dt>Active channels</dt><dd><code translate="no">Platform.channelCountActive</code>. A counter, not a count of the Channels list: plus 1 when a channel is added, minus 1 when the protocol locks a channel, plus 1 when the protocol unlocks it. A channel added twice counts twice. A channel paused by its owner still counts. The Channels list includes locked channels.</dd>',
    );
    for (const name of [
      "ChannelAdded",
      "ChannelLockToggled",
      "ReleaseAddressesEmitted",
      "lockedByProtocol",
      "isTagger",
    ]) {
      expect(html).not.toContain(name);
    }
  });

  it("lists the latest records with the Activity table markup and links /activity", async () => {
    stubUpstream(Response.json(metaBody()));
    const html = await (await homeGET(request())).text();
    expect(html).toContain('<table class="records" tabindex="0">\n<caption>Tagging records, newest first</caption>');
    expect(html.match(/<th scope="row">/g)).toHaveLength(3);
    expect(html).toContain('<a href="https://sepolia.scan.ets.xyz/records/1" translate="no">');
    expect(html).toContain('<p><a href="https://sepolia.scan.ets.xyz/activity">View all activity</a></p>');
  });

  it("names the selection policy in the Activity column definitions, between the intro and the table", async () => {
    stubUpstream(Response.json(metaBody()));
    const html = await (await homeGET(request())).text();
    const definitions = ACTIVITY.columnDefinitions as string;
    expect(definitions).toContain("Selection: ");
    expect(html).toContain(`${ACTIVITY_INTRO}\n${definitions}\n<table class="records" tabindex="0">`);
    expect(html.split("<summary>What the columns mean</summary>")).toHaveLength(2);
  });

  it("states a null Platform as no totals indexed", async () => {
    stubUpstream(Response.json(metaBody(NOW - 4, false, null)));
    const res = await homeGET(request());
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("<p>No protocol totals indexed.</p>");
  });

  it("answers 503 subgraph_unavailable when the response lacks the home fields", async () => {
    const { _meta } = metaBody().data;
    stubUpstream(Response.json({ data: { _meta } }));
    const res = await homeGET(request());
    expect(res.status).toBe(503);
    expect(await res.text()).toContain('<code translate="no">subgraph_unavailable</code>');
  });

  it("states indexing errors without failing", async () => {
    stubUpstream(Response.json(metaBody(NOW - 4, true)));
    const res = await homeGET(request());
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("<p>Subgraph reports indexing errors.</p>");
  });

  it("answers 304 with no body and the 200's caching headers to a matching If-None-Match", async () => {
    stubUpstream(Response.json(metaBody()));
    const ok = await homeGET(request());
    const etag = ok.headers.get("etag")!;
    stubUpstream(Response.json(metaBody()));
    const res = await homeGET(request({ "If-None-Match": etag }));
    expect(res.status).toBe(304);
    expect(await res.text()).toBe("");
    for (const name of ["etag", "cache-control", "last-modified", "x-robots-tag"]) {
      expect(res.headers.get(name), name).toBe(ok.headers.get(name));
    }
  });

  it("answers 200 to a matching If-Modified-Since alone", async () => {
    stubUpstream(Response.json(metaBody()));
    const lastModified = (await homeGET(request())).headers.get("last-modified")!;
    stubUpstream(Response.json(metaBody()));
    const res = await homeGET(request({ "If-Modified-Since": lastModified }));
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("<h1>Tagscan</h1>");
  });

  it("answers 503 subgraph_behind past the threshold", async () => {
    stubUpstream(Response.json(metaBody(NOW - SUBGRAPH_BEHIND_SECONDS - 1)));
    const res = await homeGET(request());
    const html = await res.text();
    expect(res.status).toBe(503);
    expect(res.headers.get("retry-after")).toBe("30");
    expect(html).toContain('<code translate="no">subgraph_behind</code>');
    expect(html).toContain("<dt>Indexed to</dt>");
  });

  it("puts subgraph_behind ahead of a matching If-None-Match", async () => {
    stubUpstream(Response.json(metaBody(NOW - SUBGRAPH_BEHIND_SECONDS - 1)));
    const res = await homeGET(request({ "If-None-Match": "*" }));
    expect(res.status).toBe(503);
    expect(await res.text()).toContain("subgraph_behind");
  });

  it.each([
    ["errors in the response", () => Response.json({ errors: [{ message: "boom" }] })],
    ["upstream 500", () => new Response("oops", { status: 500 })],
    [
      "malformed JSON",
      () => new Response("{not json", { status: 200, headers: { "Content-Type": "application/json" } }),
    ],
    [
      "a null block timestamp",
      () =>
        Response.json({
          data: { _meta: { ...metaBody().data._meta, block: { number: 1, hash: "0x1", timestamp: null } } },
        }),
    ],
    ["connection refused", () => new Error("ECONNREFUSED")],
    ["a timeout", () => new DOMException("The operation was aborted due to timeout", "TimeoutError")],
  ])("answers 503 subgraph_unavailable with Retry-After on %s", async (_label, make) => {
    stubUpstream(make());
    const res = await homeGET(request());
    expect(res.status).toBe(503);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("retry-after")).toBe("30");
    expect(await res.text()).toContain('<code translate="no">subgraph_unavailable</code>');
  });

  it.each([
    ["12", "12"],
    [null, "30"],
    ["-5", "30"],
    ["12abc", "30"],
  ])("answers 429 with Retry-After %s from upstream as %s", async (upstream, expected) => {
    const headers: Record<string, string> = upstream === null ? {} : { "Retry-After": upstream };
    stubUpstream(new Response("slow down", { status: 429, headers }));
    const res = await homeGET(request());
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe(expected);
  });

  it("answers 405 to other methods", async () => {
    const res = homeOPTIONS();
    expect(res.status).toBe(405);
    expect(res.headers.get("allow")).toBe("GET, HEAD");
  });
});

describe("unknown path", () => {
  it("answers a real 404 in plain HTML", async () => {
    const res = notFoundGET();
    const html = await res.text();
    expect(res.status).toBe(404);
    expect(res.headers.get("x-robots-tag")).toBeNull();
    expect(html).toContain("<h1>404 Not found</h1>");
    expect(html).toContain('<code translate="no">not_found</code>');
    expect(clientScripts(html)).toEqual([]);
    expect(notFoundPOST().status).toBe(405);
  });
});
