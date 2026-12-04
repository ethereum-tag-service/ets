import { describe, expect, it, vi } from "vitest";
import { readConfig } from "../lib/config.js";
import { GATEWAY_URL, KEY, errorCode, gatewayConfig, post, setup } from "./helpers.js";

const QUERY = { query: "{ tags(first: 1) { id } }" };

/** Every upstream outcome that must not reach the caller, with the status and code it becomes. */
const REFUSALS: Record<string, { upstream: () => Response; status: number; code: string }> = {
  "200 'Auth error' in another case": {
    upstream: () => Response.json({ errors: [{ message: "Auth error: payment required" }] }),
    status: 503,
    code: "upstream_refused",
  },
  "200 auth error beside data: {}": {
    upstream: () => Response.json({ data: {}, errors: [{ message: "auth error: x" }] }),
    status: 503,
    code: "upstream_refused",
  },
  // The gateway's spent-cap and shut-off wording (src/auth.rs, wrapped by src/middleware/require_auth.rs).
  "200 spent cap, 'auth error: spend limit exceeded for this API key'": {
    upstream: () => Response.json({ errors: [{ message: "auth error: spend limit exceeded for this API key" }] }),
    status: 503,
    code: "upstream_refused",
  },
  "200 shut off, 'auth error: payment required for subsequent requests for this API key'": {
    upstream: () =>
      Response.json({
        data: null,
        errors: [{ message: "auth error: payment required for subsequent requests for this API key" }],
      }),
    status: 503,
    code: "upstream_refused",
  },
  "200 spent cap without the prefix": {
    upstream: () => Response.json({ errors: [{ message: "spend limit exceeded for this API key" }] }),
    status: 503,
    code: "upstream_refused",
  },
  "200 shut off without the prefix": {
    upstream: () =>
      Response.json({ data: null, errors: [{ message: "payment required for subsequent requests for this API key" }] }),
    status: 503,
    code: "upstream_refused",
  },
  "200 'no indexers found'": {
    upstream: () => Response.json({ errors: [{ message: "no indexers found" }] }),
    status: 503,
    code: "upstream_unavailable",
  },
  "401 bad key": {
    upstream: () => new Response(`bad key ${KEY}`, { status: 401 }),
    status: 503,
    code: "upstream_refused",
  },
  "402 spending cap": {
    upstream: () => new Response(`cap reached for ${KEY}`, { status: 402 }),
    status: 503,
    code: "upstream_refused",
  },
  "403 forbidden": {
    upstream: () => new Response("forbidden", { status: 403 }),
    status: 503,
    code: "upstream_refused",
  },
  "200 auth error, as the gateway reports a bad key": {
    upstream: () => Response.json({ errors: [{ message: "auth error: API key not found" }] }),
    status: 503,
    code: "upstream_refused",
  },
  "200 auth error with data: null": {
    upstream: () => Response.json({ data: null, errors: [{ message: "auth error: payment required" }] }),
    status: 503,
    code: "upstream_refused",
  },
  "200 bad indexers": {
    upstream: () => Response.json({ errors: [{ message: "bad indexers: {0x12: timeout}" }] }),
    status: 503,
    code: "upstream_unavailable",
  },
  "200 subgraph not found": {
    upstream: () => Response.json({ errors: [{ message: "subgraph not found: Qm" }] }),
    status: 503,
    code: "upstream_unavailable",
  },
  "500": {
    upstream: () => new Response("<html>stack trace</html>", { status: 500 }),
    status: 503,
    code: "upstream_unavailable",
  },
  "502": { upstream: () => new Response("bad gateway", { status: 502 }), status: 503, code: "upstream_unavailable" },
  "429 on ETS's key": {
    upstream: () => new Response("slow down", { status: 429, headers: { "Retry-After": "12" } }),
    status: 503,
    code: "upstream_unavailable",
  },
  "non-JSON 200": {
    upstream: () => new Response("<html>ok</html>", { status: 200 }),
    status: 503,
    code: "upstream_unavailable",
  },
  "JSON array 200": { upstream: () => Response.json([1, 2]), status: 503, code: "upstream_unavailable" },
  "a body that contains the key": {
    upstream: () => Response.json({ data: { echo: KEY } }),
    status: 503,
    code: "upstream_unavailable",
  },
  "a response over 4 MB": {
    upstream: () => Response.json({ data: { big: "x".repeat(4 * 1024 * 1024) } }),
    status: 502,
    code: "response_too_large",
  },
};

describe("upstream outcomes", () => {
  for (const [name, { upstream, status, code }] of Object.entries(REFUSALS)) {
    it(`${name} → ${status} ${code}, with nothing upstream or secret echoed`, async () => {
      const { handler } = setup({ respond: upstream });
      const response = await handler(post(QUERY));
      const text = await response.clone().text();
      expect(response.status).toBe(status);
      expect(await errorCode(response)).toBe(code);
      expect(text).not.toContain(KEY);
      for (const upstreamText of [
        "bad key",
        "cap reached",
        "stack trace",
        "bad indexers",
        "slow down",
        "API key not found",
      ]) {
        expect(text).not.toContain(upstreamText);
      }
      expect(response.headers.get("cache-control")).toBe("no-store");
    });
  }

  it("names the bring-your-own-key path and Tagscan's About page in the 503 refused body", async () => {
    const { handler } = setup({ respond: () => new Response("", { status: 402 }) });
    const response = await handler(post(QUERY));
    const body = (await response.json()) as { errors: Array<{ message: string }> };
    expect(response.headers.get("retry-after")).toBe("3600");
    expect(body.errors[0].message).toContain("your own The Graph API key");
    expect(body.errors[0].message).toContain("graph-node");
    expect(body.errors[0].message).toContain("https://sepolia.scan.ets.xyz/about");
  });

  it("follows ETS_SCAN_URL for the About link", async () => {
    const config = gatewayConfig({ ETS_SCAN_URL: "https://scan.ets.xyz/" });
    const { handler } = setup({ config, respond: () => new Response("", { status: 401 }) });
    const body = (await (await handler(post(QUERY))).json()) as { errors: Array<{ message: string }> };
    expect(body.errors[0].message).toContain("https://scan.ets.xyz/about");
  });

  it("passes the upstream Retry-After through on an upstream 429, bounded", async () => {
    const { handler } = setup({ respond: () => new Response("", { status: 429, headers: { "Retry-After": "12" } }) });
    expect((await handler(post(QUERY))).headers.get("retry-after")).toBe("12");
  });

  it("answers 503 unavailable when the upstream request throws (network, timeout, redirect)", async () => {
    const { handler } = setup({
      respond: () => {
        throw new TypeError("fetch failed");
      },
    });
    const response = await handler(post(QUERY));
    expect(response.status).toBe(503);
    expect(response.headers.get("retry-after")).toBe("30");
    expect(await errorCode(response)).toBe("upstream_unavailable");
  });

  it("answers 503 unavailable when SUBGRAPH_URL is unset, without a request", async () => {
    const { handler, calls } = setup({ config: readConfig({}) });
    const response = await handler(post(QUERY));
    expect(response.status).toBe(503);
    expect(calls).toHaveLength(0);
  });

  it("passes a 200 result with graph-node query errors (which carry locations) through verbatim, uncached", async () => {
    const upstreamBody = JSON.stringify({
      errors: [{ message: "Type `Query` has no field `nope`", locations: [{ line: 2, column: 3 }] }],
    });
    const { handler, calls } = setup({ respond: () => new Response(upstreamBody, { status: 200 }) });
    const first = await handler(post({ query: "{ nope }" }));
    expect(first.status).toBe(200);
    expect(await first.text()).toBe(upstreamBody);
    expect(first.headers.get("cache-control")).toBe("no-store");
    await handler(post({ query: "{ nope }" }));
    expect(calls).toHaveLength(2);
  });

  it("passes a partial result (data beside errors with a path) through", async () => {
    const upstreamBody = JSON.stringify({ data: { tags: null }, errors: [{ message: "store error", path: ["tags"] }] });
    const { handler } = setup({ respond: () => new Response(upstreamBody) });
    const response = await handler(post(QUERY));
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(upstreamBody);
  });

  // graph-node errors with no data and no locations or path: the caller's own query outcome, passed through.
  for (const message of [
    "Query timed out",
    "Query result is too large",
    "Failed to decode `block.number` value: `subgraph QmX has only indexed up to block number 100 and data for block number 200 is therefore not yet available`",
    "Store error: database unavailable",
  ]) {
    it(`passes graph-node's unlocated "${message.slice(0, 30)}…" through as 200, logging no body text`, async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const upstreamBody = JSON.stringify({ data: null, errors: [{ message }] });
      const { handler } = setup({ respond: () => new Response(upstreamBody) });
      const response = await handler(post(QUERY));
      expect(response.status).toBe(200);
      expect(await response.text()).toBe(upstreamBody);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0][0])).not.toContain(message.slice(0, 12));
      warn.mockRestore();
    });
  }
});

describe("SUBGRAPH_URL", () => {
  it("is refused when its path carries an API key; nothing is sent", async () => {
    const config = readConfig({ SUBGRAPH_URL: `https://gateway.thegraph.com/api/${KEY}/subgraphs/id/abc` });
    expect(config.upstreamUrl).toBeNull();
    expect(config.apiKey).toBeNull();
    const { handler, calls } = setup({ config });
    const response = await handler(post(QUERY));
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain(KEY);
    expect(calls).toHaveLength(0);
  });

  it("accepts the pinned deployment and subgraph-id forms", () => {
    expect(readConfig({ SUBGRAPH_URL: GATEWAY_URL }).upstreamUrl).toBe(GATEWAY_URL);
    const bySubgraph = "https://gateway.thegraph.com/api/subgraphs/id/5zvR82QoaXYFyDEKLZ9t6v9adgnptxYpKpSbxtgVENFV";
    expect(readConfig({ SUBGRAPH_URL: bySubgraph }).upstreamUrl).toBe(bySubgraph);
  });
});

describe("the API key", () => {
  it("goes only to gateway.thegraph.com over https, as a bearer header, with redirects refused", async () => {
    const { handler, calls } = setup();
    await handler(post({ query: "{ tags { id } }", variables: { a: 1 }, operationName: null }));
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(GATEWAY_URL);
    expect(calls[0].url).not.toContain(KEY);
    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers.Authorization).toBe(`Bearer ${KEY}`);
    expect(calls[0].init.redirect).toBe("error");
    expect(calls[0].body).toEqual({ query: "{\n  tags {\n    id\n  }\n}", variables: { a: 1 } });
  });

  for (const url of [
    "http://gateway.thegraph.com/api/deployments/id/Qm",
    "https://gateway.thegraph.com.evil.example/api",
    "https://gateway.thegraph.com:8443/api",
    "http://localhost:8000/subgraphs/name/ets-local",
    "https://api.studio.thegraph.com/query/1/ets/v1",
  ]) {
    it(`is not sent to ${url}`, async () => {
      const { handler, calls } = setup({ config: readConfig({ SUBGRAPH_URL: url, GRAPH_API_KEY: KEY }) });
      await handler(post(QUERY));
      const headers = calls[0].init.headers as Record<string, string>;
      expect(headers.Authorization).toBeUndefined();
      expect(JSON.stringify(calls[0])).not.toContain(KEY);
    });
  }
});
