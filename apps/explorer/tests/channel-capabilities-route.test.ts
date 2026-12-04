import type { ChannelCapabilitiesAvailableData, ChannelCapabilitiesData } from "@/lib/channelApi";
import handler from "@/pages/api/internal/channel-capabilities";
import type { NextApiRequest, NextApiResponse } from "next";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ADDR } from "./fixtures/sponsor";

type RouteBody = ChannelCapabilitiesData | { error: string };

function createRequest(method: string, query: NextApiRequest["query"] = {}): NextApiRequest {
  return { method, query } as NextApiRequest;
}

function createResponse<T>() {
  const res = { statusCode: 200, body: undefined as T | undefined } as NextApiResponse<T> & {
    body: T | undefined;
  };
  res.status = vi.fn((statusCode: number) => {
    res.statusCode = statusCode;
    return res;
  }) as NextApiResponse<T>["status"];
  res.json = vi.fn((body: T) => {
    res.body = body;
    return res;
  }) as NextApiResponse<T>["json"];
  return res;
}

function useChannelApiBaseUrl() {
  vi.stubEnv("CHANNEL_API_BASE_URL", "https://channel-api.example/");
  vi.stubEnv("NEXT_PUBLIC_CHANNEL_API_BASE_URL", "");
}

function capabilitiesPayload(): ChannelCapabilitiesAvailableData {
  return {
    identity: { channelId: ADDR.channel, channelName: "test-channel" },
    policySnapshot: {
      apiEnabled: true,
      policyRevision: "7",
      fundingModes: {
        router: {
          enabled: true,
          routerAddress: ADDR.sponsor,
          activeSubmitterCount: 2,
          usdc: ADDR.tag,
          chainId: 8453,
        },
        sponsored: {
          enabled: true,
          authorizedSignerCount: 3,
        },
      },
      attribution: {
        accepted: ["self", "delegated"],
        provenanceTier: "consent-required",
      },
      limits: {
        maxRecordsPerRequest: 5,
        maxTagsPerRecord: 10,
        maxTagsPerRequest: 20,
      },
      risk: {
        maxFeePerRequestWei: "1000000000000000",
        spendCapPerWindowWei: "9000000000000000",
        windowSec: 3600,
      },
      finality: {
        confirmationDepth: 12,
      },
      onchain: {
        policyPlugin: ADDR.channel,
        pluginVersion: "1.0.0",
      },
    },
    liveState: {
      channelEthBalanceWei: "9000000000000000",
      spentInWindowWei: "1000000000000000",
      readBlockNumber: 123,
    },
    liveStateUnavailable: false,
  };
}

async function runHandler(query: NextApiRequest["query"] = { channelRef: ADDR.channel }, method = "GET") {
  const res = createResponse<RouteBody>();
  await handler(createRequest(method, query), res);
  return res;
}

describe("channel capabilities proxy route", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("rejects non-GET requests", async () => {
    const res = await runHandler({ channelRef: ADDR.channel }, "POST");

    expect(res.statusCode).toBe(405);
    expect(res.body).toEqual({ error: "Method not allowed" });
  });

  it("requires a channelRef query value", async () => {
    const res = await runHandler({});

    expect(res.statusCode).toBe(400);
    expect(res.body).toEqual({ error: "Missing channelRef" });
  });

  it("returns 503 when the Channel API base URL is not configured", async () => {
    vi.stubEnv("CHANNEL_API_BASE_URL", "");
    vi.stubEnv("NEXT_PUBLIC_CHANNEL_API_BASE_URL", "");

    const res = await runHandler();

    expect(res.statusCode).toBe(503);
    expect(res.body).toEqual({ error: "CHANNEL_API_BASE_URL is not configured" });
  });

  it("returns normalized capabilities from a valid upstream response", async () => {
    useChannelApiBaseUrl();
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(JSON.stringify(capabilitiesPayload()), { status: 200 }));

    const res = await runHandler();

    expect(fetchMock).toHaveBeenCalledWith(
      `https://channel-api.example/channels/${encodeURIComponent(ADDR.channel)}/capabilities`,
      { headers: { Accept: "application/json" } },
    );
    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({
      liveStateUnavailable: false,
      policySnapshot: { risk: { maxFeePerRequestWei: "1000000000000000" } },
    });
  });

  it("returns 502 and logs failed fields for an invalid upstream payload", async () => {
    useChannelApiBaseUrl();
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const payload = capabilitiesPayload() as unknown as {
      policySnapshot: { risk: Record<string, unknown> };
    };
    delete payload.policySnapshot.risk.maxFeePerRequestWei;
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify(payload), { status: 200 }));

    const res = await runHandler();

    expect(res.statusCode).toBe(502);
    expect(res.body).toEqual({ error: "Invalid Channel API response" });
    expect(warnSpy).toHaveBeenCalledWith("[channelApi] readPolicySnapshot failed:", {
      failedFields: ["risk.maxFeePerRequestWei"],
    });
    expect(errorSpy).toHaveBeenCalledWith("[channel-capabilities] invalid upstream payload:", {
      channelRef: ADDR.channel,
      failedFields: ["risk.maxFeePerRequestWei"],
    });
  });

  it("logs status and raw body when upstream JSON parsing fails", async () => {
    useChannelApiBaseUrl();
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("<html>not json</html>", { status: 200 }));

    const res = await runHandler();

    expect(res.statusCode).toBe(502);
    expect(res.body).toEqual({ error: "Invalid Channel API response" });
    expect(errorSpy).toHaveBeenCalledWith(
      "[channel-capabilities] upstream JSON parse failure:",
      expect.objectContaining({
        channelRef: ADDR.channel,
        status: 200,
        body: "<html>not json</html>",
      }),
    );
  });

  it("maps channel-not-found upstream errors to a 404 unavailable response", async () => {
    useChannelApiBaseUrl();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ code: "CHANNEL_NOT_FOUND" }), { status: 404 }),
    );

    const res = await runHandler();

    expect(res.statusCode).toBe(404);
    expect(res.body).toMatchObject({
      liveStateUnavailable: true,
      unavailableReason: "channel-api-not-found",
    });
  });

  it("maps missing policy upstream errors to a 200 unavailable response", async () => {
    useChannelApiBaseUrl();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          code: "UPSTREAM_UNAVAILABLE",
          reason: { dependency: "channel_api_policy" },
        }),
        { status: 503 },
      ),
    );

    const res = await runHandler();

    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({
      liveStateUnavailable: true,
      unavailableReason: "no-policy",
    });
  });

  it("forwards unmappable upstream 4xx statuses", async () => {
    useChannelApiBaseUrl();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ code: "UNEXPECTED" }), { status: 418 }),
    );

    const res = await runHandler();

    expect(res.statusCode).toBe(418);
    expect(res.body).toEqual({ error: "Channel capabilities are unavailable" });
  });

  it("normalizes unmappable upstream 5xx statuses to 502", async () => {
    useChannelApiBaseUrl();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ code: "UNEXPECTED" }), { status: 503 }),
    );

    const res = await runHandler();

    expect(res.statusCode).toBe(502);
    expect(res.body).toEqual({ error: "Channel capabilities are unavailable" });
  });

  it("returns 502 when the upstream fetch throws", async () => {
    useChannelApiBaseUrl();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network down"));

    const res = await runHandler();

    expect(res.statusCode).toBe(502);
    expect(res.body).toEqual({ error: "Failed to fetch channel capabilities" });
  });
});
