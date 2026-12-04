import { type ChannelCapabilitiesAvailableData, getChannelBalanceHealth } from "@/lib/channelApi";
import { describe, expect, it } from "vitest";
import { ADDR } from "./fixtures/sponsor";

function capabilities(balanceWei: string, referenceFeeWei = "1"): ChannelCapabilitiesAvailableData {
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
        maxFeePerRequestWei: referenceFeeWei,
        spendCapPerWindowWei: "100",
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
      channelEthBalanceWei: balanceWei,
      spentInWindowWei: "0",
      readBlockNumber: 123,
    },
    liveStateUnavailable: false,
  };
}

describe("getChannelBalanceHealth", () => {
  it("reports healthy above the warn threshold", () => {
    const health = getChannelBalanceHealth(capabilities("11"));

    expect(health).toMatchObject({
      severity: "healthy",
      warnThresholdWei: 10n,
      alertThresholdWei: 3n,
      balanceWei: 11n,
    });
  });

  it("reports warning at the warn threshold and above the alert threshold", () => {
    expect(getChannelBalanceHealth(capabilities("10"))).toMatchObject({
      severity: "warning",
      warnThresholdWei: 10n,
      alertThresholdWei: 3n,
      balanceWei: 10n,
    });
    expect(getChannelBalanceHealth(capabilities("4"))?.severity).toBe("warning");
  });

  it("reports alert at or below the alert threshold", () => {
    expect(getChannelBalanceHealth(capabilities("3"))).toMatchObject({
      severity: "alert",
      warnThresholdWei: 10n,
      alertThresholdWei: 3n,
      balanceWei: 3n,
    });
    expect(getChannelBalanceHealth(capabilities("2"))?.severity).toBe("alert");
  });

  it("reports unavailable when the reference fee is not positive", () => {
    expect(getChannelBalanceHealth(capabilities("100", "0"))).toMatchObject({
      severity: "unavailable",
      warnThresholdWei: 0n,
      alertThresholdWei: 0n,
      balanceWei: 100n,
    });
  });
});
