import assert from "node:assert/strict";
import test from "node:test";
import { type ChannelCapabilities, throwChannelApiError } from "@ethereum-tag-service/channel-api-types";
import { TimeoutError } from "viem";
import { buildChannelApiApp } from "../app.js";
import { loadChannelApiConfig } from "../config/index.js";
import type { ChannelApiOperationEventRecord, ChannelApiOperationRecord } from "../db/schema.js";
import type { ChannelApiReadinessReport, ChannelApiReadinessService } from "../readiness/service.js";
import type { ChannelApiOperationRepository } from "../repositories/operations.js";
import type { ChannelApiCapabilitiesService } from "../services/capabilities.js";
import { UNKNOWN_GAS_SPONSOR } from "../services/planning/snapshot.js";
import type {
  ChannelApiOperationReconciliationService,
  ReconciliationSweepResult,
} from "../services/reconciliation/service.js";

function createTestConfig() {
  return loadChannelApiConfig({
    CHANNEL_API_ENABLED: "false",
    CHANNEL_API_HOST: "127.0.0.1",
    CHANNEL_API_PORT: "3001",
    CHAIN_ID: "84532",
    COMMIT_SHA: "test-sha",
    NODE_ENV: "test",
  });
}

class StubReadinessService implements ChannelApiReadinessService {
  constructor(private readonly report: ChannelApiReadinessReport) {}

  async check(): Promise<ChannelApiReadinessReport> {
    return this.report;
  }
}

class StubCapabilitiesService implements ChannelApiCapabilitiesService {
  async getCapabilities(): Promise<ChannelCapabilities> {
    throw new Error("not used");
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

class StubOperationRepository implements ChannelApiOperationRepository {
  constructor(
    private readonly operation: ChannelApiOperationRecord | null,
    private readonly events: ChannelApiOperationEventRecord[] = [],
  ) {}

  async assertMinimumSchemaVersion() {
    return {
      schemaName: "channel_api",
      schemaVersion: 1,
      updatedAt: new Date(),
    };
  }

  async getOperationById(operationId: string) {
    if (!this.operation || this.operation.id !== operationId) {
      return null;
    }

    return this.operation;
  }

  async findOperationByTxHash(_txHash: string) {
    return null;
  }

  async findOperationByIdempotency(_channelId: string, _idempotencyKey: string | null | undefined) {
    return null;
  }

  async listOperationsByStatuses() {
    return [];
  }

  async createOperation() {
    throw new Error("not used");
  }

  async createIdempotentOperation() {
    throw new Error("not used");
  }

  async listOperationEvents() {
    return this.events;
  }

  async transitionOperation() {
    throw new Error("not used");
  }
}

class StubReconciliationService implements ChannelApiOperationReconciliationService {
  constructor(
    private readonly responder: (
      operationId: string,
      body: unknown,
      requestId: string,
      idempotencyKey: string,
    ) => Promise<ChannelApiOperationRecord> | ChannelApiOperationRecord,
  ) {}

  async attestOperation(
    operationId: string,
    body: unknown,
    requestId: string,
    idempotencyKey: string,
  ): Promise<ChannelApiOperationRecord> {
    return this.responder(operationId, body, requestId, idempotencyKey);
  }

  async start(): Promise<void> {}

  async close(): Promise<void> {}

  async runOnce(): Promise<ReconciliationSweepResult> {
    return {
      observed: 0,
      confirmed: 0,
      finalized: 0,
      completed: 0,
      expired: 0,
      reorged: 0,
      failed: 0,
      stuck: 0,
    };
  }
}

const readyReport: ChannelApiReadinessReport = {
  status: "ready",
  buildSha: "test-sha",
  chainId: 84532,
  checks: {
    rpc: { status: "ok", latencyMs: 1, chainId: 84532 },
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

test("GET /operations/:operationId returns the current durable operation state", async () => {
  const app = await buildChannelApiApp({
    config: createTestConfig(),
    readinessService: new StubReadinessService(readyReport),
    capabilitiesService: new StubCapabilitiesService(),
    operationRepository: new StubOperationRepository(
      {
        id: "operation-1",
        kind: "tx-plan",
        channelId: "0x1111111111111111111111111111111111111111",
        fundingMode: "router",
        attributionMode: "self",
        gasSponsor: UNKNOWN_GAS_SPONSOR,
        feeSponsor: "0x3333333333333333333333333333333333333333",
        settlementPayer: "0x4444444444444444444444444444444444444444",
        status: "confirmed",
        finalityStatus: "confirmed",
        idempotencyKey: "idem-1",
        requestHash: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        bodyHash: "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
        txHash: "0x12121212",
        observedBlockNumber: "100",
        policyRevision: "7",
        maxTotalFeeWei: "15",
        quotedTotalFeeWei: "14",
        maxUsdcIn: "300",
        errorCode: null,
        createdAt: new Date("2026-04-30T18:00:00.000Z"),
        updatedAt: new Date("2026-04-30T18:05:00.000Z"),
        terminalAt: null,
      },
      [
        {
          operationId: "operation-1",
          fromState: null,
          toState: "planned",
          source: "tx-plan.planned",
          detailJson: {
            requestId: "request-plan-1",
            quoteExpiresAt: "2026-04-30T18:41:00.000Z",
            planExpiresAt: "2026-04-30T18:45:00.000Z",
            quote: {
              protocolFeeWei: "12",
              pluginFeeWei: "2",
              totalFeeWei: "14",
              tagCount: 1,
              recordCount: 1,
            },
            router: {
              address: "0x2222222222222222222222222222222222222222",
              usdc: "0x3333333333333333333333333333333333333333",
              weth: "0x4200000000000000000000000000000000000006",
              swapPathHash: "0xdddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd",
            },
            payerIntent: {
              payer: "0x5555555555555555555555555555555555555555",
              nonce: "4",
            },
            usdcAuthorization: {
              validAfter: 1_746_038_400,
              validBefore: 1_900_000_300,
              nonce: "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee",
            },
          },
          createdAt: new Date("2026-04-30T18:00:00.000Z"),
        },
      ],
    ),
    operationReadClient: {
      async getBlockNumber() {
        return 103n;
      },
    },
  });

  const response = await app.inject({ method: "GET", url: "/operations/operation-1" });
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json(), {
    operationId: "operation-1",
    kind: "tx-plan",
    fundingMode: "router",
    attributionMode: "self",
    channelId: "0x1111111111111111111111111111111111111111",
    requestHash: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    status: "confirmed",
    finality: {
      status: "confirmed",
      confirmationDepth: 4,
      observedBlockNumber: 100,
    },
    txHash: "0x12121212",
    requestId: "request-plan-1",
    sponsor: {
      feeSponsor: "0x3333333333333333333333333333333333333333",
      settlementPayer: "0x4444444444444444444444444444444444444444",
    },
    quote: {
      maxTotalFeeWei: "15",
      quotedTotalFeeWei: "14",
      maxUsdcIn: "300",
    },
    policyRevision: "7",
    createdAt: "2026-04-30T18:00:00.000Z",
    updatedAt: "2026-04-30T18:05:00.000Z",
    expiresAt: "2026-04-30T18:45:00.000Z",
  });

  await app.close();
});

test("GET /operations/:operationId returns 404 for unknown operations", async () => {
  const app = await buildChannelApiApp({
    config: createTestConfig(),
    readinessService: new StubReadinessService(readyReport),
    capabilitiesService: new StubCapabilitiesService(),
    operationRepository: new StubOperationRepository(null),
  });

  const response = await app.inject({ method: "GET", url: "/operations/missing" });
  assert.equal(response.statusCode, 404);
  assert.equal(response.json().code, "OPERATION_NOT_FOUND");

  await app.close();
});

test("GET /operations/:operationId maps unexpected repository failures to INTERNAL", async () => {
  class ThrowingOperationRepository extends StubOperationRepository {
    override async getOperationById(_operationId: string) {
      throw new Error("ledger unavailable");
    }
  }

  const app = await buildChannelApiApp({
    config: createTestConfig(),
    readinessService: new StubReadinessService(readyReport),
    capabilitiesService: new StubCapabilitiesService(),
    operationRepository: new ThrowingOperationRepository(null),
  });

  const response = await app.inject({
    method: "GET",
    url: "/operations/failing-operation",
    headers: {
      "x-request-id": "request-operation-internal",
    },
  });

  assert.equal(response.statusCode, 500);
  assert.equal(response.json().code, "INTERNAL");
  assert.equal(response.json().requestId, "request-operation-internal");

  await app.close();
});

test("GET /operations/:operationId maps RPC-style failures to UPSTREAM_UNAVAILABLE", async () => {
  class ThrowingOperationRepository extends StubOperationRepository {
    override async getOperationById(_operationId: string) {
      throw new TimeoutError({
        body: { method: "eth_call" },
        url: "http://127.0.0.1:8545",
      });
    }
  }

  const app = await buildChannelApiApp({
    config: createTestConfig(),
    readinessService: new StubReadinessService(readyReport),
    capabilitiesService: new StubCapabilitiesService(),
    operationRepository: new ThrowingOperationRepository(null),
  });

  const response = await app.inject({
    method: "GET",
    url: "/operations/failing-rpc-operation",
    headers: {
      "x-request-id": "request-operation-upstream",
    },
  });

  assert.equal(response.statusCode, 503);
  assert.equal(response.json().code, "UPSTREAM_UNAVAILABLE");
  assert.equal(response.json().requestId, "request-operation-upstream");
  assert.equal(response.json().reason?.dependency, "rpc");

  await app.close();
});

test("POST /operations/:operationId/attest returns the linked router operation and passes the idempotency key through", async () => {
  const operation = {
    id: "operation-2",
    kind: "tx-plan",
    channelId: "0x1111111111111111111111111111111111111111",
    fundingMode: "router",
    attributionMode: "self",
    gasSponsor: "0x2222222222222222222222222222222222222222",
    feeSponsor: "0x3333333333333333333333333333333333333333",
    settlementPayer: "0x4444444444444444444444444444444444444444",
    status: "external_submitted",
    finalityStatus: "pending",
    idempotencyKey: "idem-attest-1",
    requestHash: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    bodyHash: "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    txHash: "0x12121212",
    observedBlockNumber: "100",
    policyRevision: "7",
    maxTotalFeeWei: "15",
    quotedTotalFeeWei: "14",
    maxUsdcIn: "300",
    errorCode: null,
    createdAt: new Date("2026-04-30T18:00:00.000Z"),
    updatedAt: new Date("2026-04-30T18:05:00.000Z"),
    terminalAt: null,
  } satisfies ChannelApiOperationRecord;

  const app = await buildChannelApiApp({
    config: createTestConfig(),
    readinessService: new StubReadinessService(readyReport),
    capabilitiesService: new StubCapabilitiesService(),
    operationRepository: new StubOperationRepository(operation, [
      {
        operationId: "operation-2",
        fromState: null,
        toState: "planned",
        source: "tx-plan.planned",
        detailJson: {
          requestId: "request-plan-2",
          quoteExpiresAt: "2026-04-30T18:41:00.000Z",
          planExpiresAt: "2026-04-30T18:45:00.000Z",
          quote: {
            protocolFeeWei: "12",
            pluginFeeWei: "2",
            totalFeeWei: "14",
            tagCount: 1,
            recordCount: 1,
          },
          router: {
            address: "0x2222222222222222222222222222222222222222",
            usdc: "0x3333333333333333333333333333333333333333",
            weth: "0x4200000000000000000000000000000000000006",
            swapPathHash: "0xdddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd",
          },
          payerIntent: {
            payer: "0x5555555555555555555555555555555555555555",
            nonce: "4",
          },
          usdcAuthorization: {
            validAfter: 1_746_038_400,
            validBefore: 1_900_000_300,
            nonce: "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee",
          },
        },
        createdAt: new Date("2026-04-30T18:00:00.000Z"),
      },
    ]),
    reconciliationService: new StubReconciliationService(async (operationId, body, requestId, idempotencyKey) => {
      assert.equal(operationId, "operation-2");
      assert.deepEqual(body, {
        txHash: "0x12121212",
      });
      assert.equal(requestId, "request-attest-1");
      assert.equal(idempotencyKey, "idem-attest-1");
      return operation;
    }),
    operationReadClient: {
      async getBlockNumber() {
        return 103n;
      },
    },
  });

  const response = await app.inject({
    method: "POST",
    url: "/operations/operation-2/attest",
    headers: {
      "x-idempotency-key": "idem-attest-1",
      "x-request-id": "request-attest-1",
    },
    payload: {
      txHash: "0x12121212",
    },
  });

  assert.equal(response.statusCode, 200);
  assert.equal(response.json().status, "external_submitted");
  assert.equal(response.json().txHash, "0x12121212");
  assert.equal(response.json().requestId, "request-plan-2");

  await app.close();
});

test("POST /operations/:operationId/attest maps typed attestation mismatches to HTTP 409", async () => {
  const app = await buildChannelApiApp({
    config: createTestConfig(),
    readinessService: new StubReadinessService(readyReport),
    capabilitiesService: new StubCapabilitiesService(),
    reconciliationService: new StubReconciliationService(async (_operationId, _body, requestId) => {
      throwChannelApiError({
        code: "ATTESTATION_MISMATCH",
        requestId,
        operationId: "operation-3",
      });
    }),
  });

  const response = await app.inject({
    method: "POST",
    url: "/operations/operation-3/attest",
    headers: {
      "x-idempotency-key": "idem-attest-2",
    },
    payload: {
      txHash: "0x34343434",
    },
  });

  assert.equal(response.statusCode, 409);
  assert.equal(response.json().code, "ATTESTATION_MISMATCH");
  assert.equal(response.json().operationId, "operation-3");

  await app.close();
});
