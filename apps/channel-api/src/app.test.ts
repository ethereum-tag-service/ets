import assert from "node:assert/strict";
import { Writable } from "node:stream";
import test from "node:test";
import {
  type ChannelCapabilities,
  type QuoteResponse,
  type TagResponse,
  type TxPlanResponse,
  throwChannelApiError,
} from "@ethereum-tag-service/channel-api-types";
import pino from "pino";
import { buildChannelApiApp } from "./app.js";
import { type ChannelApiConfig, loadChannelApiConfig } from "./config/index.js";
import { CHANNEL_API_X402_PAYMENT_REQUIRED_CACHE_CONTROL } from "./discovery/registry.js";
import { decodePaymentRequiredHeader } from "./discovery/x402-response.js";
import { resetChannelApiMetrics } from "./observability/metrics.js";
import type { ChannelApiReadinessReport, ChannelApiReadinessService } from "./readiness/service.js";
import { type ChannelApiOperationRepository, IdempotencyConflictError } from "./repositories/operations.js";
import type {
  ChannelApiBalancePollerResult,
  ChannelApiBalancePollerService,
} from "./services/balance-poller/service.js";
import type {
  ChannelApiCapabilitiesService,
  ChannelListOptions,
  ChannelListResponse,
} from "./services/capabilities.js";
import type { ChannelApiTxPlanService } from "./services/planning/tx-plan.js";
import type { ChannelApiQuoteService } from "./services/quote.js";
import type { ChannelApiTagService, ChannelApiTagServiceResult } from "./services/tag.js";

function createTestConfig(overrides: NodeJS.ProcessEnv = {}): ChannelApiConfig {
  return loadChannelApiConfig({
    CHANNEL_API_ENABLED: "false",
    CHANNEL_API_HOST: "127.0.0.1",
    CHANNEL_API_PORT: "3001",
    CHAIN_ID: "31337",
    COMMIT_SHA: "test-sha",
    NODE_ENV: "test",
    ...overrides,
  });
}

class StubReadinessService implements ChannelApiReadinessService {
  constructor(private readonly report: ChannelApiReadinessReport) {}

  async check(): Promise<ChannelApiReadinessReport> {
    return this.report;
  }
}

class StubCapabilitiesService implements ChannelApiCapabilitiesService {
  constructor(
    private readonly responder: (
      channelRef: string,
      requestId: string,
    ) => Promise<ChannelCapabilities> | ChannelCapabilities,
    private readonly listResponder: (
      options: ChannelListOptions,
      requestId: string,
    ) => Promise<ChannelListResponse> | ChannelListResponse = () => ({
      channels: [],
      total: 0,
      _meta: {
        readBlockNumber: 0,
        limit: 25,
        nextCursor: null,
      },
    }),
  ) {}

  async getCapabilities(channelRef: string, requestId: string): Promise<ChannelCapabilities> {
    return this.responder(channelRef, requestId);
  }

  async listChannels(options: ChannelListOptions, requestId: string): Promise<ChannelListResponse> {
    return this.listResponder(options, requestId);
  }

  invalidateChannel(_channelId: ChannelCapabilities["channelId"]): void {}

  async close(): Promise<void> {}
}

class StubQuoteService implements ChannelApiQuoteService {
  constructor(
    private readonly responder: (
      channelRef: string,
      body: unknown,
      requestId: string,
    ) => Promise<QuoteResponse> | QuoteResponse,
  ) {}

  async getQuote(channelRef: string, body: unknown, requestId: string): Promise<QuoteResponse> {
    return this.responder(channelRef, body, requestId);
  }
}

class StubBalancePollerService implements ChannelApiBalancePollerService {
  closeCalls = 0;
  startCalls = 0;

  async start(): Promise<void> {
    this.startCalls += 1;
  }

  async close(): Promise<void> {
    this.closeCalls += 1;
  }

  async runOnce(): Promise<ChannelApiBalancePollerResult> {
    return {
      channelsObserved: 0,
      failures: 0,
      submittersObserved: 0,
      tiersObserved: [],
    };
  }
}

class StubTxPlanService implements ChannelApiTxPlanService {
  constructor(
    private readonly responder: (
      channelRef: string,
      body: unknown,
      requestId: string,
      idempotencyKey: string,
    ) => Promise<TxPlanResponse> | TxPlanResponse,
  ) {}

  async createPlan(
    channelRef: string,
    body: unknown,
    requestId: string,
    idempotencyKey: string,
  ): Promise<TxPlanResponse> {
    return this.responder(channelRef, body, requestId, idempotencyKey);
  }
}

class StubTagService implements ChannelApiTagService {
  constructor(
    private readonly responder: (
      channelRef: string,
      body: unknown,
      requestId: string,
      idempotencyKey: string,
    ) => Promise<ChannelApiTagServiceResult> | ChannelApiTagServiceResult,
  ) {}

  async submitTag(
    channelRef: string,
    body: unknown,
    requestId: string,
    idempotencyKey: string,
  ): Promise<ChannelApiTagServiceResult> {
    return this.responder(channelRef, body, requestId, idempotencyKey);
  }
}

const readyReport: ChannelApiReadinessReport = {
  status: "ready",
  buildSha: "test-sha",
  chainId: 31337,
  checks: {
    rpc: { status: "ok", latencyMs: 1, chainId: 31337 },
    postgres: { status: "ok", latencyMs: 1, schemaVersion: 1, minimumSchemaVersion: 1 },
    redis: { status: "skipped", latencyMs: 0 },
    signers: {
      status: "ok",
      submitter: { status: "ok", latencyMs: 0 },
      treasury: { status: "ok", latencyMs: 0 },
    },
  },
  degraded: { subgraphLagSeconds: null },
};

const discoveryPayTo = "0x2222222222222222222222222222222222222222";

function createTxPlanResponse(requestId: string): TxPlanResponse {
  return {
    requestId,
    operationId: "plan-operation-1",
    status: "planned",
    request: {
      requestVersion: 1,
      channel: "0x1111111111111111111111111111111111111111",
      action: 0,
      attributionModeClaim: 2,
      tagger: "0x5555555555555555555555555555555555555555",
      inputsHash: "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
      maxTotalFeeWei: "99",
      deadline: 1_900_000_000,
      chainId: 84532,
      clientRequestId: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      policyRevision: "7",
    },
    payload: {
      inputs: [{ targetURI: "https://ets.xyz/plan", tagStrings: ["#alpha"], recordType: "bookmark" }],
    },
    requestHash: "0xcccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
    policyRevision: "7",
    quoteExpiresAt: "2026-04-30T18:41:00.000Z",
    planExpiresAt: "2026-04-30T18:45:00.000Z",
    quote: {
      protocolFeeWei: "12",
      pluginFeeWei: "3",
      totalFeeWei: "15",
      maxTotalFeeWei: "99",
      tagCount: 1,
      recordCount: 1,
    },
    router: {
      address: "0x2222222222222222222222222222222222222222",
      usdc: "0x3333333333333333333333333333333333333333",
      weth: "0x4200000000000000000000000000000000000006",
      swapVenue: "uniswap-v3-exact-output",
      swapPath: "0x4200000000000000000000000000000000000006000064033333333333333333333333333333333333333333",
      swapPathHash: "0xdddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd",
    },
    payerIntentTemplate: {
      version: 1,
      payer: "0x5555555555555555555555555555555555555555",
      channel: "0x1111111111111111111111111111111111111111",
      requestHash: "0xcccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
      swapPathHash: "0xdddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd",
      maxUsdcIn: "300",
      policyRevision: "7",
      deadline: 1_900_000_000,
      nonce: "4",
      chainId: 84532,
    },
    usdcAuthorizationTemplate: {
      to: "0x2222222222222222222222222222222222222222",
      value: "300",
      validAfter: 1_746_038_400,
      validBefore: 1_900_000_300,
      nonce: "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee",
    },
    requestSignatureTemplate: {
      domain: {
        name: "ETSChannel",
        version: "1",
        chainId: 84532,
        verifyingContract: "0x1111111111111111111111111111111111111111",
      },
      types: {
        AuthorizedTagRequest: [{ name: "requestVersion", type: "uint16" }],
      },
      message: {
        requestVersion: 1,
      },
    },
  };
}

test("healthz returns build and chain metadata", async () => {
  const app = await buildChannelApiApp({
    config: createTestConfig(),
    readinessService: new StubReadinessService(readyReport),
  });

  const response = await app.inject({ method: "GET", url: "/healthz" });
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json(), {
    status: "ok",
    service: "channel-api",
    buildSha: "test-sha",
    chainId: 31337,
    environment: "test",
    uptimeSec: response.json().uptimeSec,
  });

  await app.close();
});

test("well-known x402 route returns the canonical discovery document", async () => {
  const app = await buildChannelApiApp({
    config: createTestConfig({ CHAIN_ID: "84532" }),
    readinessService: new StubReadinessService(readyReport),
  });

  const response = await app.inject({
    method: "GET",
    url: "/.well-known/x402",
    headers: {
      host: "internal.local:3001",
      "x-forwarded-host": "api.example.com",
      "x-forwarded-proto": "https",
    },
  });

  assert.equal(response.statusCode, 200);
  assert.equal(response.headers["cache-control"], "public, max-age=60");
  assert.deepEqual(response.json(), {
    version: 1,
    resources: [
      "POST https://api.example.com/channels/ETSChannel/tag",
      "POST https://api.example.com/channels/ETSChannel/tx-plan",
      "GET https://api.example.com/channels",
    ],
    description: "ETS Channel API - tagging via channel-routed sponsored writes and router-funded USDC payments",
    ownershipProofs: [],
    instructions:
      "Use /openapi.json for schemas and payment metadata. Use /channels to discover registered channels, then follow each capabilities link before calling POST /channels/{channelRef}/tx-plan or POST /channels/{channelRef}/tag.",
  });

  const serialized = response.body.toLowerCase();
  assert.equal(serialized.includes("/api/"), false);
  assert.equal(serialized.includes("mpp"), false);
  assert.equal(serialized.includes("tempo"), false);
  assert.match(serialized, /openapi\.json/);
  assert.match(serialized, /\/channels/);

  await app.close();
});

test("well-known x402 route keeps localhost discovery compatible with Base Sepolia", async () => {
  const app = await buildChannelApiApp({
    config: createTestConfig(),
    readinessService: new StubReadinessService(readyReport),
  });

  const response = await app.inject({
    method: "GET",
    url: "/.well-known/x402",
    headers: {
      host: "localhost:3001",
    },
  });

  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json().resources, [
    "POST http://localhost:3001/channels/ETSChannel/tag",
    "POST http://localhost:3001/channels/ETSChannel/tx-plan",
    "GET http://localhost:3001/channels",
  ]);

  await app.close();
});

test("openapi route returns registry-generated payment metadata", async () => {
  const app = await buildChannelApiApp({
    config: createTestConfig({
      CHAIN_ID: "84532",
      CHANNEL_API_DISCOVERY_PAY_TO: discoveryPayTo,
      CHANNEL_API_DISCOVERY_PRICE_USD: "0.07",
    }),
    readinessService: new StubReadinessService(readyReport),
  });

  const response = await app.inject({
    method: "GET",
    url: "/openapi.json",
    headers: {
      host: "internal.local:3001",
      "x-forwarded-host": "api.example.com",
      "x-forwarded-proto": "https",
    },
  });

  assert.equal(response.statusCode, 200);
  assert.equal(response.headers["cache-control"], "public, max-age=60");
  const openapi = response.json();
  assert.equal(openapi.openapi, "3.1.0");
  assert.equal(openapi.info.title, "ETS Channel API");
  assert.equal(
    openapi.info.description,
    "ETS Channel API - tagging via channel-routed sponsored writes and router-funded USDC payments",
  );
  assert.match(openapi.info["x-guidance"], /Resolve a channel/);
  assert.match(openapi.info.guidance, /Do not assume a default channel or a Next\.js \/api prefix/);
  assert.deepEqual(openapi.servers, [{ url: "https://api.example.com" }]);
  assert.deepEqual(openapi.components.securitySchemes.siwx, {
    type: "apiKey",
    in: "header",
    name: "SIWX-CHALLENGE",
  });

  const tagOperation = openapi.paths["/channels/{channelRef}/tag"].post;
  const txPlanOperation = openapi.paths["/channels/{channelRef}/tx-plan"].post;
  for (const operation of [tagOperation, txPlanOperation]) {
    assert.deepEqual(operation["x-payment-info"].price, {
      mode: "fixed",
      currency: "USD",
      amount: "0.07",
    });
    assert.deepEqual(operation["x-payment-info"].protocols, [
      { x402: { scheme: "exact", network: "base-sepolia", payTo: discoveryPayTo } },
    ]);
    assert.deepEqual(operation.responses["402"], { description: "Payment Required" });
  }
  assert.equal(tagOperation.operationId, "channels_channelRef_tag");
  assert.deepEqual(tagOperation.requestBody.content["application/json"].schema, {
    $ref: "#/components/schemas/TagRequestBody",
  });
  assert.deepEqual(tagOperation.responses["200"].content["application/json"].schema, {
    $ref: "#/components/schemas/TagResponse",
  });

  const serialized = response.body.toLowerCase();
  assert.equal(serialized.includes("/api/"), false);
  assert.equal(serialized.includes("mpp"), false);
  assert.equal(serialized.includes("tempo"), false);

  await app.close();
});

test("openapi route honors Base mainnet mapping and configured public base path", async () => {
  const app = await buildChannelApiApp({
    config: createTestConfig({
      CHAIN_ID: "8453",
      CHANNEL_API_DISCOVERY_PAY_TO: discoveryPayTo,
      CHANNEL_API_PUBLIC_BASE_PATH: "/api",
      CHANNEL_API_PUBLIC_BASE_URL: "https://configured.example",
    }),
    readinessService: new StubReadinessService(readyReport),
  });

  const response = await app.inject({
    method: "GET",
    url: "/openapi.json",
    headers: {
      host: "ignored.example",
      "x-forwarded-host": "also-ignored.example",
      "x-forwarded-proto": "http",
    },
  });

  assert.equal(response.statusCode, 200);
  const openapi = response.json();
  assert.deepEqual(openapi.servers, [{ url: "https://configured.example/api" }]);
  assert.deepEqual(openapi.paths["/channels/{channelRef}/tag"].post["x-payment-info"].protocols, [
    { x402: { scheme: "exact", network: "base", payTo: discoveryPayTo } },
  ]);

  await app.close();
});

test("llms.txt route returns registry-generated markdown summary", async () => {
  const app = await buildChannelApiApp({
    config: createTestConfig({
      CHAIN_ID: "84532",
      CHANNEL_API_DISCOVERY_PAY_TO: discoveryPayTo,
      CHANNEL_API_DISCOVERY_PRICE_USD: "0.07",
    }),
    readinessService: new StubReadinessService(readyReport),
  });

  const response = await app.inject({
    method: "GET",
    url: "/llms.txt",
    headers: {
      host: "internal.local:3001",
      "x-forwarded-host": "api.example.com",
      "x-forwarded-proto": "https",
    },
  });

  assert.equal(response.statusCode, 200);
  assert.equal(response.headers["cache-control"], "public, max-age=60");
  assert.match(String(response.headers["content-type"]), /^text\/markdown/);
  assert.match(response.body, /^# ETS Channel API/);
  assert.match(response.body, /OpenAPI JSON: https:\/\/api\.example\.com\/openapi\.json/);
  assert.match(response.body, /x402 discovery: https:\/\/api\.example\.com\/\.well-known\/x402/);
  assert.match(response.body, /\| GET \| `\/channels` \| List registered ETS channels/);
  assert.match(response.body, /\| POST \| `\/channels\/\{channelRef\}\/tx-plan`/);
  assert.match(response.body, /\| POST \| `\/channels\/\{channelRef\}\/tag`/);
  assert.match(
    response.body,
    /\$0\.07 USD via x402 exact on base-sepolia; payTo `0x2222222222222222222222222222222222222222`/,
  );
  assert.match(response.body, /router-mediated/);
  assert.match(response.body, /`swapPath`/);
  assert.match(response.body, /No MPP or Tempo resources are emitted in v1/);

  const serialized = response.body.toLowerCase();
  assert.equal(serialized.includes("/api/"), false);
  for (const forbidden of ["payment-authorization", "raw request", "secret", "signature"]) {
    assert.equal(serialized.includes(forbidden), false);
  }

  await app.close();
});

test("tag cold probe returns canonical HTTP 402 before idempotency rejection", async () => {
  resetChannelApiMetrics();
  let tagCalls = 0;
  const app = await buildChannelApiApp({
    config: createTestConfig({
      CHAIN_ID: "84532",
      CHANNEL_API_DISCOVERY_PAY_TO: discoveryPayTo,
      CHANNEL_API_DISCOVERY_PRICE_USD: "0.07",
    }),
    readinessService: new StubReadinessService(readyReport),
    tagService: new StubTagService(async () => {
      tagCalls += 1;
      throw new Error("cold x402 probes must not reach tag service");
    }),
  });

  const response = await app.inject({
    method: "POST",
    url: "/channels/AlphaChannel/tag",
    headers: {
      host: "internal.local:3001",
      "x-forwarded-host": "api.example.com",
      "x-forwarded-proto": "https",
    },
  });

  assert.equal(response.statusCode, 402);
  assert.equal(response.headers["cache-control"], CHANNEL_API_X402_PAYMENT_REQUIRED_CACHE_CONTROL);
  assert.equal(tagCalls, 0);

  const paymentRequired = response.json();
  const encodedHeader = response.headers["payment-required"];
  assert.equal(typeof encodedHeader, "string");
  assert.deepEqual(decodePaymentRequiredHeader(encodedHeader as string), paymentRequired);
  assert.deepEqual(paymentRequired, {
    x402Version: 2,
    error: "Payment required",
    resource: {
      url: "https://api.example.com/channels/AlphaChannel/tag",
      description: "Execute a tagging write through this channel",
      mimeType: "application/json",
    },
    accepts: [
      {
        scheme: "exact",
        network: "base-sepolia",
        payTo: discoveryPayTo,
        price: "0.07",
        extensions: {
          "ets-router-flow": {
            routerAddress: discoveryPayTo,
            channelRef: "AlphaChannel",
            channelAddress: "resolved-by-tx-plan",
            txPlanEndpoint: "https://api.example.com/channels/AlphaChannel/tx-plan",
            payerIntentTemplateSource: "tx-plan",
            payerIntentTemplate: { source: "tx-plan" },
            usdcAddress: "returned-by-tx-plan",
            swapPath: "returned-by-tx-plan",
            swapPathHash: "returned-by-tx-plan",
            usdcMaxIn: "returned-by-tx-plan",
            maxUsdcIn: "returned-by-tx-plan",
            quoteCeiling: "tx-plan returns the request-specific USDC ceiling after quoting",
            gas: {
              payerNeedsNativeGas: true,
              note: "The payer or broadcaster still needs native ETH for gas; ETS x402 discovery does not advertise a paymaster or relay.",
            },
          },
        },
      },
    ],
    extensions: {},
  });
  const serialized = response.body.toLowerCase();
  assert.equal(serialized.includes("mpp"), false);
  assert.equal(serialized.includes("tempo"), false);

  const metricsResponse = await app.inject({ method: "GET", url: "/metrics" });
  assert.match(
    metricsResponse.body,
    /channel_api_x402_events_total\{event="payment_required_emitted",outcome="tag"\} 1/,
  );

  await app.close();
});

test("discovery routes are deterministic, cached, and do not call live service dependencies", async () => {
  resetChannelApiMetrics();
  const fail = async () => {
    throw new Error("discovery route should not call live services");
  };
  const app = await buildChannelApiApp({
    config: createTestConfig({
      CHAIN_ID: "84532",
      CHANNEL_API_DISCOVERY_PAY_TO: discoveryPayTo,
      CHANNEL_API_DISCOVERY_PRICE_USD: "0.07",
    }),
    readinessService: new StubReadinessService(readyReport),
    balancePollerService: new StubBalancePollerService(),
    capabilitiesService: new StubCapabilitiesService(fail, fail),
    quoteService: new StubQuoteService(fail),
    txPlanService: new StubTxPlanService(fail),
    tagService: new StubTagService(fail),
  });

  const discoveryHeaders = {
    host: "internal.local:3001",
    "x-forwarded-host": "api.example.com",
    "x-forwarded-proto": "https",
    "x-payment": " ",
  };
  const wellKnown = await app.inject({
    method: "GET",
    url: "/.well-known/x402",
    headers: discoveryHeaders,
  });
  const wellKnownReplay = await app.inject({
    method: "GET",
    url: "/.well-known/x402",
    headers: discoveryHeaders,
  });
  const openapi = await app.inject({
    method: "GET",
    url: "/openapi.json",
    headers: discoveryHeaders,
  });
  const llms = await app.inject({
    method: "GET",
    url: "/llms.txt",
    headers: discoveryHeaders,
  });

  assert.equal(wellKnown.statusCode, 200);
  assert.equal(wellKnownReplay.statusCode, 200);
  assert.equal(openapi.statusCode, 200);
  assert.equal(llms.statusCode, 200);
  assert.equal(wellKnownReplay.body, wellKnown.body);

  const metricsResponse = await app.inject({ method: "GET", url: "/metrics" });
  assert.match(metricsResponse.body, /channel_api_discovery_requests_total\{route="x402",validation_outcome="ok"\} 2/);
  assert.match(
    metricsResponse.body,
    /channel_api_discovery_requests_total\{route="openapi",validation_outcome="ok"\} 1/,
  );
  assert.match(metricsResponse.body, /channel_api_discovery_requests_total\{route="llms",validation_outcome="ok"\} 1/);
  assert.match(
    metricsResponse.body,
    /channel_api_x402_events_total\{event="malformed_payment_header",outcome="x-payment"\} 4/,
  );

  await app.close();
});

test("write routes reject oversized cold probes before invoking planning work", async () => {
  let txPlanCalls = 0;
  const app = await buildChannelApiApp({
    config: createTestConfig({
      CHANNEL_API_REQUEST_BODY_LIMIT_BYTES: "256",
    }),
    readinessService: new StubReadinessService(readyReport),
    txPlanService: new StubTxPlanService(async () => {
      txPlanCalls += 1;
      throw new Error("oversized request should not reach tx-plan service");
    }),
  });

  const response = await app.inject({
    method: "POST",
    url: "/channels/ETSChannel/tx-plan",
    headers: {
      "content-type": "application/json",
      "x-idempotency-key": "oversized-probe",
    },
    payload: JSON.stringify({ payload: "x".repeat(2_048) }),
  });

  assert.equal(response.statusCode, 413);
  assert.equal(response.json().code, "BAD_REQUEST");
  assert.equal(response.body.includes("x".repeat(128)), false);
  assert.equal(txPlanCalls, 0);

  await app.close();
});

test("balance poller starts after listen and closes with app shutdown", async () => {
  const balancePollerService = new StubBalancePollerService();
  const app = await buildChannelApiApp({
    balancePollerService,
    config: createTestConfig(),
    readinessService: new StubReadinessService(readyReport),
  });

  assert.equal(balancePollerService.startCalls, 0);
  await app.listen({ host: "127.0.0.1", port: 0 });
  assert.equal(balancePollerService.startCalls, 1);

  await app.close();
  assert.equal(balancePollerService.closeCalls, 1);
});

test("channel list route returns paginated discovery summaries", async () => {
  const app = await buildChannelApiApp({
    config: createTestConfig(),
    readinessService: new StubReadinessService(readyReport),
    capabilitiesService: new StubCapabilitiesService(
      async () => {
        throw new Error("capabilities responder should not be called");
      },
      async (options, requestId) => {
        assert.equal(requestId, "list-request-1");
        assert.equal(options.limit, "1");
        assert.equal(options.cursor, "1");
        return {
          channels: [
            {
              channelId: "0x2222222222222222222222222222222222222222",
              channelName: "BetaChannel",
              apiEnabled: false,
              fundingModes: ["sponsored"],
              attribution: ["self"],
              capabilities: "/channels/BetaChannel/capabilities",
            },
          ],
          total: 2,
          _meta: {
            readBlockNumber: 42,
            limit: 1,
            nextCursor: null,
          },
        };
      },
    ),
  });

  const response = await app.inject({
    method: "GET",
    url: "/channels?limit=1&cursor=1",
    headers: {
      "x-request-id": "list-request-1",
    },
  });
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json(), {
    channels: [
      {
        channelId: "0x2222222222222222222222222222222222222222",
        channelName: "BetaChannel",
        apiEnabled: false,
        fundingModes: ["sponsored"],
        attribution: ["self"],
        capabilities: "/channels/BetaChannel/capabilities",
      },
    ],
    total: 2,
    _meta: {
      readBlockNumber: 42,
      limit: 1,
      nextCursor: null,
    },
  });

  await app.close();
});

test("channel capabilities route returns the typed payload", async () => {
  const app = await buildChannelApiApp({
    config: createTestConfig(),
    readinessService: new StubReadinessService(readyReport),
    capabilitiesService: new StubCapabilitiesService(async () => ({
      channelId: "0x1111111111111111111111111111111111111111",
      channelName: "AlphaChannel",
      apiEnabled: true,
      policyRevision: "1",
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
          authorizedSignerCount: 2,
          channelEthBalanceWei: "99",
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
        maxFeePerRequestWei: "10",
        spendCapPerWindowWei: "20",
        windowSec: 60,
        spentInWindowWei: "0",
      },
      finality: {
        confirmationDepth: 6,
      },
      onchain: {
        policyPlugin: "0x4444444444444444444444444444444444444444",
        pluginVersion: "0.0.1",
        readBlockNumber: 42,
      },
    })),
  });

  const response = await app.inject({ method: "GET", url: "/channels/AlphaChannel/capabilities" });
  assert.equal(response.statusCode, 200);
  assert.equal(response.json().channelName, "AlphaChannel");
  assert.equal(response.json().fundingModes.sponsored.authorizedSignerCount, 2);
  assert.equal(response.json().fundingModes.sponsored.activeSubmitterCount, undefined);

  await app.close();
});

test("quote route returns the stateless preview payload", async () => {
  const app = await buildChannelApiApp({
    config: createTestConfig(),
    readinessService: new StubReadinessService(readyReport),
    quoteService: new StubQuoteService(async () => ({
      requestId: "quote-request-1",
      channelId: "0x1111111111111111111111111111111111111111",
      requestHash: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      policyRevision: "7",
      quoteExpiresAt: "2026-04-30T18:41:00.000Z",
      quote: {
        protocolFeeWei: "12",
        pluginFeeWei: "3",
        totalFeeWei: "15",
        maxTotalFeeWei: "99",
        tagCount: 3,
        recordCount: 2,
      },
    })),
  });

  const response = await app.inject({
    method: "POST",
    url: "/channels/AlphaChannel/quote",
    payload: {
      request: {
        requestVersion: 1,
        channel: "0x1111111111111111111111111111111111111111",
        action: 0,
        attributionModeClaim: 2,
        tagger: "0x5555555555555555555555555555555555555555",
        inputsHash: "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
        maxTotalFeeWei: "99",
        deadline: 1_900_000_000,
        chainId: 84532,
        clientRequestId: "quote-client-1",
        policyRevision: "0",
      },
      payload: {
        inputs: [{ targetURI: "https://ets.xyz/quote", tagStrings: ["#alpha"], recordType: "bookmark" }],
      },
    },
  });

  assert.equal(response.statusCode, 200);
  assert.equal(response.json().quote.totalFeeWei, "15");
  assert.equal(response.json().policyRevision, "7");

  await app.close();
});

test("quote route round-trips X-Request-Id into the response body", async () => {
  const app = await buildChannelApiApp({
    config: createTestConfig(),
    readinessService: new StubReadinessService(readyReport),
    quoteService: new StubQuoteService(async (_channelRef, _body, requestId) => ({
      requestId,
      channelId: "0x1111111111111111111111111111111111111111",
      requestHash: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      policyRevision: "7",
      quoteExpiresAt: "2026-04-30T18:41:00.000Z",
      quote: {
        protocolFeeWei: "12",
        pluginFeeWei: "3",
        totalFeeWei: "15",
        maxTotalFeeWei: "99",
        tagCount: 3,
        recordCount: 2,
      },
    })),
  });

  const response = await app.inject({
    method: "POST",
    url: "/channels/AlphaChannel/quote",
    headers: {
      "x-request-id": "request-roundtrip-1",
    },
    payload: {
      request: {
        requestVersion: 1,
        channel: "0x1111111111111111111111111111111111111111",
        action: 0,
        attributionModeClaim: 2,
        tagger: "0x5555555555555555555555555555555555555555",
        inputsHash: "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
        maxTotalFeeWei: "99",
        deadline: 1_900_000_000,
        chainId: 84532,
        clientRequestId: "quote-client-request-id",
        policyRevision: "0",
      },
      payload: {
        inputs: [{ targetURI: "https://ets.xyz/quote", tagStrings: ["#alpha"], recordType: "bookmark" }],
      },
    },
  });

  assert.equal(response.statusCode, 200);
  assert.equal(response.json().requestId, "request-roundtrip-1");

  await app.close();
});

test("tx-plan route returns the durable planner payload and passes the idempotency key through", async () => {
  const app = await buildChannelApiApp({
    config: createTestConfig(),
    readinessService: new StubReadinessService(readyReport),
    txPlanService: new StubTxPlanService(async (_channelRef, _body, requestId, idempotencyKey) => {
      assert.equal(requestId, "request-roundtrip-plan");
      assert.equal(idempotencyKey, "idem-plan-1");
      return createTxPlanResponse(requestId);
    }),
  });

  const response = await app.inject({
    method: "POST",
    url: "/channels/AlphaChannel/tx-plan",
    headers: {
      "x-idempotency-key": "idem-plan-1",
      "x-request-id": "request-roundtrip-plan",
    },
    payload: {
      request: {
        requestVersion: 1,
        channel: "0x1111111111111111111111111111111111111111",
        action: 0,
        attributionModeClaim: 2,
        tagger: "0x5555555555555555555555555555555555555555",
        inputsHash: "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
        maxTotalFeeWei: "99",
        deadline: 1_900_000_000,
        chainId: 84532,
        clientRequestId: "plan-client-1",
        policyRevision: "7",
      },
      payload: {
        inputs: [{ targetURI: "https://ets.xyz/plan", tagStrings: ["#alpha"], recordType: "bookmark" }],
      },
    },
  });

  assert.equal(response.statusCode, 200);
  assert.equal(response.json().requestId, "request-roundtrip-plan");
  assert.equal(response.json().operationId, "plan-operation-1");

  await app.close();
});

test("tx-plan route maps idempotency conflicts to HTTP 409", async () => {
  const app = await buildChannelApiApp({
    config: createTestConfig(),
    readinessService: new StubReadinessService(readyReport),
    txPlanService: new StubTxPlanService(async () => {
      throw new IdempotencyConflictError("plan-operation-2", "idem-plan-2");
    }),
  });

  const response = await app.inject({
    method: "POST",
    url: "/channels/AlphaChannel/tx-plan",
    headers: {
      "x-idempotency-key": "idem-plan-2",
    },
    payload: {
      request: {
        requestVersion: 1,
        channel: "0x1111111111111111111111111111111111111111",
        action: 0,
        attributionModeClaim: 2,
        tagger: "0x5555555555555555555555555555555555555555",
        inputsHash: "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
        maxTotalFeeWei: "99",
        deadline: 1_900_000_000,
        chainId: 84532,
        clientRequestId: "plan-client-2",
        policyRevision: "7",
      },
      payload: {
        inputs: [{ targetURI: "https://ets.xyz/plan", tagStrings: ["#alpha"], recordType: "bookmark" }],
      },
    },
  });

  assert.equal(response.statusCode, 409);
  assert.equal(response.json().code, "IDEMPOTENCY_CONFLICT");
  assert.equal(response.json().operationId, "plan-operation-2");

  await app.close();
});

test("tag route returns a 202 sponsored response and passes the idempotency key through", async () => {
  const responseBody: TagResponse = {
    requestId: "tag-request-1",
    operationId: "8d7d41ce-8b0a-445f-a65e-5bb7169b0dc6",
    status: "confirmed",
    txHash: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    channelId: "0x1111111111111111111111111111111111111111",
    taggingRecordIds: ["123"],
    attribution: { mode: "self" },
    sponsor: {
      gasSponsor: "0x6666666666666666666666666666666666666666",
      feeSponsor: "0x1111111111111111111111111111111111111111",
    },
    quote: {
      protocolFee: "12",
      pluginFees: "3",
      totalWei: "15",
      tagCount: 2,
      maxTotalFeeWei: "99",
    },
    payment: { mode: "channel-sponsored" },
    tagger: "0x5555555555555555555555555555555555555555",
    blockNumber: 42,
    finality: {
      status: "confirmed",
      confirmationDepth: 1,
      observedBlockNumber: 42,
    },
    index: { status: "pending" },
  };
  const app = await buildChannelApiApp({
    config: createTestConfig(),
    readinessService: new StubReadinessService(readyReport),
    tagService: new StubTagService(async (_channelRef, _body, requestId, idempotencyKey) => {
      assert.equal(requestId, "request-roundtrip-tag");
      assert.equal(idempotencyKey, "idem-tag-1");
      return {
        statusCode: 202,
        body: {
          ...responseBody,
          requestId,
        },
      };
    }),
  });

  const response = await app.inject({
    method: "POST",
    url: "/channels/AlphaChannel/tag",
    headers: {
      "x-idempotency-key": "idem-tag-1",
      "x-request-id": "request-roundtrip-tag",
    },
    payload: {
      request: {
        requestVersion: 1,
        channel: "0x1111111111111111111111111111111111111111",
        action: 0,
        attributionModeClaim: 2,
        tagger: "0x5555555555555555555555555555555555555555",
        inputsHash: "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
        maxTotalFeeWei: "99",
        deadline: 1_900_000_000,
        chainId: 84532,
        clientRequestId: "tag-client-1",
        policyRevision: "7",
      },
      payload: {
        inputs: [{ targetURI: "https://ets.xyz/tag", tagStrings: ["#alpha", "#beta"], recordType: "bookmark" }],
      },
      auth: {
        requestSignature: "0x1234",
      },
    },
  });

  assert.equal(response.statusCode, 202);
  assert.equal(response.headers["payment-required"], undefined);
  assert.equal(response.json().operationId, responseBody.operationId);
  assert.equal(response.json().requestId, "request-roundtrip-tag");

  await app.close();
});

test("tag route maps SUBMISSION_UNKNOWN to HTTP 202 with the typed error body", async () => {
  const app = await buildChannelApiApp({
    config: createTestConfig(),
    readinessService: new StubReadinessService(readyReport),
    tagService: new StubTagService(async (_channelRef, _body, requestId) => {
      throwChannelApiError({
        code: "SUBMISSION_UNKNOWN",
        requestId,
        operationId: "75fe33bc-8331-48de-96c1-68d09166d85d",
      });
    }),
  });

  const response = await app.inject({
    method: "POST",
    url: "/channels/AlphaChannel/tag",
    headers: {
      "x-idempotency-key": "idem-tag-2",
    },
    payload: {
      request: {
        requestVersion: 1,
        channel: "0x1111111111111111111111111111111111111111",
        action: 0,
        attributionModeClaim: 0,
        tagger: "0x5555555555555555555555555555555555555555",
        inputsHash: "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
        maxTotalFeeWei: "99",
        deadline: 1_900_000_000,
        chainId: 84532,
        clientRequestId: "tag-client-2",
        policyRevision: "7",
      },
      payload: {
        inputs: [{ targetURI: "https://ets.xyz/tag", tagStrings: ["#alpha"], recordType: "bookmark" }],
      },
      auth: {
        requestSignature: "0x1234",
      },
    },
  });

  assert.equal(response.statusCode, 202);
  assert.equal(response.json().code, "SUBMISSION_UNKNOWN");

  await app.close();
});

test("tag route maps IDEMPOTENCY_CONFLICT to HTTP 409", async () => {
  const app = await buildChannelApiApp({
    config: createTestConfig(),
    readinessService: new StubReadinessService(readyReport),
    tagService: new StubTagService(async (_channelRef, _body, requestId) => {
      throwChannelApiError({
        code: "IDEMPOTENCY_CONFLICT",
        requestId,
        operationId: "conflicting-tag-operation",
      });
    }),
  });

  const response = await app.inject({
    method: "POST",
    url: "/channels/AlphaChannel/tag",
    headers: {
      "x-idempotency-key": "idem-tag-conflict",
    },
    payload: {
      request: {
        requestVersion: 1,
        channel: "0x1111111111111111111111111111111111111111",
        action: 0,
        attributionModeClaim: 2,
        tagger: "0x5555555555555555555555555555555555555555",
        inputsHash: "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
        maxTotalFeeWei: "99",
        deadline: 1_900_000_000,
        chainId: 84532,
        clientRequestId: "tag-client-conflict",
        policyRevision: "7",
      },
      payload: {
        inputs: [{ targetURI: "https://ets.xyz/tag", tagStrings: ["#alpha"], recordType: "bookmark" }],
      },
      auth: {
        requestSignature: "0x1234",
      },
    },
  });

  assert.equal(response.statusCode, 409);
  assert.equal(response.json().code, "IDEMPOTENCY_CONFLICT");
  assert.equal(response.json().operationId, "conflicting-tag-operation");

  await app.close();
});

test("idempotency hook maps missing X-Idempotency-Key to BAD_REQUEST on opted-in POST routes", async () => {
  const app = await buildChannelApiApp({
    config: createTestConfig(),
    readinessService: new StubReadinessService(readyReport),
  });

  app.post(
    "/idempotent-test",
    {
      config: {
        channelApi: {
          requireIdempotencyKey: true,
        },
      },
    },
    async (request) => ({ requestId: request.id }),
  );

  const response = await app.inject({
    method: "POST",
    url: "/idempotent-test",
  });

  assert.equal(response.statusCode, 400);
  assert.equal(response.json().code, "BAD_REQUEST");

  await app.close();
});

test("channel capabilities route maps typed channel errors to HTTP status codes", async () => {
  const app = await buildChannelApiApp({
    config: createTestConfig(),
    readinessService: new StubReadinessService(readyReport),
    capabilitiesService: new StubCapabilitiesService(async (_channelRef, requestId) => {
      throwChannelApiError({
        code: "CHANNEL_NOT_FOUND",
        requestId,
      });
    }),
  });

  const response = await app.inject({ method: "GET", url: "/channels/missing/capabilities" });
  assert.equal(response.statusCode, 404);
  assert.equal(response.json().code, "CHANNEL_NOT_FOUND");

  await app.close();
});

test("readyz reflects dependency status in the HTTP code", async () => {
  const app = await buildChannelApiApp({
    config: createTestConfig(),
    readinessService: new StubReadinessService({
      status: "not_ready",
      buildSha: "test-sha",
      chainId: 31337,
      checks: {
        rpc: { status: "error", latencyMs: 0, message: "RPC unavailable" },
        postgres: { status: "ok", latencyMs: 5, schemaVersion: 1, minimumSchemaVersion: 1 },
        redis: { status: "skipped", latencyMs: 0 },
        signers: {
          status: "ok",
          submitter: { status: "ok", latencyMs: 0 },
          treasury: { status: "ok", latencyMs: 0 },
        },
      },
      degraded: { subgraphLagSeconds: null },
    }),
  });

  const response = await app.inject({ method: "GET", url: "/readyz" });
  assert.equal(response.statusCode, 503);
  assert.equal(response.json().status, "not_ready");

  await app.close();
});

test("health alias and metrics endpoint expose Channel API observability surfaces", async () => {
  resetChannelApiMetrics();
  const app = await buildChannelApiApp({
    config: createTestConfig(),
    readinessService: new StubReadinessService(readyReport),
  });

  const healthResponse = await app.inject({ method: "GET", url: "/health" });
  assert.equal(healthResponse.statusCode, 200);
  assert.equal(healthResponse.json().status, "ready");

  const metricsResponse = await app.inject({ method: "GET", url: "/metrics" });
  assert.equal(metricsResponse.statusCode, 200);
  assert.match(metricsResponse.headers["content-type"] ?? "", /text\/plain/);
  assert.match(
    metricsResponse.body,
    /channel_api_requests_total\{route="ready",funding_mode="unknown",attribution_mode="unknown",status="ready"\} 1/,
  );
  assert.match(metricsResponse.body, /channel_api_request_duration_seconds_count\{route="ready",stage="request"\} 1/);

  await app.close();
});

test("request completion logs include structured observability fields", async () => {
  resetChannelApiMetrics();
  const logLines: string[] = [];
  const stream = new Writable({
    write(chunk, _encoding, callback) {
      logLines.push(chunk.toString());
      callback();
    },
  });

  const logger = pino({ level: "info" }, stream);
  const app = await buildChannelApiApp({
    config: createTestConfig(),
    logger,
    readinessService: new StubReadinessService(readyReport),
  });

  const response = await app.inject({ method: "GET", url: "/healthz" });
  assert.equal(response.statusCode, 200);

  await app.close();

  const completionLog = logLines
    .map((line) => JSON.parse(line))
    .find((entry) => entry.msg === "Channel API request completed");

  assert.equal(completionLog?.route, "health");
  assert.equal(completionLog?.action, "health.check");
  assert.equal(completionLog?.status, "ok");
  assert.equal(completionLog?.httpStatus, 200);
  assert.equal(typeof completionLog?.durationMs, "number");
});

test("unhandled 500 logs include method and routerPath for triage", async () => {
  const logLines: string[] = [];
  const stream = new Writable({
    write(chunk, _encoding, callback) {
      logLines.push(chunk.toString());
      callback();
    },
  });

  const logger = pino({ level: "error" }, stream);
  const app = await buildChannelApiApp({
    config: createTestConfig(),
    logger,
    readinessService: new StubReadinessService(readyReport),
  });

  app.get("/boom", async () => {
    throw new Error("boom");
  });

  const response = await app.inject({ method: "GET", url: "/boom" });
  assert.equal(response.statusCode, 500);

  await app.close();

  const errorLog = logLines
    .map((line) => JSON.parse(line))
    .find((entry) => entry.msg === "Unhandled Channel API request error");

  assert.equal(errorLog?.method, "GET");
  assert.equal(errorLog?.routerPath, "/boom");
  assert.equal(errorLog?.err?.type, "Error");
  assert.equal(errorLog?.err?.message, "boom");
});

test("handled GET /operations failures emit a typed 500 envelope and include err on completion logs", async () => {
  const logLines: string[] = [];
  const stream = new Writable({
    write(chunk, _encoding, callback) {
      logLines.push(chunk.toString());
      callback();
    },
  });

  const logger = pino({ level: "error" }, stream);
  const operationRepository: ChannelApiOperationRepository = {
    async assertMinimumSchemaVersion(_minimumVersion?: number) {
      throw new Error("not used");
    },
    async getOperationById(_operationId: string) {
      throw new Error("ledger unavailable");
    },
    async findOperationByTxHash(_txHash: string) {
      return null;
    },
    async findOperationByIdempotency(_channelId: string, _idempotencyKey: string | null | undefined) {
      return null;
    },
    async listOperationsByStatuses(_statuses, _limit?) {
      return [];
    },
    async createOperation(_operation, _options?) {
      throw new Error("not used");
    },
    async createIdempotentOperation(_operation, _options?) {
      throw new Error("not used");
    },
    async listOperationEvents(_operationId: string) {
      return [];
    },
    async transitionOperation(_operationId, _input) {
      throw new Error("not used");
    },
  };
  const app = await buildChannelApiApp({
    config: createTestConfig(),
    logger,
    readinessService: new StubReadinessService(readyReport),
    operationRepository,
  });

  const response = await app.inject({
    method: "GET",
    url: "/operations/failing-operation",
    headers: {
      "x-request-id": "request-operation-log",
    },
  });
  assert.equal(response.statusCode, 500);
  assert.equal(response.json().code, "INTERNAL");
  assert.equal(response.json().requestId, "request-operation-log");

  await app.close();

  const completionLog = logLines
    .map((line) => JSON.parse(line))
    .find((entry) => entry.msg === "Channel API request completed" && entry.requestId === "request-operation-log");

  assert.equal(completionLog?.reason, "INTERNAL");
  assert.equal(completionLog?.route, "operations_get");
  assert.equal(completionLog?.err?.type, "Error");
  assert.equal(completionLog?.err?.message, "ledger unavailable");
});
