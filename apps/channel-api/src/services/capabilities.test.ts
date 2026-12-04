import assert from "node:assert/strict";
import test from "node:test";
import type { ChannelCapabilities } from "@ethereum-tag-service/channel-api-types";
import { loadChannelApiConfig } from "../config/index.js";
import { DefaultChannelApiCapabilitiesService } from "./capabilities.js";

function createTestConfig(overrides: NodeJS.ProcessEnv = {}) {
  return loadChannelApiConfig({
    CHAIN_ID: "84532",
    CHANNEL_API_ENV: "staging",
    CHANNEL_API_HOST: "127.0.0.1",
    CHANNEL_API_PORT: "3001",
    CHANNEL_API_RPC_URL: "http://127.0.0.1:8545",
    NODE_ENV: "test",
    ...overrides,
  });
}

type FakeLog = {
  eventName: string;
  blockNumber: bigint;
  transactionIndex: number;
  logIndex: number;
  args: Record<string, unknown>;
};

type FakeChannelState = {
  channelId: `0x${string}`;
  channelName: string;
  isLive: boolean;
  policyPlugin: `0x${string}`;
  apiEnabled: boolean;
  routerEnabled: boolean;
  sponsoredEnabled: boolean;
  assertedAccepted: boolean;
  delegatedAccepted: boolean;
  selfAccepted: boolean;
};

class FakePublicClient {
  blockCalls = 0;
  readContractCalls = 0;
  multicallCalls = 0;
  multicallContractCounts: number[] = [];
  allowFailureValues: boolean[] = [];
  balanceCalls = 0;
  logCalls = 0;
  logRanges: Array<{ eventName: string; fromBlock: bigint; toBlock: bigint }> = [];
  watcher: ((logs: Array<{ args: { channel: `0x${string}` } }>) => void) | undefined;
  private readonly blockNumber: bigint;
  private readonly channelPolicyInstalledAtBlock: bigint;
  private readonly maxAcceptedLogSpanBlocks: bigint | undefined;
  private readonly failVersionRead: boolean;
  private readonly failMulticallAtIndex: number | undefined;
  private readonly channelStates: FakeChannelState[];
  private readonly logsByEvent: Record<string, FakeLog[]>;

  constructor(
    options: {
      blockNumber?: bigint;
      channelPolicyInstalledAtBlock?: bigint;
      maxAcceptedLogSpanBlocks?: bigint;
      failVersionRead?: boolean;
      failMulticallAtIndex?: number;
    } = {},
  ) {
    this.blockNumber = options.blockNumber ?? 100n;
    this.channelPolicyInstalledAtBlock = options.channelPolicyInstalledAtBlock ?? 42n;
    this.maxAcceptedLogSpanBlocks = options.maxAcceptedLogSpanBlocks;
    this.failVersionRead = options.failVersionRead ?? false;
    this.failMulticallAtIndex = options.failMulticallAtIndex;
    this.channelStates = [
      {
        channelId: "0x1111111111111111111111111111111111111111",
        channelName: "AlphaChannel",
        isLive: true,
        policyPlugin: "0x2222222222222222222222222222222222222222",
        apiEnabled: true,
        routerEnabled: true,
        sponsoredEnabled: true,
        assertedAccepted: false,
        delegatedAccepted: true,
        selfAccepted: true,
      },
      {
        channelId: "0x1212121212121212121212121212121212121212",
        channelName: "BetaChannel",
        isLive: true,
        policyPlugin: "0x2222222222222222222222222222222222222222",
        apiEnabled: false,
        routerEnabled: false,
        sponsoredEnabled: true,
        assertedAccepted: true,
        delegatedAccepted: false,
        selfAccepted: true,
      },
      {
        channelId: "0x1313131313131313131313131313131313131313",
        channelName: "PausedChannel",
        isLive: false,
        policyPlugin: "0x2222222222222222222222222222222222222222",
        apiEnabled: true,
        routerEnabled: true,
        sponsoredEnabled: false,
        assertedAccepted: false,
        delegatedAccepted: false,
        selfAccepted: true,
      },
      {
        channelId: "0x1414141414141414141414141414141414141414",
        channelName: "NoPolicyChannel",
        isLive: true,
        policyPlugin: "0x0000000000000000000000000000000000000000",
        apiEnabled: false,
        routerEnabled: false,
        sponsoredEnabled: false,
        assertedAccepted: false,
        delegatedAccepted: false,
        selfAccepted: false,
      },
    ];

    const start = this.channelPolicyInstalledAtBlock;
    this.logsByEvent = {
      ChannelAdded: this.channelStates.map((channel, index) => ({
        eventName: "ChannelAdded",
        blockNumber: 10n + BigInt(index),
        transactionIndex: 0,
        logIndex: index,
        args: {
          channel: channel.channelId,
          name: channel.channelName,
          owner: "0x9999999999999999999999999999999999999999",
          creator: "0x9999999999999999999999999999999999999999",
        },
      })),
      ChannelPolicyInstalled: [
        {
          eventName: "ChannelPolicyInstalled",
          blockNumber: start,
          transactionIndex: 0,
          logIndex: 0,
          args: {
            channel: "0x1111111111111111111111111111111111111111",
            installer: "0x9999999999999999999999999999999999999999",
            blockNumber: start,
          },
        },
      ],
      SignerAdded: [
        {
          eventName: "SignerAdded",
          blockNumber: start + 1n,
          transactionIndex: 0,
          logIndex: 1,
          args: {
            channel: "0x1111111111111111111111111111111111111111",
            signer: "0x3333333333333333333333333333333333333333",
            validUntil: 1_200n,
          },
        },
        {
          eventName: "SignerAdded",
          blockNumber: start + 2n,
          transactionIndex: 0,
          logIndex: 2,
          args: {
            channel: "0x1111111111111111111111111111111111111111",
            signer: "0x4444444444444444444444444444444444444444",
            validUntil: 900n,
          },
        },
        {
          eventName: "SignerAdded",
          blockNumber: start + 3n,
          transactionIndex: 0,
          logIndex: 3,
          args: {
            channel: "0x1111111111111111111111111111111111111111",
            signer: "0x5555555555555555555555555555555555555555",
            validUntil: 1_500n,
          },
        },
      ],
      SignerRemoved: [
        {
          eventName: "SignerRemoved",
          blockNumber: start + 4n,
          transactionIndex: 0,
          logIndex: 4,
          args: {
            channel: "0x1111111111111111111111111111111111111111",
            signer: "0x5555555555555555555555555555555555555555",
          },
        },
      ],
      RouterSubmitterAdded: [
        {
          eventName: "RouterSubmitterAdded",
          blockNumber: start + 5n,
          transactionIndex: 0,
          logIndex: 5,
          args: {
            channel: "0x1111111111111111111111111111111111111111",
            submitter: "0x6666666666666666666666666666666666666666",
            validUntil: 1_500n,
          },
        },
        {
          eventName: "RouterSubmitterAdded",
          blockNumber: start + 6n,
          transactionIndex: 0,
          logIndex: 6,
          args: {
            channel: "0x1111111111111111111111111111111111111111",
            submitter: "0x7777777777777777777777777777777777777777",
            validUntil: 1_600n,
          },
        },
        {
          eventName: "RouterSubmitterAdded",
          blockNumber: start + 7n,
          transactionIndex: 0,
          logIndex: 7,
          args: {
            channel: "0x1111111111111111111111111111111111111111",
            submitter: "0x8888888888888888888888888888888888888888",
            validUntil: 800n,
          },
        },
      ],
      RouterSubmitterRemoved: [],
      RouterSubmitterDisabledByEmergency: [
        {
          eventName: "RouterSubmitterDisabledByEmergency",
          blockNumber: start + 8n,
          transactionIndex: 0,
          logIndex: 8,
          args: {
            channel: "0x1111111111111111111111111111111111111111",
            submitter: "0x7777777777777777777777777777777777777777",
          },
        },
      ],
    };
  }

  private getChannelState(channel: unknown): FakeChannelState | undefined {
    if (typeof channel !== "string") return undefined;
    return this.channelStates.find((state) => state.channelId.toLowerCase() === channel.toLowerCase());
  }

  private resolveMulticallResult(contract: { functionName: string; args?: readonly unknown[] }) {
    const channel = this.getChannelState(contract.args?.[0]);
    switch (contract.functionName) {
      case "isChannelAndNotPaused":
        return channel?.isLive ?? false;
      case "channelApiPolicy":
        return (
          this.getChannelState((contract as { address?: unknown }).address)?.policyPlugin ??
          "0x0000000000000000000000000000000000000000"
        );
      case "apiEnabled":
        return channel?.apiEnabled ?? false;
      case "isFundingModeEnabled":
        return contract.args?.[1] === 1 ? (channel?.routerEnabled ?? false) : (channel?.sponsoredEnabled ?? false);
      case "isAttributionModeAccepted":
        if (contract.args?.[1] === 0) return channel?.assertedAccepted ?? false;
        if (contract.args?.[1] === 1) return channel?.delegatedAccepted ?? false;
        return channel?.selfAccepted ?? false;
      case "policyRevision":
        return 7n;
      case "maxFeePerRequestWei":
        return 9n;
      case "spendCapPerWindowWei":
        return [12n, 60n] as const;
      case "spentInCurrentWindow":
        return 4n;
      case "maxRecordsPerRequest":
        return 3;
      case "maxTagsPerRecord":
        return 5;
      case "maxTagsPerRequest":
        return 11;
      default:
        throw new Error(`Unexpected multicall function ${contract.functionName}`);
    }
  }

  async getBlock() {
    this.blockCalls += 1;
    return { number: this.blockNumber, timestamp: 1_000n } as const;
  }

  async readContract(parameters: { functionName: string; args?: readonly unknown[]; address?: unknown }) {
    this.readContractCalls += 1;

    if (parameters.functionName === "getChannelAddressFromName") {
      return "0x1111111111111111111111111111111111111111";
    }

    if (parameters.functionName === "getChannelNameFromAddress") {
      return this.getChannelState(parameters.args?.[0])?.channelName ?? "AlphaChannel";
    }

    if (parameters.functionName === "channelApiPolicy") {
      return this.getChannelState(parameters.address)?.policyPlugin ?? "0x2222222222222222222222222222222222222222";
    }

    if (parameters.functionName === "VERSION") {
      if (this.failVersionRead) {
        throw new Error("VERSION getter missing");
      }
      return "0.0.1";
    }

    throw new Error(`Unexpected readContract function ${parameters.functionName}`);
  }

  async multicall(parameters?: {
    allowFailure?: boolean;
    contracts?: readonly Array<{ functionName: string; args?: readonly unknown[]; address?: unknown }>;
  }) {
    this.multicallCalls += 1;
    this.allowFailureValues.push(parameters?.allowFailure === true);
    this.multicallContractCounts.push(parameters?.contracts?.length ?? 0);
    const values =
      parameters?.contracts?.map((contract) => this.resolveMulticallResult(contract)) ??
      ([true, true, true, false, true, true, 7n, 9n, [12n, 60n], 4n, 3, 5, 11] as const);
    return values.map((value, index) =>
      this.failMulticallAtIndex === index
        ? { status: "failure" as const, error: new Error(`multicall ${index} failed`) }
        : { status: "success" as const, result: value },
    );
  }

  async getBalance() {
    this.balanceCalls += 1;
    return 123n;
  }

  async getLogs(parameters: { event: { name: string }; fromBlock?: bigint; toBlock?: bigint }) {
    this.logCalls += 1;

    const fromBlock = parameters.fromBlock ?? 0n;
    const toBlock = parameters.toBlock ?? this.blockNumber;
    this.logRanges.push({ eventName: parameters.event.name, fromBlock, toBlock });

    const span = toBlock - fromBlock + 1n;
    if (this.maxAcceptedLogSpanBlocks !== undefined && span > this.maxAcceptedLogSpanBlocks) {
      throw new Error(`block range too large: requested ${span} blocks`);
    }

    return (this.logsByEvent[parameters.event.name] ?? []).filter(
      (log) => log.blockNumber >= fromBlock && log.blockNumber <= toBlock,
    );
  }

  watchContractEvent(parameters: { onLogs: (logs: Array<{ args: { channel: `0x${string}` } }>) => void }) {
    this.watcher = parameters.onLogs;
    return () => {
      this.watcher = undefined;
    };
  }
}

test("reads live capabilities, caches them briefly, and invalidates on policy revision bumps", async () => {
  const publicClient = new FakePublicClient();
  let nowMs = 0;

  const service = new DefaultChannelApiCapabilitiesService({
    config: createTestConfig(),
    publicClient: publicClient as any,
    accessControlsAddress: "0x9999999999999999999999999999999999999999",
    settlement: {
      routerAddress: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      usdc: "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
      chainId: 84532,
    },
    now: () => nowMs,
  });

  const first = await service.getCapabilities("AlphaChannel", "request-1");
  assert.deepEqual(first, {
    channelId: "0x1111111111111111111111111111111111111111",
    channelName: "AlphaChannel",
    apiEnabled: true,
    policyRevision: "7",
    fundingModes: {
      router: {
        enabled: true,
        routerAddress: "0xaAaAaAaaAaAaAaaAaAAAAAAAAaaaAaAaAaaAaaAa",
        activeSubmitterCount: 1,
        usdc: "0xbBbBBBBbbBBBbbbBbbBbbbbBBbBbbbbBbBbbBBbB",
        chainId: 84532,
      },
      sponsored: {
        enabled: true,
        authorizedSignerCount: 1,
        channelEthBalanceWei: "123",
      },
    },
    attribution: {
      accepted: ["delegated", "self"],
      provenanceTier: "consent-required",
    },
    limits: {
      maxRecordsPerRequest: 3,
      maxTagsPerRecord: 5,
      maxTagsPerRequest: 11,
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
      policyPlugin: "0x2222222222222222222222222222222222222222",
      pluginVersion: "0.0.1",
      readBlockNumber: 100,
    },
  } satisfies ChannelCapabilities);
  assert.equal(
    publicClient.logRanges.find((entry) => entry.eventName === "SignerAdded")?.fromBlock,
    42n,
    "signer scans should start at ChannelPolicyInstalled, not genesis",
  );
  assert.equal(
    publicClient.logRanges.filter((entry) => entry.eventName === "ChannelPolicyInstalled").length,
    1,
    "policy install block should be discovered once and then cached",
  );

  assert.equal(publicClient.multicallCalls, 1);
  assert.ok(publicClient.allowFailureValues.every((value) => value === true));
  const cached = await service.getCapabilities("AlphaChannel", "request-2");
  assert.deepEqual(cached, first);
  assert.equal(publicClient.multicallCalls, 1, "second read should use the capability cache");
  // Live-block lookups are now coalesced via a short-TTL singleflight cache
  // (ets-opg2.13/14 fix). Two consecutive reads within the cache window share
  // one RPC fetch. Liveness probing belongs to /readyz; /capabilities doesn't
  // need to re-verify RPC on every cache hit.
  assert.equal(publicClient.blockCalls, 1, "live block lookups within the cache TTL share one RPC fetch");

  nowMs += 1;
  publicClient.watcher?.([{ args: { channel: "0x1111111111111111111111111111111111111111" } }]);

  const afterInvalidation = await service.getCapabilities("AlphaChannel", "request-3");
  assert.deepEqual(afterInvalidation, first);
  assert.equal(publicClient.multicallCalls, 2, "policy bump invalidation should force a fresh capability read");
  assert.equal(
    publicClient.logRanges.filter((entry) => entry.eventName === "ChannelPolicyInstalled").length,
    1,
    "policy install block cache should survive capability invalidations",
  );

  await service.close();
  assert.equal(publicClient.watcher, undefined);
});

test("adds static Base Sepolia testFaucet metadata for router capabilities when configured", async () => {
  const publicClient = new FakePublicClient();
  let fetchCalls = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    fetchCalls += 1;
    throw new Error("capabilities must not call the faucet");
  }) as typeof fetch;

  const service = new DefaultChannelApiCapabilitiesService({
    config: createTestConfig({
      CHANNEL_API_TEST_FAUCET_URL: "https://faucet.circle.com/",
    }),
    publicClient: publicClient as any,
    accessControlsAddress: "0x9999999999999999999999999999999999999999",
    settlement: {
      routerAddress: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      usdc: "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
      chainId: 84532,
    },
  });

  try {
    const capabilities = await service.getCapabilities("AlphaChannel", "request-faucet");

    assert.deepEqual(capabilities.fundingModes.router.testFaucet, {
      type: "circle-testnet",
      url: "https://faucet.circle.com/",
      note: "Base Sepolia testnet USDC. Required for router-mode tagging.",
    });
    assert.equal(fetchCalls, 0);
    assert.equal(JSON.stringify(capabilities).toLowerCase().includes("secret"), false);
  } finally {
    globalThis.fetch = originalFetch;
    await service.close();
  }
});

test("omits testFaucet metadata on mainnet regardless of router mode", async () => {
  const service = new DefaultChannelApiCapabilitiesService({
    config: createTestConfig({
      CHAIN_ID: "8453",
      CHANNEL_API_ENV: "production",
      CHANNEL_API_TEST_FAUCET_URL: "https://faucet.circle.com/",
    }),
    publicClient: new FakePublicClient() as any,
    accessControlsAddress: "0x9999999999999999999999999999999999999999",
    settlement: {
      routerAddress: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      usdc: "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
      chainId: 8453,
    },
  });

  const capabilities = await service.getCapabilities("AlphaChannel", "request-mainnet-faucet");

  assert.equal(capabilities.fundingModes.router.enabled, true);
  assert.equal(capabilities.fundingModes.router.testFaucet, undefined);

  await service.close();
});

test("lists registered channels with page-bounded policy summary multicalls", async () => {
  const publicClient = new FakePublicClient();
  const service = new DefaultChannelApiCapabilitiesService({
    config: createTestConfig(),
    publicClient: publicClient as any,
    accessControlsAddress: "0x9999999999999999999999999999999999999999",
  });

  const firstPage = await service.listChannels({ limit: "2" }, "request-list-1");

  assert.deepEqual(firstPage, {
    channels: [
      {
        channelId: "0x1111111111111111111111111111111111111111",
        channelName: "AlphaChannel",
        apiEnabled: true,
        fundingModes: ["router", "sponsored"],
        attribution: ["delegated", "self"],
        capabilities: "/channels/AlphaChannel/capabilities",
      },
      {
        channelId: "0x1212121212121212121212121212121212121212",
        channelName: "BetaChannel",
        apiEnabled: false,
        fundingModes: ["sponsored"],
        attribution: ["asserted", "self"],
        capabilities: "/channels/BetaChannel/capabilities",
      },
    ],
    total: 4,
    _meta: {
      readBlockNumber: 100,
      limit: 2,
      nextCursor: "2",
    },
  });
  assert.equal(publicClient.readContractCalls, 0, "channel listing should not fan out sequential readContract calls");
  assert.deepEqual(
    publicClient.multicallContractCounts,
    [4, 12],
    "first page should use one state/plugin multicall and one policy-summary multicall for the page only",
  );
  assert.equal((firstPage.channels[0] as Record<string, unknown>).owner, undefined, "owner metadata is not leaked");

  const channelAddedLogCalls = publicClient.logRanges.filter((entry) => entry.eventName === "ChannelAdded").length;
  const secondPage = await service.listChannels({ limit: 2, cursor: "2" }, "request-list-2");

  assert.deepEqual(secondPage.channels, [
    {
      channelId: "0x1313131313131313131313131313131313131313",
      channelName: "PausedChannel",
      apiEnabled: false,
      fundingModes: ["router"],
      attribution: ["self"],
      capabilities: "/channels/PausedChannel/capabilities",
    },
    {
      channelId: "0x1414141414141414141414141414141414141414",
      channelName: "NoPolicyChannel",
      apiEnabled: false,
      fundingModes: [],
      attribution: [],
      capabilities: "/channels/NoPolicyChannel/capabilities",
    },
  ]);
  assert.equal(secondPage._meta.nextCursor, null);
  assert.equal(
    publicClient.logRanges.filter((entry) => entry.eventName === "ChannelAdded").length,
    channelAddedLogCalls,
    "registry event scans should be cached briefly between pages",
  );
  assert.deepEqual(
    publicClient.multicallContractCounts,
    [4, 12, 4, 6],
    "second page should skip policy calls for channels without a policy plugin",
  );

  await service.close();
});

test("rejects invalid channel list pagination", async () => {
  const service = new DefaultChannelApiCapabilitiesService({
    config: createTestConfig(),
    publicClient: new FakePublicClient() as any,
    accessControlsAddress: "0x9999999999999999999999999999999999999999",
  });

  await assert.rejects(
    async () => service.listChannels({ limit: "0" }, "request-bad-limit"),
    (error: unknown) => {
      assert.equal(error instanceof Error ? error.name : "", "ChannelApiErrorException");
      assert.equal(
        (error as { channelApiError?: { code?: string; reason?: { field?: string } } }).channelApiError?.code,
        "BAD_REQUEST",
      );
      assert.equal(
        (error as { channelApiError?: { reason?: { field?: string } } }).channelApiError?.reason?.field,
        "limit",
      );
      return true;
    },
  );

  await assert.rejects(
    async () => service.listChannels({ cursor: "not-a-number" }, "request-bad-cursor"),
    (error: unknown) => {
      assert.equal(error instanceof Error ? error.name : "", "ChannelApiErrorException");
      assert.equal(
        (error as { channelApiError?: { code?: string; reason?: { field?: string } } }).channelApiError?.code,
        "BAD_REQUEST",
      );
      assert.equal(
        (error as { channelApiError?: { reason?: { field?: string } } }).channelApiError?.reason?.field,
        "cursor",
      );
      return true;
    },
  );

  await service.close();
});

test("never issues a getLogs range wider than the configured capability window", async () => {
  const publicClient = new FakePublicClient({ blockNumber: 140n });
  const service = new DefaultChannelApiCapabilitiesService({
    config: createTestConfig({ CHANNEL_API_CAPABILITIES_LOG_CHUNK_BLOCKS: "20" }),
    publicClient: publicClient as any,
    accessControlsAddress: "0x9999999999999999999999999999999999999999",
  });

  await service.getCapabilities("AlphaChannel", "request-window");

  assert.ok(publicClient.logRanges.length > 0);
  assert.ok(
    publicClient.logRanges.every((entry) => entry.toBlock - entry.fromBlock + 1n <= 20n),
    "every getLogs request should stay within the configured block window",
  );

  await service.close();
});

test("honors configured log floor when discovering policy install events", async () => {
  const publicClient = new FakePublicClient({
    blockNumber: 140n,
    channelPolicyInstalledAtBlock: 100n,
  });
  const service = new DefaultChannelApiCapabilitiesService({
    config: createTestConfig({
      CHANNEL_API_CAPABILITIES_LOG_CHUNK_BLOCKS: "50",
      CHANNEL_API_CAPABILITIES_LOG_FROM_BLOCK: "90",
    }),
    publicClient: publicClient as any,
    accessControlsAddress: "0x9999999999999999999999999999999999999999",
  });

  await service.getCapabilities("AlphaChannel", "request-log-floor");

  assert.equal(
    publicClient.logRanges.find((entry) => entry.eventName === "ChannelPolicyInstalled")?.fromBlock,
    90n,
    "policy install discovery should start at the configured floor",
  );
  assert.equal(
    publicClient.logRanges.find((entry) => entry.eventName === "SignerAdded")?.fromBlock,
    100n,
    "signer scans should still start at the discovered policy install block",
  );

  await service.close();
});

test("shrinks log windows after provider block-range rejections", async () => {
  const publicClient = new FakePublicClient({
    blockNumber: 10n,
    channelPolicyInstalledAtBlock: 0n,
    maxAcceptedLogSpanBlocks: 2n,
  });
  const service = new DefaultChannelApiCapabilitiesService({
    config: createTestConfig({ CHANNEL_API_CAPABILITIES_LOG_CHUNK_BLOCKS: "5" }),
    publicClient: publicClient as any,
    accessControlsAddress: "0x9999999999999999999999999999999999999999",
  });

  const capabilities = await service.getCapabilities("AlphaChannel", "request-fallback");

  assert.equal(capabilities.fundingModes.sponsored.authorizedSignerCount, 1);
  assert.equal(capabilities.fundingModes.router.activeSubmitterCount, 1);
  assert.ok(
    publicClient.logRanges.some((entry) => entry.toBlock - entry.fromBlock + 1n > 2n),
    "the service should first attempt the configured window",
  );
  assert.ok(
    publicClient.logRanges.some((entry) => entry.toBlock - entry.fromBlock + 1n <= 2n),
    "range-too-large failures should retry with smaller chunks",
  );

  await service.close();
});

test("returns CHANNEL_NOT_FOUND for unknown channel refs", async () => {
  const publicClient = new FakePublicClient();
  publicClient.readContract = async (parameters: { functionName: string }) => {
    if (parameters.functionName === "getChannelAddressFromName") {
      return "0x0000000000000000000000000000000000000000";
    }

    throw new Error(`Unexpected readContract function ${parameters.functionName}`);
  };

  const service = new DefaultChannelApiCapabilitiesService({
    config: createTestConfig(),
    publicClient: publicClient as any,
    accessControlsAddress: "0x9999999999999999999999999999999999999999",
  });

  await assert.rejects(
    async () => service.getCapabilities("missing-channel", "request-404"),
    (error: unknown) => {
      assert.equal(error instanceof Error ? error.name : "", "ChannelApiErrorException");
      assert.equal(
        (error as { channelApiError?: { code?: string; requestId?: string } }).channelApiError?.code,
        "CHANNEL_NOT_FOUND",
      );
      assert.equal(
        (error as { channelApiError?: { code?: string; requestId?: string } }).channelApiError?.requestId,
        "request-404",
      );
      return true;
    },
  );

  await service.close();
});

test("returns an unversioned capability payload when VERSION() is unavailable", async () => {
  const publicClient = new FakePublicClient({ failVersionRead: true });
  const service = new DefaultChannelApiCapabilitiesService({
    config: createTestConfig(),
    publicClient: publicClient as any,
    accessControlsAddress: "0x9999999999999999999999999999999999999999",
  });

  const capabilities = await service.getCapabilities("AlphaChannel", "request-unversioned");
  assert.equal(capabilities.onchain.pluginVersion, "unversioned");

  await service.close();
});

test("surfaces the failing capability call when multicall returns a per-call failure", async () => {
  const publicClient = new FakePublicClient({ failMulticallAtIndex: 6 });
  const service = new DefaultChannelApiCapabilitiesService({
    config: createTestConfig(),
    publicClient: publicClient as any,
    accessControlsAddress: "0x9999999999999999999999999999999999999999",
  });

  await assert.rejects(
    async () => service.getCapabilities("AlphaChannel", "request-multicall-failure"),
    (error: unknown) => {
      assert.equal(error instanceof Error ? error.name : "", "ChannelApiErrorException");
      assert.equal(
        (error as { channelApiError?: { code?: string; reason?: { dependency?: string } } }).channelApiError?.code,
        "UPSTREAM_UNAVAILABLE",
      );
      assert.equal(
        (error as { channelApiError?: { reason?: { dependency?: string } } }).channelApiError?.reason?.dependency,
        "channel_capabilities.policyRevision",
      );
      return true;
    },
  );

  await service.close();
});
