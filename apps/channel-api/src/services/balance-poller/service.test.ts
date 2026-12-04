import assert from "node:assert/strict";
import test from "node:test";
import { loadChannelApiConfig } from "../../config/index.js";
import { channelApiMetricsRegistry, resetChannelApiMetrics } from "../../observability/metrics.js";
import { DefaultChannelApiBalancePollerService } from "./service.js";

type FakeChannel = {
  balanceWei: bigint;
  enabled: boolean;
  spendCapPerWindowWei: bigint;
  spentInCurrentWindowWei: bigint;
};

class FakeBalancePollerPublicClient {
  constructor(
    private readonly channels: Record<`0x${string}`, FakeChannel>,
    private readonly submitterBalances: Record<`0x${string}`, bigint>,
  ) {}

  async getBlockNumber(): Promise<bigint> {
    return 25n;
  }

  async getLogs(): Promise<Array<{ args: { channel: `0x${string}` } }>> {
    return Object.keys(this.channels).map((channel) => ({
      args: { channel: channel as `0x${string}` },
    }));
  }

  async readContract(parameters: { address: `0x${string}`; functionName: string; args?: readonly unknown[] }) {
    if (parameters.functionName === "channelApiPolicy") {
      return "0x9999999999999999999999999999999999999999";
    }

    const channelId = parameters.args?.[0] as `0x${string}`;
    const channel = this.channels[channelId];
    if (!channel) {
      throw new Error(`unknown channel ${channelId}`);
    }

    if (parameters.functionName === "apiEnabled") {
      return channel.enabled;
    }
    if (parameters.functionName === "spendCapPerWindowWei") {
      return [channel.spendCapPerWindowWei, 60n] as const;
    }
    if (parameters.functionName === "spentInCurrentWindow") {
      return channel.spentInCurrentWindowWei;
    }

    throw new Error(`unexpected function ${parameters.functionName}`);
  }

  async getBalance(parameters: { address: `0x${string}` }): Promise<bigint> {
    if (parameters.address in this.submitterBalances) {
      return this.submitterBalances[parameters.address]!;
    }

    const channel = this.channels[parameters.address];
    if (!channel) {
      throw new Error(`unknown balance address ${parameters.address}`);
    }
    return channel.balanceWei;
  }
}

function createTestConfig(overrides: NodeJS.ProcessEnv = {}) {
  return loadChannelApiConfig({
    CHAIN_ID: "84532",
    CHANNEL_API_ENABLED: "true",
    CHANNEL_API_ENV: "staging",
    CHANNEL_API_HOST: "127.0.0.1",
    CHANNEL_API_PORT: "3001",
    CHANNEL_API_RPC_URL: "http://127.0.0.1:8545",
    CHANNEL_API_SUBMITTER_SIGNER_KIND: "kms",
    CHANNEL_API_SUBMITTER_SIGNER_REF:
      "projects/demo/locations/global/keyRings/ring/cryptoKeys/submitter/cryptoKeyVersions/1",
    CHANNEL_API_SUBMITTER_SIGNER_REGION: "global",
    CHANNEL_API_TREASURY_SIGNER_KIND: "kms",
    CHANNEL_API_TREASURY_SIGNER_REF:
      "projects/demo/locations/global/keyRings/ring/cryptoKeys/treasury/cryptoKeyVersions/1",
    CHANNEL_API_TREASURY_SIGNER_REGION: "global",
    NODE_ENV: "test",
    ...overrides,
  });
}

test("polls submitter balance and derives bounded channel tier gauges", async () => {
  resetChannelApiMetrics();

  const channels = Object.fromEntries(
    Array.from({ length: 12 }, (_, index) => {
      const suffix = (index + 1).toString(16).padStart(40, "0");
      const address = `0x${suffix}` as const;
      return [
        address,
        {
          balanceWei: 1000n - BigInt(index) * 50n,
          enabled: true,
          spendCapPerWindowWei: 1_200n - BigInt(index) * 10n,
          spentInCurrentWindowWei: index === 10 ? 5n : 0n,
        } satisfies FakeChannel,
      ];
    }),
  ) as Record<`0x${string}`, FakeChannel>;

  channels["0x0000000000000000000000000000000000000001"]!.balanceWei = 125n;
  channels["0x000000000000000000000000000000000000000b"]!.balanceWei = 25n;
  channels["0x000000000000000000000000000000000000000c"]!.balanceWei = 40n;

  const service = new DefaultChannelApiBalancePollerService({
    accessControlsAddress: "0x1111111111111111111111111111111111111111",
    config: createTestConfig(),
    publicClient: new FakeBalancePollerPublicClient(channels, {
      "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa": 321n,
    }) as any,
    submitterSigner: {
      async getAddress() {
        return "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
      },
    },
  });

  const result = await service.runOnce();
  assert.equal(result.submittersObserved, 1);
  assert.equal(result.channelsObserved, 12);
  assert.deepEqual(result.tiersObserved, ["top10", "active", "other"]);

  const metrics = channelApiMetricsRegistry.metricsText();
  assert.match(
    metrics,
    /channel_api_submitter_balance_wei\{address="0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"\} 321/,
  );
  assert.match(metrics, /channel_api_channel_balance_wei\{channel_tier="top10"\} 125/);
  assert.match(metrics, /channel_api_channel_balance_wei\{channel_tier="active"\} 25/);
  assert.match(metrics, /channel_api_channel_balance_wei\{channel_tier="other"\} 40/);
});

test("legitimately-empty tiers are NOT marked stale on a successful sweep", async () => {
  resetChannelApiMetrics();

  // Only 5 channels exist. They all land in top10; active and other are legitimately empty
  // because there are no remainder channels beyond top10. Stale gauges must reflect that the
  // sweep SUCCEEDED, not that those tiers happen to have no members.
  const channels = Object.fromEntries(
    Array.from({ length: 5 }, (_, index) => {
      const suffix = (index + 1).toString(16).padStart(40, "0");
      const address = `0x${suffix}` as const;
      return [
        address,
        {
          balanceWei: 200n - BigInt(index) * 10n,
          enabled: true,
          spendCapPerWindowWei: 500n - BigInt(index),
          spentInCurrentWindowWei: 0n,
        } satisfies FakeChannel,
      ];
    }),
  ) as Record<`0x${string}`, FakeChannel>;

  const service = new DefaultChannelApiBalancePollerService({
    accessControlsAddress: "0x1111111111111111111111111111111111111111",
    config: createTestConfig(),
    publicClient: new FakeBalancePollerPublicClient(channels, {
      "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa": 321n,
    }) as any,
    submitterSigner: {
      async getAddress() {
        return "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
      },
    },
  });

  const result = await service.runOnce();
  assert.equal(result.failures, 0);
  assert.equal(result.channelsObserved, 5);
  assert.deepEqual(result.tiersObserved, ["top10"]);

  const metrics = channelApiMetricsRegistry.metricsText();
  assert.match(metrics, /channel_api_balance_poller_tier_stale\{channel_tier="top10"\} 0/);
  assert.match(metrics, /channel_api_balance_poller_tier_stale\{channel_tier="active"\} 0/);
  assert.match(metrics, /channel_api_balance_poller_tier_stale\{channel_tier="other"\} 0/);
});

test("submitter signer construction retries on each runOnce after a transient failure", async () => {
  resetChannelApiMetrics();

  // Round-3 NEW-2: a transient signer construction failure (KMS blip, network) must not
  // permanently disable submitter polling. Each runOnce retries until the factory succeeds.
  let factoryCalls = 0;
  const realSigner = {
    async getAddress(): Promise<`0x${string}`> {
      return "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    },
  };

  const service = new DefaultChannelApiBalancePollerService({
    accessControlsAddress: "0x1111111111111111111111111111111111111111",
    config: createTestConfig(),
    publicClient: new FakeBalancePollerPublicClient(
      {},
      {
        "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa": 321n,
      },
    ) as any,
    submitterSignerFactory() {
      factoryCalls += 1;
      if (factoryCalls === 1) {
        throw new Error("KMS unavailable (transient)");
      }
      return realSigner;
    },
  });

  const firstResult = await service.runOnce();
  assert.equal(factoryCalls, 1);
  assert.equal(firstResult.submittersObserved, 0);
  assert.equal(firstResult.failures, 1);

  const secondResult = await service.runOnce();
  assert.equal(factoryCalls, 2, "factory must retry on the next runOnce, not be sticky-disabled");
  assert.equal(secondResult.submittersObserved, 1);

  const thirdResult = await service.runOnce();
  assert.equal(factoryCalls, 2, "once construction succeeds, the cached signer is reused");
  assert.equal(thirdResult.submittersObserved, 1);
});

test("records poller failures and continues after per-channel read errors", async () => {
  resetChannelApiMetrics();

  const publicClient = new FakeBalancePollerPublicClient(
    {
      "0x1111111111111111111111111111111111111111": {
        balanceWei: 90n,
        enabled: true,
        spendCapPerWindowWei: 20n,
        spentInCurrentWindowWei: 0n,
      },
    },
    {},
  );
  publicClient.readContract = async (parameters: { functionName: string }) => {
    if (parameters.functionName === "channelApiPolicy") {
      throw new Error("rpc timeout");
    }
    throw new Error(`unexpected function ${parameters.functionName}`);
  };

  const service = new DefaultChannelApiBalancePollerService({
    accessControlsAddress: "0x1111111111111111111111111111111111111111",
    config: createTestConfig(),
    publicClient: publicClient as any,
    submitterSigner: {
      async getAddress() {
        throw new Error("submitter unavailable");
      },
    },
  });

  const result = await service.runOnce();
  assert.equal(result.failures, 2);
  assert.equal(result.channelsObserved, 0);

  const metrics = channelApiMetricsRegistry.metricsText();
  assert.match(metrics, /channel_api_balance_poller_failures_total 2/);
  assert.match(metrics, /channel_api_balance_poller_tier_stale\{channel_tier="top10"\} 1/);
  assert.match(metrics, /channel_api_balance_poller_tier_stale\{channel_tier="active"\} 1/);
  assert.match(metrics, /channel_api_balance_poller_tier_stale\{channel_tier="other"\} 1/);
});

test("missing access controls increments skipped metrics and reports stale tiers", async () => {
  resetChannelApiMetrics();

  const service = new DefaultChannelApiBalancePollerService({
    config: createTestConfig(),
    publicClient: new FakeBalancePollerPublicClient(
      {},
      {
        "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa": 321n,
      },
    ) as any,
    submitterSigner: {
      async getAddress() {
        return "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
      },
    },
  });
  (service as { accessControlsAddress?: `0x${string}` }).accessControlsAddress = undefined;

  const result = await service.runOnce();
  assert.equal(result.failures, 1);
  assert.equal(result.submittersObserved, 1);

  const metrics = channelApiMetricsRegistry.metricsText();
  assert.match(metrics, /channel_api_balance_poller_skipped_total\{reason="missing_access_controls"\} 1/);
  assert.match(metrics, /channel_api_balance_poller_tier_stale\{channel_tier="top10"\} 1/);
  assert.match(metrics, /channel_api_balance_poller_tier_stale\{channel_tier="active"\} 1/);
  assert.match(metrics, /channel_api_balance_poller_tier_stale\{channel_tier="other"\} 1/);
});

test("constructing the service does not eagerly create the submitter signer", async () => {
  resetChannelApiMetrics();

  let factoryCalls = 0;
  const service = new DefaultChannelApiBalancePollerService({
    accessControlsAddress: "0x1111111111111111111111111111111111111111",
    config: createTestConfig(),
    publicClient: new FakeBalancePollerPublicClient({}, {}) as any,
    submitterSignerFactory() {
      factoryCalls += 1;
      throw new Error("submitter signer factory should not run in the constructor");
    },
  });

  assert.equal(factoryCalls, 0);

  const result = await service.runOnce();
  assert.equal(factoryCalls, 1);
  assert.equal(result.failures, 1);
  assert.equal(result.submittersObserved, 0);

  const metrics = channelApiMetricsRegistry.metricsText();
  assert.match(metrics, /channel_api_balance_poller_skipped_total\{reason="submitter_signer_unavailable"\} 1/);
});

test("unexpected sweep bugs increment programmer error metrics without crashing the poller", async () => {
  resetChannelApiMetrics();

  const publicClient = new FakeBalancePollerPublicClient(
    {},
    {
      "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa": 321n,
    },
  );
  publicClient.getBlockNumber = async () => {
    throw new TypeError("sort comparator exploded");
  };

  const service = new DefaultChannelApiBalancePollerService({
    accessControlsAddress: "0x1111111111111111111111111111111111111111",
    config: createTestConfig(),
    publicClient: publicClient as any,
    submitterSigner: {
      async getAddress() {
        return "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
      },
    },
  });

  const result = await service.runOnce();
  assert.equal(result.failures, 1);
  assert.equal(result.programmerErrors, 1);

  const metrics = channelApiMetricsRegistry.metricsText();
  assert.match(metrics, /channel_api_balance_poller_failures_total 1/);
  assert.match(metrics, /channel_api_balance_poller_programmer_errors_total 1/);
});
