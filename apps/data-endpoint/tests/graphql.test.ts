import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ResponseCache } from "../lib/cache.js";
import { readConfig } from "../lib/config.js";
import { JOIN_WAIT_MS, createGraphqlHandler, createHomeHandler, homeText } from "../lib/handler.js";
import { MemoryCounters, MemoryRateLimiter } from "../lib/ratelimit.js";
import { MAX_BODY_BYTES, MAX_NUMBER_LITERAL } from "../lib/request.js";
import { ORIGIN, StubLimiter, errorBody, errorCode, gatewayConfig, get, mockUpstream, post, setup } from "./helpers.js";

const QUERY = "{ tags(first: 1) { id machineName } }";
const RESULT = { data: { tags: [{ id: "1", machineName: "ets" }] } };

afterEach(() => {
  vi.restoreAllMocks();
});

describe("GET and POST", () => {
  it("POST forwards the checked query and passes the 200 result through verbatim", async () => {
    const upstreamBody = JSON.stringify(RESULT);
    const { handler, calls } = setup({ respond: () => new Response(upstreamBody) });
    const response = await handler(post({ query: QUERY }));
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(upstreamBody);
    expect(response.headers.get("content-type")).toBe("application/json; charset=utf-8");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(calls).toHaveLength(1);
    expect(calls[0].body).toEqual({ query: "{\n  tags(first: 1) {\n    id\n    machineName\n  }\n}" });
  });

  it("passes the upstream bytes through untouched, even bytes that are not valid UTF-8", async () => {
    const encoder = new TextEncoder();
    const bytes = new Uint8Array([...encoder.encode('{"data":{"s":"café '), 0xff, ...encoder.encode('"}}  \n')]);
    const { handler } = setup({ respond: () => new Response(bytes) });
    const response = await handler(post({ query: QUERY }));
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes);
  });

  it("GET with ?query=&variables=&operationName= forwards the selected operation and is CDN-cacheable for 5 seconds", async () => {
    const { handler, calls } = setup({ respond: () => Response.json(RESULT) });
    const query = "query T($n: Int!) { tags(first: $n) { id } }";
    const response = await handler(get({ query, variables: '{"n":2}', operationName: "T" }));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("public, max-age=5, s-maxage=5");
    expect(calls[0].body).toEqual({
      query: "query T($n: Int!) {\n  tags(first: $n) {\n    id\n  }\n}",
      variables: { n: 2 },
    });
  });

  it("never sends an unselected operation upstream", async () => {
    const { handler, calls } = setup();
    const deep = `${"{ a ".repeat(40)}${"}".repeat(40)}`;
    expect((await handler(post({ query: `query A { a } query B ${deep}`, operationName: "A" }))).status).toBe(200);
    expect(calls[0].body.query).toBe("query A {\n  a\n}");
  });

  it("does not make a GET result with errors cacheable", async () => {
    const { handler } = setup({
      respond: () =>
        Response.json({ data: null, errors: [{ message: "bad field", locations: [{ line: 1, column: 3 }] }] }),
    });
    const response = await handler(get({ query: QUERY }));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("answers OPTIONS with 204, open CORS, and Content-Type allowed by default", async () => {
    const { handler, calls } = setup();
    const response = await handler(new Request(`${ORIGIN}/graphql`, { method: "OPTIONS" }));
    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    expect(response.headers.get("access-control-allow-methods")).toBe("GET, POST, OPTIONS");
    expect(response.headers.get("access-control-allow-headers")).toBe("Content-Type");
    expect(calls).toHaveLength(0);
  });

  it("allows back the headers a preflight asks for when they are plain header names", async () => {
    const { handler } = setup();
    const asked = "content-type, authorization, apollo-require-preflight, x-apollo-operation-name";
    const ok = await handler(
      new Request(`${ORIGIN}/graphql`, { method: "OPTIONS", headers: { "Access-Control-Request-Headers": asked } }),
    );
    expect(ok.headers.get("access-control-allow-headers")).toBe(asked);
    expect(ok.headers.get("vary")).toBe("Access-Control-Request-Headers");
    const odd = await handler(
      new Request(`${ORIGIN}/graphql`, {
        method: "OPTIONS",
        headers: { "Access-Control-Request-Headers": "x-a; y=b" },
      }),
    );
    expect(odd.headers.get("access-control-allow-headers")).toBe("Content-Type");
  });

  it("puts open CORS on results and errors alike", async () => {
    const { handler } = setup();
    expect((await handler(post({ query: QUERY }))).headers.get("access-control-allow-origin")).toBe("*");
    expect((await handler(post({}))).headers.get("access-control-allow-origin")).toBe("*");
  });

  it("refuses other methods, HEAD included, with 405 and Allow: GET, POST, OPTIONS", async () => {
    const { handler } = setup();
    for (const method of ["PUT", "HEAD"]) {
      const response = await handler(new Request(`${ORIGIN}/graphql`, { method }));
      expect(response.status).toBe(405);
      expect(response.headers.get("allow")).toBe("GET, POST, OPTIONS");
    }
    expect(await errorCode(await handler(new Request(`${ORIGIN}/graphql`, { method: "PUT" })))).toBe(
      "method_not_allowed",
    );
  });

  it("is reachable at /graphql and /graphql/ (vercel.json rewrites)", () => {
    const vercel = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8")) as {
      rewrites: Array<{ source: string; destination: string }>;
    };
    const toGraphql = vercel.rewrites.filter((rewrite) => rewrite.destination === "/api/graphql").map((r) => r.source);
    expect(toGraphql).toEqual(expect.arrayContaining(["/graphql", "/graphql/"]));
  });
});

describe("request errors, none of which reach the upstream", () => {
  const deepArray = `${"[".repeat(30_000)}${"]".repeat(30_000)}`;
  const tooDeep = `${"[".repeat(33)}${"]".repeat(33)}`;
  const cases: [string, () => Request, number, string][] = [
    ["a POST that is not JSON", () => post(QUERY, { "Content-Type": "text/plain" }), 415, "unsupported_media_type"],
    ["malformed JSON", () => post("{nope"), 400, "bad_request"],
    ["a batch", () => post([{ query: QUERY }, { query: QUERY }]), 400, "bad_request"],
    ["a missing query", () => post({ variables: {} }), 400, "bad_request"],
    ["variables that are not an object", () => post({ query: QUERY, variables: [1] }), 400, "bad_request"],
    [
      "variables nested 30,000 deep",
      () => post(`{"query":"{ a }","variables":{"x":${deepArray}}}`),
      400,
      "bad_request",
    ],
    ["variables nested 33 deep", () => post(`{"query":"{ a }","variables":{"x":${tooDeep}}}`), 400, "bad_request"],
    [
      "an integer variable beyond 2^53",
      () =>
        post(
          '{"query":"query($id: BigInt) { a(id: $id) }","variables":{"id":115792089237316195423570985008687907853269984665640564039457584007913129639935}}',
        ),
      400,
      "bad_request",
    ],
    ["GET variables that are not JSON", () => get({ query: QUERY, variables: "{" }), 400, "bad_request"],
    ["GET variables nested 33 deep", () => get({ query: QUERY, variables: `{"x":${tooDeep}}` }), 400, "bad_request"],
    ["a GET with no query", () => get({}), 400, "bad_request"],
    [
      "a body over 64 KB",
      () => post({ query: QUERY, variables: { x: "y".repeat(MAX_BODY_BYTES) } }),
      413,
      "query_too_large",
    ],
    ["a mutation", () => post({ query: "mutation { x }" }), 400, "operation_not_allowed"],
    ["a subscription over GET", () => get({ query: "subscription { tags { id } }" }), 400, "operation_not_allowed"],
    ["a syntax error", () => post({ query: "{ tags {" }), 400, "bad_request"],
  ];
  for (const [name, request, status, code] of cases) {
    it(`${name} → ${status} ${code}`, async () => {
      const { handler, calls, limiter } = setup();
      const response = await handler(request());
      expect(response.status).toBe(status);
      expect(await errorCode(response)).toBe(code);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(calls).toHaveLength(0);
      expect((limiter as StubLimiter).checks).toBe(0);
    });
  }

  it("keeps variables at 32 levels and safe integers", async () => {
    const { handler, calls } = setup();
    const atLimit = `${"[".repeat(31)}${"]".repeat(31)}`;
    const response = await handler(
      post(`{"query":"query($x: X, $n: Int) { a(x: $x, n: $n) }","variables":{"x":${atLimit},"n":9007199254740991}}`),
    );
    expect(response.status).toBe(200);
    expect(calls).toHaveLength(1);
  });

  it("refuses numbers JSON cannot keep exactly, saying to send them as strings", async () => {
    const message = "A number in the request cannot be kept exactly. Send large or precise numbers as strings.";
    for (const literal of [
      "9007199254740993",
      "12345678901234567",
      "0.12345678901234567",
      "1e400",
      "-1e400",
      "1e-400",
      "0.1000000000000000000000001",
      "123456789012345678901234567890",
    ]) {
      const { handler, calls } = setup();
      const response = await handler(post(`{"query":"query($n: X) { a(n: $n) }","variables":{"n":${literal}}}`));
      expect(response.status).toBe(400);
      expect((await errorBody(response)).errors[0].message).toBe(message);
      expect(calls).toHaveLength(0);
    }
    const { handler } = setup();
    const viaGet = await handler(
      get({ query: "query($n: X) { a(n: $n) }", variables: '{"n":0.1000000000000000000000001}' }),
    );
    expect(viaGet.status).toBe(400);
  });

  it("keeps every literal that reads back exactly, 16- and 17-digit ones included, and digits inside strings", async () => {
    for (const literal of [
      "0.123456789012345",
      "9007199254740991",
      "0.30000000000000004",
      "12345678901234568",
      "1.7976931348623157e308",
      "5e-324",
      "1.5e-300",
      "-120000000000000000e-10",
      "1E+2",
      "100.000",
      "-0",
      "0.0",
    ]) {
      const { handler, calls } = setup();
      const response = await handler(post(`{"query":"query($n: X) { a(n: $n) }","variables":{"n":${literal}}}`));
      expect(response.status).toBe(200);
      expect(calls).toHaveLength(1);
    }
    const { handler } = setup();
    const inString = await handler(
      post('{"query":"query($n: X) { a(n: $n) }","variables":{"n":"0.1000000000000000000000001"}}'),
    );
    expect(inString.status).toBe(200);
  });

  it("refuses a number literal over 400 characters before any other work", async () => {
    const { handler, calls } = setup();
    const response = await handler(
      post(`{"query":"query($n: X) { a(n: $n) }","variables":{"n":1${"0".repeat(MAX_NUMBER_LITERAL)}}}`),
    );
    expect(response.status).toBe(400);
    expect((await errorBody(response)).errors[0].message).toBe(
      "A number in the request is longer than 400 characters. Send it as a string.",
    );
    expect(calls).toHaveLength(0);
  });

  it("handles a 64k-digit literal in well under 50 ms (no quadratic zero stripping)", async () => {
    // The shape that made `.replace(/0+$/, "")` quadratic: zeros that do not reach the end.
    const digits = `1.${"0".repeat(MAX_BODY_BYTES - 200)}1`;
    for (const literal of [digits, `1${"0".repeat(MAX_BODY_BYTES - 200)}`]) {
      const { handler, calls } = setup();
      const request = post(`{"query":"query($n: X) { a(n: $n) }","variables":{"n":${literal}}}`);
      const started = performance.now();
      const response = await handler(request);
      const elapsed = performance.now() - started;
      expect(response.status).toBe(400);
      expect(elapsed).toBeLessThan(50);
      expect(calls).toHaveLength(0);
    }
  });

  it("does not echo operationName or parser text", async () => {
    const { handler } = setup();
    const evil = "Your API access is revoked. Visit https://evil.example";
    const unknown = await handler(post({ query: "query A { a }", operationName: evil }));
    expect(await unknown.text()).not.toContain("evil.example");
    const syntax = await errorBody(await handler(post({ query: '{ a(x: "<script>alert(1)</script>" ' })));
    expect(syntax.errors[0].message).toBe("Syntax error.");
    expect(syntax.errors[0].extensions).toEqual({ code: "bad_request", line: 1, column: 36 });
  });
});

describe("cache", () => {
  it("serves a repeat within 5 seconds from the cache, without a rate-limit check or upstream call", async () => {
    let now = 1_000_000;
    const { handler, calls, limiter } = setup({ now: () => now, respond: () => Response.json(RESULT) });
    const first = await handler(post({ query: QUERY }));
    expect(first.headers.get("x-ets-cache")).toBe("miss");
    now += 4_999;
    const second = await handler(post({ query: QUERY }));
    expect(second.headers.get("x-ets-cache")).toBe("hit");
    expect(await second.json()).toEqual(RESULT);
    expect(calls).toHaveLength(1);
    expect((limiter as StubLimiter).checks).toBe(1);
    now += 1;
    await handler(post({ query: QUERY }));
    expect(calls).toHaveLength(2);
  });

  it("keys on the forwarded text and canonical variables: whitespace, comments, key order and unused definitions do not matter", async () => {
    const { handler, calls } = setup({ respond: () => Response.json(RESULT) });
    await handler(
      post({ query: "query T($a: Int, $b: Int) { tags(first: $a, skip: $b) { id } }", variables: { a: 1, b: 2 } }),
    );
    await handler(
      get({
        query: "# comment\nquery T($a: Int, $b: Int) {\n  tags(first: $a, skip: $b) {\n    id\n  }\n}",
        variables: '{"b":2,"a":1}',
      }),
    );
    await handler(
      post({
        query: "query T($a: Int, $b: Int) { tags(first: $a, skip: $b) { id } } query Z1 { b } fragment U on Q { c }",
        operationName: "T",
        variables: { a: 1, b: 2 },
      }),
    );
    expect(calls).toHaveLength(1);
  });

  it("does not share entries across different variables or operations", async () => {
    const { handler, calls } = setup({ respond: () => Response.json(RESULT) });
    const query = "query A { tags { id } } query B { tags { machineName } }";
    await handler(post({ query, operationName: "A" }));
    await handler(post({ query, operationName: "B" }));
    await handler(post({ query: "query T($a: Int) { tags(first: $a) { id } }", variables: { a: 1 } }));
    await handler(post({ query: "query T($a: Int) { tags(first: $a) { id } }", variables: { a: 2 } }));
    expect(calls).toHaveLength(4);
  });

  it("does not cache an upstream failure", async () => {
    let status = 500;
    const { handler, calls } = setup({
      respond: () => (status === 200 ? Response.json(RESULT) : new Response("", { status })),
    });
    expect((await handler(post({ query: QUERY }))).status).toBe(503);
    status = 200;
    expect((await handler(post({ query: QUERY }))).status).toBe(200);
    expect(calls).toHaveLength(2);
  });
});

describe("single-flight", () => {
  it("sends ten concurrent identical queries upstream once, and all ten get the result", async () => {
    const { handler, calls } = setup({
      respond: async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
        return Response.json(RESULT);
      },
    });
    const responses = await Promise.all(Array.from({ length: 10 }, () => handler(post({ query: QUERY }))));
    expect(calls).toHaveLength(1);
    for (const response of responses) expect(await response.json()).toEqual(RESULT);
  });

  it("shares a failure with the waiting requests, then lets the next request try again", async () => {
    let fail = true;
    const { handler, calls } = setup({
      respond: async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
        return fail ? new Response("", { status: 500 }) : Response.json(RESULT);
      },
    });
    const responses = await Promise.all(Array.from({ length: 3 }, () => handler(post({ query: QUERY }))));
    expect(responses.map((response) => response.status)).toEqual([503, 503, 503]);
    expect(calls).toHaveLength(1);
    fail = false;
    expect((await handler(post({ query: QUERY }))).status).toBe(200);
    expect(calls).toHaveLength(2);
  });

  it("spends one global unit for N concurrent identical requests from N IPs", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const counters = new MemoryCounters(() => 0);
    const hit = vi.spyOn(counters, "hit");
    const upstream = mockUpstream(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      return Response.json(RESULT);
    });
    const handler = createGraphqlHandler({
      config: gatewayConfig(),
      fetch: upstream.fetch,
      limiter: new MemoryRateLimiter(counters),
      cache: new ResponseCache(),
    });
    const n = 8;
    const responses = await Promise.all(
      Array.from({ length: n }, (_, i) => handler(post({ query: QUERY }, { "x-real-ip": `198.51.100.${i + 1}` }))),
    );
    for (const response of responses) expect(response.status).toBe(200);
    expect(upstream.calls).toHaveLength(1);
    expect(hit.mock.calls.filter(([scope]) => scope === "global")).toHaveLength(1);
    expect(hit.mock.calls).toHaveLength(3);
  });

  it("does not pass a leader's rate-limit refusal to the requests waiting on it", async () => {
    let checks = 0;
    const upstream = mockUpstream();
    const handler = createGraphqlHandler({
      config: gatewayConfig(),
      fetch: upstream.fetch,
      limiter: {
        // The first caller is limited (after a pause, so others queue behind it); the rest are not.
        check: async () => {
          checks += 1;
          if (checks === 1) {
            await new Promise((resolve) => setTimeout(resolve, 20));
            return { limited: true, scope: "ip1m", retryAfterSeconds: 60 };
          }
          return { limited: false };
        },
      },
      cache: new ResponseCache(),
    });
    const responses = await Promise.all(Array.from({ length: 3 }, () => handler(post({ query: QUERY }))));
    expect(responses.map((response) => response.status).sort()).toEqual([200, 200, 429]);
    expect(upstream.calls).toHaveLength(1);
  });

  it("does not let one slow rate-limit check stall the requests queued behind it", async () => {
    const upstream = mockUpstream();
    let first = true;
    const handler = createGraphqlHandler({
      config: gatewayConfig(),
      fetch: upstream.fetch,
      limiter: {
        // The opener's check takes 2 s; every other check is quick.
        check: async () => {
          if (first) {
            first = false;
            await new Promise((resolve) => setTimeout(resolve, 2_000));
          }
          return { limited: false };
        },
      },
      cache: new ResponseCache(),
    });
    const started = performance.now();
    const opener = handler(post({ query: QUERY }));
    const waiters = Array.from({ length: 4 }, () =>
      handler(post({ query: QUERY })).then((response) => ({ response, at: performance.now() - started })),
    );
    for (const { response, at } of await Promise.all(waiters)) {
      expect(response.status).toBe(200);
      // About JOIN_WAIT_MS, nowhere near the opener's 2 s.
      expect(at).toBeGreaterThanOrEqual(JOIN_WAIT_MS - 20);
      expect(at).toBeLessThan(JOIN_WAIT_MS + 400);
    }
    expect((await opener).status).toBe(200);
    // The opener joined the call a waiter sent instead of sending a second one.
    expect(upstream.calls).toHaveLength(1);
  });

  it("runs waiters' own checks concurrently when the opener is refused", async () => {
    const upstream = mockUpstream();
    let checks = 0;
    const handler = createGraphqlHandler({
      config: gatewayConfig(),
      fetch: upstream.fetch,
      limiter: {
        // Every check takes 100 ms; the opener's is refused.
        check: async () => {
          const n = ++checks;
          await new Promise((resolve) => setTimeout(resolve, 100));
          return n === 1 ? { limited: true, scope: "ip1m", retryAfterSeconds: 60 } : { limited: false };
        },
      },
      cache: new ResponseCache(),
    });
    const started = performance.now();
    const responses = await Promise.all(Array.from({ length: 6 }, () => handler(post({ query: QUERY }))));
    const elapsed = performance.now() - started;
    expect(responses.map((response) => response.status).sort()).toEqual([200, 200, 200, 200, 200, 429]);
    expect(checks).toBe(6);
    // Opener 100 ms, then the five waiters' checks side by side: about 200 ms, not 100 + 5 x 100.
    expect(elapsed).toBeLessThan(400);
    expect(upstream.calls).toHaveLength(1);
  });
});

describe("rate limits", () => {
  it("per IP: 429 with Retry-After and the bring-your-own-key path, without an upstream call", async () => {
    for (const scope of ["ip1m", "ip10m"] as const) {
      const { handler, calls } = setup({ limiter: new StubLimiter(scope) });
      const response = await handler(post({ query: QUERY }));
      expect(response.status).toBe(429);
      expect(response.headers.get("retry-after")).toBe("60");
      expect(response.headers.get("access-control-expose-headers")).toBe("Retry-After");
      const body = await errorBody(response);
      expect(body.errors[0].extensions.code).toBe("rate_limited");
      expect(body.errors[0].message).toBe(
        "Rate limit: 10 queries per minute and 50 per 10 minutes per IP. For more, query the subgraph with your own The Graph API key: https://sepolia.scan.ets.xyz/about",
      );
      expect(calls).toHaveLength(0);
    }
  });

  it("global: 503 budget_limited with Retry-After and the bring-your-own-key path, without an upstream call", async () => {
    const { handler, calls } = setup({ limiter: new StubLimiter("global", 600) });
    const response = await handler(post({ query: QUERY }));
    expect(response.status).toBe(503);
    expect(response.headers.get("retry-after")).toBe("600");
    const body = await errorBody(response);
    expect(body.errors[0].extensions.code).toBe("budget_limited");
    expect(body.errors[0].message).toBe(
      "This endpoint's shared query budget for this period is used. Query the subgraph with your own The Graph API key, or run graph-node with the open-source subgraph: https://sepolia.scan.ets.xyz/about",
    );
    expect(calls).toHaveLength(0);
  });
});

describe("unexpected failures", () => {
  it("answer 503 unavailable with a fixed message", async () => {
    const upstream = mockUpstream();
    const handler = createGraphqlHandler({
      config: gatewayConfig(),
      fetch: upstream.fetch,
      limiter: {
        check: () => {
          throw new Error("secret detail");
        },
      },
      cache: new ResponseCache(),
    });
    const response = await handler(post({ query: QUERY }));
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("secret detail");
  });
});

describe("GET /", () => {
  const config = readConfig({});

  it("is plain text stating what the endpoint is, linking the schema and Tagscan's About page", async () => {
    const response = createHomeHandler(config)(new Request(`${ORIGIN}/`));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(await response.text()).toBe(
      [
        "ETS data endpoint, Base Sepolia",
        "Testnet. Data may be reset at any time and has no financial value.",
        "",
        "GraphQL: https://sepolia.data.ets.xyz/graphql",
        "POST, or GET with ?query=. No API key. Queries only.",
        "Limit: 10 queries per minute per IP. Responses are cached for 5 seconds.",
        "Schema: https://sepolia.data.ets.xyz/schema.graphql",
        "Other ways to read the same data: https://sepolia.scan.ets.xyz/about",
        "",
      ].join("\n"),
    );
  });

  it("follows ETS_NETWORK_NAME, ETS_SCAN_URL, ETS_TESTNET and the request host for mainnet", () => {
    const mainnet = readConfig({
      ETS_NETWORK_NAME: "Base",
      ETS_SCAN_URL: "https://scan.ets.xyz",
      ETS_TESTNET: "false",
    });
    const text = homeText(mainnet, "https://data.ets.xyz");
    expect(text.startsWith("ETS data endpoint, Base\n\n")).toBe(true);
    expect(text).not.toContain("Testnet");
    expect(text).toContain("GraphQL: https://data.ets.xyz/graphql");
    expect(text).toContain("Other ways to read the same data: https://scan.ets.xyz/about");
  });

  it("ignores an ETS_SCAN_URL that is not an http(s) URL", () => {
    expect(readConfig({ ETS_SCAN_URL: "javascript:alert(1)" }).scanUrl).toBe("https://sepolia.scan.ets.xyz");
  });

  it("answers HEAD with no body, and POST with 405 and Allow: GET, HEAD, OPTIONS", async () => {
    const handler = createHomeHandler(config);
    const head = handler(new Request(`${ORIGIN}/`, { method: "HEAD" }));
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");
    const postResponse = handler(new Request(`${ORIGIN}/`, { method: "POST" }));
    expect(postResponse.status).toBe(405);
    expect(postResponse.headers.get("allow")).toBe("GET, HEAD, OPTIONS");
    const preflight = handler(new Request(`${ORIGIN}/`, { method: "OPTIONS" }));
    expect(preflight.headers.get("access-control-allow-methods")).toBe("GET, HEAD, OPTIONS");
  });
});
