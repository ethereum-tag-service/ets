import { channelCapabilitiesUnavailableFromErrorPayload, fetchChannelCapabilities } from "@/lib/channelApi";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ADDR } from "./fixtures/sponsor";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("channelCapabilitiesUnavailableFromErrorPayload", () => {
  it.each([
    ["channel not found", { code: "CHANNEL_NOT_FOUND" }, "channel-api-not-found"],
    [
      "missing policy dependency",
      { code: "UPSTREAM_UNAVAILABLE", reason: { dependency: "channel_api_policy" } },
      "no-policy",
    ],
    ["degraded live-state flag", { degraded: { liveStateUnavailable: true } }, "live-state-unavailable"],
    ["degraded live-state string", { degraded: { liveState: "unavailable" } }, "live-state-unavailable"],
    [
      "live block textual fallback",
      { reason: { detail: "Live block number is unavailable" } },
      "live-state-unavailable",
    ],
  ] as const)("maps %s payloads", (_label, payload, unavailableReason) => {
    expect(channelCapabilitiesUnavailableFromErrorPayload(payload, ADDR.channel)).toMatchObject({
      identity: { channelId: ADDR.channel, channelName: ADDR.channel },
      liveStateUnavailable: true,
      unavailableReason,
    });
  });

  it("returns null for unmappable error payloads", () => {
    expect(channelCapabilitiesUnavailableFromErrorPayload({ code: "RATE_LIMITED" }, ADDR.channel)).toBeNull();
    expect(channelCapabilitiesUnavailableFromErrorPayload("not an object", ADDR.channel)).toBeNull();
  });
});

describe("fetchChannelCapabilities diagnostics", () => {
  it("logs status and raw body when proxy JSON parsing fails", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("<html>not json</html>", { status: 200 }));

    await expect(fetchChannelCapabilities(ADDR.channel)).rejects.toThrow("Invalid Channel capabilities response");
    expect(warnSpy).toHaveBeenCalledWith(
      "[channelApi] response JSON parse failure:",
      expect.objectContaining({
        status: 200,
        body: "<html>not json</html>",
      }),
    );
  });
});
