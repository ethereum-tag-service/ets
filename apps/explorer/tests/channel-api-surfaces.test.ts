import { fetchChannelCapabilities } from "@/lib/channelApi";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ADDR, builders } from "./fixtures/sponsor";
import { assertWithContext } from "./helpers/failure-logger";

async function loadSubgraphWithChannelApiFlag(enabled: boolean) {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_CHANNEL_API_UI_ENABLED", enabled ? "true" : "false");
  return import("@/lib/subgraph");
}

describe("channel api explorer surfaces", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("fetchChannelCapabilities calls the explorer proxy route and source-labels the response", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          channelId: ADDR.channel,
          channelName: "test-channel",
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
              channelEthBalanceWei: "9000000000000000",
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
            spentInWindowWei: "1000000000000000",
          },
          finality: {
            confirmationDepth: 12,
          },
          onchain: {
            policyPlugin: ADDR.channel,
            pluginVersion: "1.0.0",
            readBlockNumber: 123,
          },
        }),
      ),
    );

    const result = await fetchChannelCapabilities(ADDR.channel);

    expect(globalThis.fetch).toHaveBeenCalledWith(
      `/api/internal/channel-capabilities?channelRef=${encodeURIComponent(ADDR.channel)}`,
    );
    expect(result?.policySnapshot?.fundingModes.router.activeSubmitterCount).toBe(2);
    expect(result?.policySnapshot?.attribution.provenanceTier).toBe("consent-required");
    expect(result?.liveState?.channelEthBalanceWei).toBe("9000000000000000");
    expect(result?.liveStateUnavailable).toBe(false);
  });

  it("fetchChannelCapabilities accepts the proxy-normalized nested capabilities shape", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          identity: {
            channelId: ADDR.channel,
            channelName: "test-channel",
          },
          policySnapshot: {
            apiEnabled: true,
            policyRevision: "8",
            fundingModes: {
              router: {
                enabled: true,
                routerAddress: ADDR.sponsor,
                activeSubmitterCount: 4,
                usdc: ADDR.tag,
                chainId: 8453,
              },
              sponsored: {
                enabled: true,
                authorizedSignerCount: 5,
              },
            },
            attribution: {
              accepted: ["asserted", "self"],
              provenanceTier: "any",
            },
            limits: {
              maxRecordsPerRequest: 6,
              maxTagsPerRecord: 11,
              maxTagsPerRequest: 22,
            },
            risk: {
              maxFeePerRequestWei: "2000000000000000",
              spendCapPerWindowWei: "12000000000000000",
              windowSec: 7200,
            },
            finality: {
              confirmationDepth: 12,
            },
            onchain: {
              policyPlugin: ADDR.channel,
              pluginVersion: "1.0.1",
            },
          },
          liveState: {
            channelEthBalanceWei: "12000000000000000",
            spentInWindowWei: "2000000000000000",
            readBlockNumber: 456,
          },
          liveStateUnavailable: false,
        }),
      ),
    );

    const result = await fetchChannelCapabilities(ADDR.channel);

    expect(result?.identity.channelId).toBe(ADDR.channel);
    expect(result?.policySnapshot?.policyRevision).toBe("8");
    expect(result?.policySnapshot?.fundingModes.router.activeSubmitterCount).toBe(4);
    expect(result?.liveState?.readBlockNumber).toBe(456);
    expect(result?.liveStateUnavailable).toBe(false);
  });

  it("fetchChannel omits policy snapshot fields when the Channel API UI flag is off", async () => {
    const { fetchChannel } = await loadSubgraphWithChannelApiFlag(false);

    vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, opts) => {
      const body = JSON.parse((opts as RequestInit).body as string);
      assertWithContext({ route: `/channels/${ADDR.channel}`, flagState: false }, body.query, (query) => {
        expect(query).toContain("acceptedAttributionModes");
        expect(query).toContain("provenanceTier");
        expect(query).not.toContain("channelApiPolicy");
      });

      return new Response(
        JSON.stringify({
          data: {
            channel: builders.channel(),
          },
        }),
      );
    });

    const result = await fetchChannel(ADDR.channel);

    expect(result?.provenanceTier).toBe("SELF_ONLY");
    expect(result?.channelApiPolicy).toBeNull();
  });

  it("fetchChannel requests policy snapshot fields when the Channel API UI flag is on", async () => {
    const { fetchChannel } = await loadSubgraphWithChannelApiFlag(true);

    vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, opts) => {
      const body = JSON.parse((opts as RequestInit).body as string);
      assertWithContext({ route: `/channels/${ADDR.channel}`, flagState: true }, body.query, (query) => {
        expect(query).toContain("acceptedAttributionModes");
        expect(query).toContain("provenanceTier");
        expect(query).toContain("channelApiPolicy");
        expect(query).toContain("lifetimeRequests");
      });

      return new Response(
        JSON.stringify({
          data: {
            channel: builders.channel(),
            channelApiPolicy: {
              apiEnabled: true,
              fundingModes: ["DIRECT", "ROUTER"],
              attributionModes: ["SELF"],
              signerCount: "2",
              routerSubmitterCount: "1",
              lifetimeRequests: "5",
              currentPolicyRevision: "7",
            },
          },
        }),
      );
    });

    const result = await fetchChannel(ADDR.channel);

    expect(result?.provenanceTier).toBe("SELF_ONLY");
    expect(result?.channelApiPolicy?.lifetimeRequests).toBe("5");
  });

  it("fetchRecentTaggingRecords requests attribution and latest sponsor fields", async () => {
    const { fetchRecentTaggingRecords } = await loadSubgraphWithChannelApiFlag(false);

    vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, opts) => {
      const body = JSON.parse((opts as RequestInit).body as string);
      assertWithContext({ route: "/activity", flagState: false }, body.query, (query) => {
        expect(query).toContain("attributionMode");
        expect(query).toContain("gasPaidBy");
        expect(query).toContain("feeSponsorUser");
        expect(query).toContain("operations(");
        expect(query).toContain("settlementPayer");
      });

      return new Response(
        JSON.stringify({
          data: {
            taggingRecords: [builders.taggingRecord()],
          },
        }),
      );
    });

    const result = await fetchRecentTaggingRecords(1);

    expect(result).toHaveLength(1);
    expect(result[0].attributionMode).toBe("SELF");
    expect(result[0].operations[0]?.settlementPayer).toBeNull();
  });
});
