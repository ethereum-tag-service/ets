// @vitest-environment node
/**
 * CORS on the `.json` views (PLAIN-HTML.md §8.2 and §10, `ets-zpdc.8`; owner
 * decision 2026-12-01): any origin reads every response of a `.json` view,
 * a preflight answers 204, and no other route carries a CORS header.
 */
import { GET as notFoundGET, OPTIONS as notFoundOPTIONS } from "@/app/[...path]/route";
import { GET as atomGET, OPTIONS as atomOPTIONS } from "@/app/activity.atom/route";
import { GET as jsonGET, OPTIONS as jsonOPTIONS, POST as jsonPOST } from "@/app/activity.json/route";
import { GET as graphqlGET } from "@/app/activity/graphql/route";
import { GET as tableGET, OPTIONS as tableOPTIONS } from "@/app/activity/route";
import * as channelsJson from "@/app/channels.json/route";
import { GET as statusGET } from "@/app/internal/status/route";
import { GET as recordGET, OPTIONS as recordOPTIONS, POST as recordPOST } from "@/app/records/[id]/route";
import * as tagsJson from "@/app/tags.json/route";
import { GET as tagGET, OPTIONS as tagOPTIONS } from "@/app/tags/[id]/route";
import * as targetsJson from "@/app/targets.json/route";
import { GET as targetGET, OPTIONS as targetOPTIONS, POST as targetPOST } from "@/app/targets/[id]/route";
import * as usersJson from "@/app/users.json/route";
import { CORS_HEADERS } from "@/lib/plain/http";
import handler from "@/pages/api/internal/subgraph";
import type { NextApiRequest, NextApiResponse } from "next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { META, NOW, activityRecords, stubListSubgraph } from "./helpers/plain-list-subgraph";

const RECORDS = activityRecords(130);
const EXPOSED = "ETag, Link, Retry-After, Allow, ETS-Chain-Id, ETS-Network, ETS-Subgraph-Deployment, ETS-Indexed-Block";
const ORIGIN = { Origin: "https://app.example" };

const req = (path: string, init: RequestInit = {}) => new Request(`http://localhost${path}`, init);
const seg = (id: string) => ({ params: { id } });

/** Names of every `Access-Control-*` header on a response. */
const corsNames = (res: Response) => [...res.headers.keys()].filter((name) => name.startsWith("access-control-"));

function expectCors(res: Response) {
  expect(res.headers.get("access-control-allow-origin")).toBe("*");
  expect(res.headers.get("access-control-expose-headers")).toBe(EXPOSED);
  expect(corsNames(res)).toEqual(["access-control-allow-origin", "access-control-expose-headers"]);
  expect(res.headers.get("vary")).toBeNull();
}

function expectPreflight(res: Response) {
  expect(res.status).toBe(204);
  expect(res.headers.get("access-control-allow-origin")).toBe("*");
  expect(res.headers.get("access-control-allow-methods")).toBe("GET, HEAD");
  expect(res.headers.get("access-control-allow-headers")).toBe("If-None-Match, Cache-Control, Content-Type");
  expect(res.headers.get("access-control-max-age")).toBe("86400");
  expect(res.headers.get("access-control-allow-credentials")).toBeNull();
  expect(res.headers.get("vary")).toBeNull();
}

const preflight = (path: string) =>
  req(path, {
    method: "OPTIONS",
    headers: { ...ORIGIN, "Access-Control-Request-Method": "GET", "Access-Control-Request-Headers": "if-none-match" },
  });

/** A subgraph that answers every request with `response`. */
function stubUpstream(response: () => Response) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => response()),
  );
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW * 1000);
  stubListSubgraph(RECORDS, "taggingRecords", "timestamp");
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("CORS headers", () => {
  it("allow any origin, expose the headers outside the CORS safelist, and never allow credentials", () => {
    expect(CORS_HEADERS).toEqual({
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Expose-Headers": EXPOSED,
    });
  });
});

describe("GET /activity.json", () => {
  it("200 carries the CORS headers, with or without an Origin, and the same edge lifetime as before", async () => {
    for (const headers of [{}, ORIGIN]) {
      const res = await jsonGET(req("/activity.json", { headers }));
      expect(res.status).toBe(200);
      expectCors(res);
      expect(res.headers.get("cache-control")).toBe("public, max-age=0, s-maxage=15, stale-while-revalidate=60");
    }
  });

  it("exposes every header it sends that a script could not otherwise read", async () => {
    const res = await jsonGET(req("/activity.json"));
    const safelisted = ["cache-control", "content-language", "content-length", "content-type", "expires", "pragma"];
    const exposed = EXPOSED.toLowerCase().split(", ");
    const unreadable = [...res.headers.keys()].filter(
      (name) => !name.startsWith("access-control-") && ![...safelisted, "last-modified", ...exposed].includes(name),
    );
    expect(unreadable).toEqual([]);
  });

  // HEAD is not tested here: no route exports it. Next derives HEAD from the GET handler and sends its
  // headers with no body (ADR-003, Rendering), so HEAD carries what these GET tests show; ADR-003 "CORS on
  // the JSON views" records the HEAD observed on the preview deployment.

  it("304 carries them", async () => {
    const ok = await jsonGET(req("/activity.json"));
    const res = await jsonGET(
      req("/activity.json", { headers: { ...ORIGIN, "If-None-Match": ok.headers.get("etag") as string } }),
    );
    expect(res.status).toBe(304);
    expectCors(res);
  });

  it("307 for a short after page carries them, so a cross-origin fetch can follow it", async () => {
    const newest = [...RECORDS].sort((a, b) => Number(b.timestamp) - Number(a.timestamp))[0];
    const res = await jsonGET(req(`/activity.json?after=${Number(newest.timestamp) - 60}:1`));
    expect(res.status).toBe(307);
    expectCors(res);
  });

  it("400 invalid_cursor carries them", async () => {
    const res = await jsonGET(req("/activity.json?before=abc", { headers: ORIGIN }));
    expect(res.status).toBe(400);
    expectCors(res);
    expect((await res.json()).error.code).toBe("invalid_cursor");
  });

  it("429 carries them beside Retry-After", async () => {
    stubUpstream(() => new Response("slow down", { status: 429, headers: { "Retry-After": "12" } }));
    const res = await jsonGET(req("/activity.json", { headers: ORIGIN }));
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("12");
    expectCors(res);
  });

  it("503 carries them beside Retry-After", async () => {
    stubUpstream(() => new Response("", { status: 500 }));
    const res = await jsonGET(req("/activity.json", { headers: ORIGIN }));
    expect(res.status).toBe(503);
    expect(res.headers.get("retry-after")).toBe("30");
    expectCors(res);
  });

  it("405 carries them", () => {
    const res = jsonPOST();
    expect(res.status).toBe(405);
    expect(res.headers.get("allow")).toBe("GET, HEAD");
    expectCors(res);
  });
});

describe.each([
  ["/targets.json", targetsJson, "targets", "created"],
  ["/tags.json", tagsJson, "tags", "timestamp"],
  ["/channels.json", channelsJson, "channels", "firstSeen"],
  ["/users.json", usersJson, "users", "firstSeen"],
])("%s", (path, route, field, sortField) => {
  it("200, 304, 400 and 405 carry the CORS headers; a preflight answers 204", async () => {
    stubListSubgraph([], field, sortField);
    const ok = await route.GET(req(path, { headers: ORIGIN }));
    expect(ok.status).toBe(200);
    expectCors(ok);
    const etag = ok.headers.get("etag") as string;
    const notModified = await route.GET(req(path, { headers: { ...ORIGIN, "If-None-Match": etag } }));
    expect(notModified.status).toBe(304);
    expectCors(notModified);
    const invalid = await route.GET(req(`${path}?before=abc`));
    expect(invalid.status).toBe(400);
    expectCors(invalid);
    const post = route.POST();
    expect(post.status).toBe(405);
    expectCors(post);
    expectPreflight(route.OPTIONS(preflight(path)));
  });
});

describe("OPTIONS on a .json view", () => {
  it("answers a preflight 204, allowing GET and HEAD with If-None-Match, Cache-Control and Content-Type", async () => {
    const res = jsonOPTIONS(preflight("/activity.json"));
    expectPreflight(res);
    expect(await res.text()).toBe("");
  });

  it("keeps 405 for an OPTIONS that is not a preflight", async () => {
    const res = jsonOPTIONS(req("/activity.json", { method: "OPTIONS", headers: ORIGIN }));
    expect(res.status).toBe(405);
    expect(res.headers.get("allow")).toBe("GET, HEAD");
    expectCors(res);
    expect((await res.json()).error.code).toBe("method_not_allowed");
  });
});

describe("/records/<id>.json", () => {
  const record = (found: boolean) => () =>
    Response.json({ data: { taggingRecord: found ? { id: "1" } : null, _meta: META } });

  it("200, 304 and 404 carry the CORS headers", async () => {
    stubUpstream(record(true));
    const ok = await recordGET(req("/records/1.json"), seg("1.json"));
    expect(ok.status).toBe(200);
    expectCors(ok);
    const etag = ok.headers.get("etag") as string;
    const notModified = await recordGET(req("/records/1.json", { headers: { "If-None-Match": etag } }), seg("1.json"));
    expect(notModified.status).toBe(304);
    expectCors(notModified);

    stubUpstream(record(false));
    const absent = await recordGET(req("/records/2.json"), seg("2.json"));
    expect(absent.status).toBe(404);
    expectCors(absent);
    const malformed = await recordGET(req("/records/x.json"), seg("x.json"));
    expect(malformed.status).toBe(404);
    expectCors(malformed);
  });

  it("405 carries them; a preflight answers 204; any other OPTIONS is the 405", () => {
    const post = recordPOST(req("/records/1.json", { method: "POST" }), seg("1.json"));
    expect(post.status).toBe(405);
    expectCors(post);
    expectPreflight(recordOPTIONS(preflight("/records/1.json"), seg("1.json")));
    const options = recordOPTIONS(req("/records/1.json", { method: "OPTIONS", headers: ORIGIN }), seg("1.json"));
    expect(options.status).toBe(405);
    expect(options.headers.get("allow")).toBe("GET, HEAD");
    expectCors(options);
  });

  it("the HTML page at /records/<id> carries none, and its preflight is 405", async () => {
    stubUpstream(record(false));
    const page = await recordGET(req("/records/2", { headers: ORIGIN }), seg("2"));
    expect(page.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(corsNames(page)).toEqual([]);
    const options = recordOPTIONS(preflight("/records/2"), seg("2"));
    expect(options.status).toBe(405);
    expect(corsNames(options)).toEqual([]);
  });
});

describe("/targets/<id>.json", () => {
  /** A subgraph that knows target 7, with no observations. */
  const stubTarget = () =>
    stubUpstream(() => Response.json({ data: { target: { id: "7" }, targetDataObservations: [], _meta: META } }));

  it("200, 304 and the 307 for a short after page carry the CORS headers", async () => {
    stubTarget();
    const ok = await targetGET(req("/targets/7.json", { headers: ORIGIN }), seg("7.json"));
    expect(ok.status).toBe(200);
    expect(ok.headers.get("cache-control")).toBe("public, max-age=0, s-maxage=300, stale-while-revalidate=3600");
    expectCors(ok);
    const etag = ok.headers.get("etag") as string;
    const notModified = await targetGET(req("/targets/7.json", { headers: { "If-None-Match": etag } }), seg("7.json"));
    expect(notModified.status).toBe(304);
    expectCors(notModified);
    const after = `?after=1:0x${"0".repeat(72)}`;
    const redirect = await targetGET(req(`/targets/7.json${after}`), seg("7.json"));
    expect(redirect.status).toBe(307);
    expect(redirect.headers.get("location")).toBe("/targets/7.json");
    expectCors(redirect);
  });

  it("404 for an absent target carries them", async () => {
    stubUpstream(() => Response.json({ data: { target: null, targetDataObservations: [], _meta: META } }));
    const absent = await targetGET(req("/targets/8.json"), seg("8.json"));
    expect(absent.status).toBe(404);
    expectCors(absent);
  });

  it("an OPTIONS that is not a preflight is the 405, with them", () => {
    const options = targetOPTIONS(req("/targets/7.json", { method: "OPTIONS", headers: ORIGIN }), seg("7.json"));
    expect(options.status).toBe(405);
    expect(options.headers.get("allow")).toBe("GET, HEAD");
    expectCors(options);
  });

  it("404 for a malformed id and 405 carry the CORS headers; a preflight answers 204", async () => {
    const malformed = await targetGET(req("/targets/x.json"), seg("x.json"));
    expect(malformed.status).toBe(404);
    expect(malformed.headers.get("content-type")).toBe("application/json");
    expectCors(malformed);
    const post = targetPOST(req("/targets/7.json", { method: "POST" }), seg("7.json"));
    expect(post.status).toBe(405);
    expectCors(post);
    expectPreflight(targetOPTIONS(preflight("/targets/7.json"), seg("7.json")));
  });

  it("the HTML page at /targets/<id> carries none, and its preflight is 405", async () => {
    const malformed = await targetGET(req("/targets/x", { headers: ORIGIN }), seg("x"));
    expect(malformed.status).toBe(404);
    expect(corsNames(malformed)).toEqual([]);
    const options = targetOPTIONS(preflight("/targets/7"), seg("7"));
    expect(options.status).toBe(405);
    expect(corsNames(options)).toEqual([]);
  });
});

describe("routes outside the .json views", () => {
  it("HTML pages, GraphQL pages and Atom feeds carry no CORS header", async () => {
    const responses = [
      await tableGET(req("/activity", { headers: ORIGIN })),
      await graphqlGET(req("/activity/graphql", { headers: ORIGIN })),
      await atomGET(req("/activity.atom", { headers: ORIGIN })),
      await atomGET(req("/activity.atom?before=abc", { headers: ORIGIN })),
      await statusGET(),
    ];
    expect(responses.map((res) => res.status)).toEqual([200, 200, 200, 400, 200]);
    for (const res of responses) expect(corsNames(res)).toEqual([]);
  });

  it("a .json URL that is not a view answers the HTML 404 with no CORS header, and its preflight is 405", async () => {
    const responses = [
      await tagGET(req("/tags/1.json", { headers: ORIGIN }), seg("1.json")),
      notFoundGET(),
      tagOPTIONS(),
      notFoundOPTIONS(),
    ];
    expect(responses.map((res) => res.status)).toEqual([404, 404, 405, 405]);
    for (const res of responses) {
      expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
      expect(corsNames(res)).toEqual([]);
    }
  });

  it("a preflight of an HTML page or an Atom feed is the §10 405", () => {
    for (const res of [tableOPTIONS(), atomOPTIONS()]) {
      expect(res.status).toBe(405);
      expect(corsNames(res)).toEqual([]);
    }
  });

  it("/api/internal/subgraph carries no CORS header", async () => {
    const headers: string[] = [];
    let status = 0;
    const res = {
      setHeader(name: string) {
        headers.push(name.toLowerCase());
        return res;
      },
      status(code: number) {
        status = code;
        return res;
      },
      json: () => res,
    };
    await handler(
      { method: "GET", query: {}, headers: { origin: ORIGIN.Origin } } as unknown as NextApiRequest,
      res as unknown as NextApiResponse,
    );
    expect(status).toBe(200);
    expect(headers.filter((name) => name.startsWith("access-control-"))).toEqual([]);
  });
});
