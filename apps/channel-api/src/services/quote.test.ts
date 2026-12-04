import assert from "node:assert/strict";
import test from "node:test";
import {
  hashAuthorizedTagRequest,
  hashExtendedTagExecutionPayload,
  normalizeClientRequestId,
} from "@ethereum-tag-service/channel-api-types";
import { toFunctionSelector } from "viem";
import { loadChannelApiConfig } from "../config/index.js";
import type { ChannelApiCapabilitiesService } from "./capabilities.js";
import { DefaultChannelApiQuoteService } from "./quote.js";

function createTestConfig() {
  return loadChannelApiConfig({
    CHAIN_ID: "84532",
    CHANNEL_API_ENV: "staging",
    CHANNEL_API_RPC_URL: "http://127.0.0.1:8545",
    NODE_ENV: "test",
  });
}

class StubCapabilitiesService implements ChannelApiCapabilitiesService {
  async getCapabilities() {
    return {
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
          channelEthBalanceWei: "1",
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
        spendCapPerWindowWei: "10",
        windowSec: 60,
        spentInWindowWei: "0",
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
  }

  async listChannels() {
    return {
      channels: [],
      total: 0,
      _meta: { readBlockNumber: 0, limit: 25, nextCursor: null },
    };
  }

  invalidateChannel(): void {}

  async close(): Promise<void> {}
}

test("canonicalizes quote requests and returns the shared preview response", async () => {
  let capturedRequest: Record<string, unknown> | undefined;
  let capturedPayload: Record<string, unknown> | undefined;

  const service = new DefaultChannelApiQuoteService({
    config: createTestConfig(),
    capabilitiesService: new StubCapabilitiesService(),
    publicClient: {
      async readContract(parameters) {
        const [request, payload] = parameters.args as [Record<string, unknown>, Record<string, unknown>];
        capturedRequest = request;
        capturedPayload = payload;

        return {
          protocolFeeWei: 12n,
          pluginFeeWei: 3n,
          totalFeeWei: 15n,
          recordCount: 2,
          totalTags: 3,
          maxTagsPerRecordSeen: 2,
        };
      },
    },
    now: () => Date.parse("2026-04-30T18:40:00.000Z"),
  });

  const body = {
    request: {
      requestVersion: 1,
      channel: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      action: 0,
      attributionModeClaim: 2,
      tagger: "0x5555555555555555555555555555555555555555",
      inputsHash: "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
      maxTotalFeeWei: "99",
      deadline: 1_900_000_000,
      chainId: 1,
      clientRequestId: "quote-client-1",
      policyRevision: "0",
    },
    payload: {
      inputs: [
        {
          targetURI: "https://ets.xyz/articles/quote-alpha",
          tagStrings: ["#alpha", "#beta"],
          recordType: "bookmark",
          targetDataVersion: 0,
          targetData: "0x",
        },
        {
          targetURI: "https://ets.xyz/articles/quote-beta",
          tagStrings: ["#gamma"],
          recordType: "bookmark",
          targetDataVersion: 0,
          targetData: "0x",
        },
      ],
    },
  };

  const response = await service.getQuote("AlphaChannel", body, "request-quote-1");

  const expectedRequest = {
    ...body.request,
    channel: "0x1111111111111111111111111111111111111111",
    chainId: 84532,
    clientRequestId: normalizeClientRequestId(body.request.clientRequestId),
    inputsHash: hashExtendedTagExecutionPayload(body.payload),
    policyRevision: "7",
  };

  assert.deepEqual(capturedRequest, expectedRequest);
  assert.deepEqual(capturedPayload, body.payload);
  assert.deepEqual(response, {
    requestId: "request-quote-1",
    channelId: "0x1111111111111111111111111111111111111111",
    requestHash: hashAuthorizedTagRequest(expectedRequest),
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
  });
});

test("surfaces invalid quote bodies as BAD_REQUEST", async () => {
  const service = new DefaultChannelApiQuoteService({
    config: createTestConfig(),
    capabilitiesService: new StubCapabilitiesService(),
    publicClient: {
      async readContract() {
        throw new Error("should not be called");
      },
    },
  });

  await assert.rejects(
    async () => service.getQuote("AlphaChannel", { nope: true }, "request-quote-400"),
    (error: unknown) => {
      assert.equal(error instanceof Error ? error.name : "", "ChannelApiErrorException");
      assert.equal((error as { channelApiError?: { code?: string } }).channelApiError?.code, "BAD_REQUEST");
      return true;
    },
  );
});

test("passes through typed contract errors for quote failures", async () => {
  const service = new DefaultChannelApiQuoteService({
    config: createTestConfig(),
    capabilitiesService: new StubCapabilitiesService(),
    publicClient: {
      async readContract() {
        throw { data: toFunctionSelector("RequestExpired(uint256,uint256)") };
      },
    },
  });

  await assert.rejects(
    async () =>
      service.getQuote(
        "AlphaChannel",
        {
          request: {
            requestVersion: 1,
            channel: "0x1111111111111111111111111111111111111111",
            action: 0,
            attributionModeClaim: 2,
            tagger: "0x5555555555555555555555555555555555555555",
            inputsHash: "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
            maxTotalFeeWei: "99",
            deadline: 1,
            chainId: 84532,
            clientRequestId: "quote-client-2",
            policyRevision: "0",
          },
          payload: {
            inputs: [
              {
                targetURI: "https://ets.xyz/failure",
                tagStrings: ["#alpha"],
                recordType: "bookmark",
                targetDataVersion: 0,
                targetData: "0x",
              },
            ],
          },
        },
        "request-quote-expired",
      ),
    (error: unknown) => {
      assert.equal(error instanceof Error ? error.name : "", "ChannelApiErrorException");
      assert.equal((error as { channelApiError?: { code?: string } }).channelApiError?.code, "SIGNATURE_EXPIRED");
      return true;
    },
  );
});

test("maps unmapped quote upstream failures to UPSTREAM_UNAVAILABLE", async () => {
  const service = new DefaultChannelApiQuoteService({
    config: createTestConfig(),
    capabilitiesService: new StubCapabilitiesService(),
    publicClient: {
      async readContract() {
        throw new Error("rpc connection dropped");
      },
    },
  });

  await assert.rejects(
    async () =>
      service.getQuote(
        "AlphaChannel",
        {
          request: {
            requestVersion: 1,
            channel: "0x1111111111111111111111111111111111111111",
            action: 0,
            attributionModeClaim: 2,
            tagger: "0x5555555555555555555555555555555555555555",
            inputsHash: "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
            maxTotalFeeWei: "99",
            deadline: 1,
            chainId: 84532,
            clientRequestId: "quote-client-3",
            policyRevision: "0",
          },
          payload: {
            inputs: [
              {
                targetURI: "https://ets.xyz/upstream",
                tagStrings: ["#alpha"],
                recordType: "bookmark",
                targetDataVersion: 0,
                targetData: "0x",
              },
            ],
          },
        },
        "request-quote-upstream",
      ),
    (error: unknown) => {
      assert.equal(error instanceof Error ? error.name : "", "ChannelApiErrorException");
      assert.equal((error as { channelApiError?: { code?: string } }).channelApiError?.code, "UPSTREAM_UNAVAILABLE");
      return true;
    },
  );
});

test("rejects target-data violations before any quote read", async () => {
  let quoteCalled = false;
  const service = new DefaultChannelApiQuoteService({
    config: createTestConfig(),
    capabilitiesService: new StubCapabilitiesService(),
    publicClient: {
      async readContract() {
        quoteCalled = true;
        throw new Error("should not be called");
      },
    },
  });

  await assert.rejects(
    async () =>
      service.getQuote(
        "AlphaChannel",
        {
          request: {
            requestVersion: 1,
            channel: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
            action: 0,
            attributionModeClaim: 2,
            tagger: "0x5555555555555555555555555555555555555555",
            inputsHash: "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
            maxTotalFeeWei: "99",
            deadline: 1_900_000_000,
            chainId: 1,
            clientRequestId: "quote-td-client",
            policyRevision: "0",
          },
          payload: {
            inputs: [
              {
                targetURI: "https://ets.xyz/articles/quote-td",
                tagStrings: ["#alpha"],
                recordType: "bookmark",
                // Non-empty version-1 envelope is required to carry bytes
                // (spec §3.2): empty bytes under a nonzero version violate it.
                targetDataVersion: 1,
                targetData: "0x",
              },
            ],
          },
        },
        "request-quote-td",
      ),
    (error: unknown) => {
      const channelApiError = (error as { channelApiError?: { code?: string; reason?: Record<string, unknown> } })
        .channelApiError;
      assert.equal(channelApiError?.code, "BAD_REQUEST");
      const violations = channelApiError?.reason?.violations as Array<{ error: string }>;
      assert.equal(violations?.[0]?.error, "InvalidTargetDataEnvelope");
      return true;
    },
  );
  assert.equal(quoteCalled, false);
});
