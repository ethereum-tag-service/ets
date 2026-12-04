import assert from "node:assert/strict";
import test from "node:test";
import type { TxPlanResponse } from "@ethereum-tag-service/channel-api-types";
import { buildChannelApiApp } from "./app.js";
import { type ChannelApiConfig, loadChannelApiConfig } from "./config/index.js";
import type { ChannelApiOperationRecord } from "./db/schema.js";
import type { ChannelApiReadinessReport, ChannelApiReadinessService } from "./readiness/service.js";
import type { ChannelApiTxPlanService } from "./services/planning/tx-plan.js";
import type {
  ChannelApiOperationReconciliationService,
  ReconciliationSweepResult,
} from "./services/reconciliation/service.js";
import type { ChannelApiTagService, ChannelApiTagServiceResult } from "./services/tag.js";

function createTestConfig(): ChannelApiConfig {
  return loadChannelApiConfig({
    CHANNEL_API_ENABLED: "false",
    CHANNEL_API_HOST: "127.0.0.1",
    CHANNEL_API_PORT: "3001",
    CHAIN_ID: "31337",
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

class StubTxPlanService implements ChannelApiTxPlanService {
  calls = 0;

  async createPlan(): Promise<TxPlanResponse> {
    this.calls += 1;
    throw new Error("tx-plan service should not be called when the idempotency key is missing");
  }
}

class StubTagService implements ChannelApiTagService {
  calls = 0;

  async submitTag(): Promise<ChannelApiTagServiceResult> {
    this.calls += 1;
    throw new Error("tag service should not be called when the idempotency key is missing");
  }
}

class StubReconciliationService implements ChannelApiOperationReconciliationService {
  calls = 0;

  async attestOperation(): Promise<ChannelApiOperationRecord> {
    this.calls += 1;
    throw new Error("attestation should not run when the idempotency key is missing");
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

function createTxPlanPayload() {
  return {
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
      clientRequestId: "plan-client-missing-idem",
      policyRevision: "7",
    },
    payload: {
      inputs: [{ targetURI: "https://ets.xyz/plan", tagStrings: ["#alpha"], recordType: "bookmark" }],
    },
  };
}

function createTagPayload() {
  return {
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
      clientRequestId: "tag-client-missing-idem",
      policyRevision: "7",
    },
    payload: {
      inputs: [{ targetURI: "https://ets.xyz/tag", tagStrings: ["#alpha"], recordType: "bookmark" }],
    },
    auth: {
      requestSignature: "0x1234",
    },
  };
}

test("POST /channels/:channelRef/tx-plan requires X-Idempotency-Key", async () => {
  const txPlanService = new StubTxPlanService();
  const app = await buildChannelApiApp({
    config: createTestConfig(),
    readinessService: new StubReadinessService(readyReport),
    txPlanService,
  });

  const response = await app.inject({
    method: "POST",
    url: "/channels/AlphaChannel/tx-plan",
    payload: createTxPlanPayload(),
  });

  assert.equal(response.statusCode, 400);
  assert.equal((response.json() as { code: string }).code, "BAD_REQUEST");
  assert.equal(txPlanService.calls, 0);

  await app.close();
});

test("POST /channels/:channelRef/tag requires X-Idempotency-Key", async () => {
  const tagService = new StubTagService();
  const app = await buildChannelApiApp({
    config: createTestConfig(),
    readinessService: new StubReadinessService(readyReport),
    tagService,
  });

  const response = await app.inject({
    method: "POST",
    url: "/channels/AlphaChannel/tag",
    payload: createTagPayload(),
  });

  assert.equal(response.statusCode, 400);
  assert.equal((response.json() as { code: string }).code, "BAD_REQUEST");
  assert.equal(tagService.calls, 0);

  await app.close();
});

test("POST /operations/:operationId/attest requires X-Idempotency-Key", async () => {
  const reconciliationService = new StubReconciliationService();
  const app = await buildChannelApiApp({
    config: createTestConfig(),
    readinessService: new StubReadinessService(readyReport),
    reconciliationService,
  });

  const response = await app.inject({
    method: "POST",
    url: "/operations/operation-1/attest",
    payload: {
      txHash: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    },
  });

  assert.equal(response.statusCode, 400);
  assert.equal((response.json() as { code: string }).code, "BAD_REQUEST");
  assert.equal(reconciliationService.calls, 0);

  await app.close();
});
