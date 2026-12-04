import assert from "node:assert/strict";
import test from "node:test";
import { channelCapabilitiesSchema } from "../dist/index.js";

const baseCapabilities = {
  channelId: "0x1111111111111111111111111111111111111111",
  channelName: "AlphaChannel",
  apiEnabled: true,
  policyRevision: "7",
  fundingModes: {
    router: {
      enabled: true,
      routerAddress: "0x2222222222222222222222222222222222222222",
      activeSubmitterCount: 1,
      usdc: "0x3333333333333333333333333333333333333333",
      chainId: 84532,
    },
    sponsored: {
      enabled: true,
      authorizedSignerCount: 1,
      channelEthBalanceWei: "123",
    },
  },
  attribution: {
    accepted: ["self"],
    provenanceTier: "self-only",
  },
  limits: {
    maxRecordsPerRequest: 1,
    maxTagsPerRecord: 5,
    maxTagsPerRequest: 5,
  },
  risk: {
    maxFeePerRequestWei: "9",
    spendCapPerWindowWei: "12",
    windowSec: 60,
    spentInWindowWei: "4",
  },
  finality: {
    confirmationDepth: 6,
  },
  onchain: {
    policyPlugin: "0x4444444444444444444444444444444444444444",
    pluginVersion: "0.0.1",
    readBlockNumber: 100,
  },
};

test("channel capabilities schema accepts optional public testFaucet metadata", () => {
  const capabilities = channelCapabilitiesSchema.parse({
    ...baseCapabilities,
    fundingModes: {
      ...baseCapabilities.fundingModes,
      router: {
        ...baseCapabilities.fundingModes.router,
        testFaucet: {
          type: "circle-testnet",
          url: "https://faucet.circle.com/",
          note: "Base Sepolia testnet USDC. Required for router-mode tagging.",
        },
      },
    },
  });

  assert.equal(capabilities.fundingModes.router.testFaucet?.type, "circle-testnet");
  assert.equal(capabilities.fundingModes.router.testFaucet?.url, "https://faucet.circle.com/");
});

test("channel capabilities schema rejects unsafe testFaucet shapes", () => {
  assert.throws(
    () =>
      channelCapabilitiesSchema.parse({
        ...baseCapabilities,
        fundingModes: {
          ...baseCapabilities.fundingModes,
          router: {
            ...baseCapabilities.fundingModes.router,
            testFaucet: {
              type: "private-faucet",
              url: "not-a-url",
              note: "",
            },
          },
        },
      }),
    /Invalid literal value|Invalid url|String must contain at least 1/,
  );
});
