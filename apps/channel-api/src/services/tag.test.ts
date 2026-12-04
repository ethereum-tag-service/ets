import assert from "node:assert/strict";
import test from "node:test";
import {
  hashExtendedTagExecutionPayload,
  toAuthorizedTagRequestTypedData,
} from "@ethereum-tag-service/channel-api-types";
import { ETSChannelABI } from "@ethereum-tag-service/contracts/abis";
import { type Hex, RpcRequestError, TimeoutError, decodeFunctionData, parseTransaction, stringToHex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { loadChannelApiConfig } from "../config/index.js";
import type { ChannelApiOperationRecord } from "../db/schema.js";
import { getStatusCodeForChannelApiError } from "../http/errors.js";
import { resetChannelApiMetrics } from "../observability/metrics.js";
import type {
  ChannelApiOperationRepository,
  CreateOperationOptions,
  IdempotentOperationResult,
  TransitionOperationInput,
} from "../repositories/operations.js";
import { IdempotencyConflictError } from "../repositories/operations.js";
import type { ChannelApiCapabilitiesService } from "./capabilities.js";
import { DefaultChannelApiTagService } from "./tag.js";

const TAGGER_KEY = "0x59c6995e998f97a5a0044966f094538dbf0f4ab25f52e36f5f2b7c2c8a5a9f16";
const SUBMITTER_KEY = "0x8b3a350cf5c34c9194ca3a545d04f35c2f5edb8ce9fe5d84e28790d4f0ff6d36";

function createConfig() {
  return loadChannelApiConfig({
    CHAIN_ID: "84532",
    CHANNEL_API_ENV: "staging",
    CHANNEL_API_RPC_URL: "http://127.0.0.1:8545",
    NODE_ENV: "test",
  });
}

function createCapabilities(policyRevision = "7") {
  return {
    channelId: "0x1111111111111111111111111111111111111111",
    channelName: "AlphaChannel",
    apiEnabled: true,
    policyRevision,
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
        channelEthBalanceWei: "1000",
      },
    },
    attribution: {
      accepted: ["self"] as const,
      provenanceTier: "self-only" as const,
    },
    limits: {
      maxRecordsPerRequest: 3,
      maxTagsPerRecord: 5,
      maxTagsPerRequest: 10,
    },
    risk: {
      maxFeePerRequestWei: "500",
      spendCapPerWindowWei: "1000",
      windowSec: 60,
      spentInWindowWei: "0",
    },
    finality: {
      confirmationDepth: 6,
    },
    onchain: {
      policyPlugin: "0x4444444444444444444444444444444444444444",
      pluginVersion: "1.0.0",
      readBlockNumber: 100,
    },
  };
}

class StubCapabilitiesService implements ChannelApiCapabilitiesService {
  constructor(private readonly capabilities = createCapabilities()) {}

  async getCapabilities() {
    return this.capabilities;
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
  readonly transitions: TransitionOperationInput[] = [];
  readonly createdOperation: ChannelApiOperationRecord;

  constructor(
    operationId = "4d747c5a-a5f4-4a8f-8b89-6a255674cd95",
    private readonly created = true,
    initialOperation: Partial<ChannelApiOperationRecord> = {},
  ) {
    this.createdOperation = { ...createOperationRecord(operationId), ...initialOperation };
  }

  async assertMinimumSchemaVersion() {
    throw new Error("not used");
  }

  async getOperationById() {
    return null;
  }

  async findOperationByIdempotency() {
    return null;
  }

  async createOperation() {
    throw new Error("not used");
  }

  async createIdempotentOperation(
    operation: ChannelApiOperationRecord,
    _options?: CreateOperationOptions,
  ): Promise<IdempotentOperationResult> {
    this.createdOperation.requestHash = operation.requestHash;
    this.createdOperation.bodyHash = operation.bodyHash;
    this.createdOperation.policyRevision = operation.policyRevision;
    this.createdOperation.maxTotalFeeWei = operation.maxTotalFeeWei;
    this.createdOperation.quotedTotalFeeWei = operation.quotedTotalFeeWei;
    this.createdOperation.attributionMode = operation.attributionMode;
    this.createdOperation.gasSponsor = operation.gasSponsor;
    this.createdOperation.feeSponsor = operation.feeSponsor;
    return { operation: this.createdOperation, created: this.created };
  }

  async listOperationEvents() {
    return [];
  }

  async transitionOperation(_operationId: string, input: TransitionOperationInput) {
    this.transitions.push(input);
    this.createdOperation.status = input.toStatus;
    if (input.txHash !== undefined) this.createdOperation.txHash = input.txHash;
    if (input.observedBlockNumber !== undefined) this.createdOperation.observedBlockNumber = input.observedBlockNumber;
    if (input.errorCode !== undefined) this.createdOperation.errorCode = input.errorCode;
    return this.createdOperation;
  }
}

class ReplayableStubOperationRepository extends StubOperationRepository {
  private createCalls = 0;

  override async createIdempotentOperation(
    operation: ChannelApiOperationRecord,
    options?: CreateOperationOptions,
  ): Promise<IdempotentOperationResult> {
    await super.createIdempotentOperation(operation, options);
    const created = this.createCalls === 0;
    this.createCalls += 1;
    return { operation: this.createdOperation, created };
  }
}

function createOperationRecord(id: string): ChannelApiOperationRecord {
  return {
    id,
    kind: "tag",
    channelId: "0x1111111111111111111111111111111111111111",
    fundingMode: "channel-sponsored",
    attributionMode: "self",
    gasSponsor: "0x9999999999999999999999999999999999999999",
    feeSponsor: "0x1111111111111111111111111111111111111111",
    settlementPayer: null,
    status: "received",
    finalityStatus: "pending",
    idempotencyKey: "idem-1",
    requestHash: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    bodyHash: "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    txHash: null,
    observedBlockNumber: null,
    policyRevision: "7",
    maxTotalFeeWei: "99",
    quotedTotalFeeWei: "15",
    maxUsdcIn: null,
    errorCode: null,
    createdAt: new Date("2026-05-01T00:00:00.000Z"),
    updatedAt: new Date("2026-05-01T00:00:00.000Z"),
    terminalAt: null,
  };
}

function createSignedBody(policyRevision = "7", payloadOverride?: { inputs: Record<string, unknown>[] }) {
  const tagger = privateKeyToAccount(TAGGER_KEY);
  const payload = (payloadOverride ?? {
    inputs: [
      {
        targetURI: "https://ets.xyz/tag-service-test",
        tagStrings: ["#alpha"],
        recordType: "bookmark",
        targetDataVersion: 0,
        targetData: "0x",
      },
    ],
  }) as Parameters<typeof hashExtendedTagExecutionPayload>[0];
  const request = {
    requestVersion: 1 as const,
    channel: "0x1111111111111111111111111111111111111111",
    action: 0 as const,
    attributionModeClaim: 2 as const,
    tagger: tagger.address,
    inputsHash: hashExtendedTagExecutionPayload(payload),
    maxTotalFeeWei: "99",
    deadline: 1_900_000_000,
    chainId: 84532,
    clientRequestId: "tag-service-client",
    policyRevision,
  };
  const body = {
    request,
    payload,
    auth: {
      requestSignature: "" as `0x${string}`,
    },
  };

  return {
    body,
    async sign() {
      return {
        ...body,
        auth: {
          requestSignature: await tagger.signTypedData(toAuthorizedTagRequestTypedData(request)),
        },
      };
    },
    tagger,
  };
}

function createPublicClientStub(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    async readContract() {
      return {
        protocolFeeWei: 12n,
        pluginFeeWei: 3n,
        totalFeeWei: 15n,
        totalTags: 1,
      };
    },
    async getBlock() {
      return { timestamp: 1_800_000_000n };
    },
    async multicall() {
      return [
        { status: "success", result: false },
        { status: "success", result: false },
        { status: "success", result: false },
        { status: "success", result: 0n },
        { status: "success", result: 0n },
      ];
    },
    async estimateContractGas() {
      return 21_000n;
    },
    async estimateFeesPerGas() {
      return { maxFeePerGas: 2n, maxPriorityFeePerGas: 1n };
    },
    async getTransactionCount() {
      return 7;
    },
    async sendRawTransaction() {
      return "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    },
    async waitForTransactionReceipt() {
      return {
        blockHash: "0xcccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
        blockNumber: 100n,
        logs: [],
        status: "success",
      };
    },
    async getTransactionReceipt() {
      return {
        blockHash: "0xcccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
        blockNumber: 100n,
        logs: [],
        status: "success",
      };
    },
    async getBlockNumber() {
      return 105n;
    },
    ...overrides,
  };
}

function createSubmitterSigner() {
  const submitter = privateKeyToAccount(SUBMITTER_KEY);
  return {
    identity: "submitter" as const,
    kind: "hex" as const,
    async getAddress() {
      return submitter.address;
    },
    async signTransaction(transaction: Parameters<typeof submitter.signTransaction>[0]) {
      return submitter.signTransaction(transaction);
    },
    async signTypedData(typedData: Parameters<typeof submitter.signTypedData>[0]) {
      return submitter.signTypedData(typedData);
    },
  };
}

test("fast-rejects stale policy revisions before quoting", async () => {
  let quoteCalled = false;
  const { sign } = createSignedBody("7");
  const body = await sign();
  const service = new DefaultChannelApiTagService({
    config: createConfig(),
    capabilitiesService: new StubCapabilitiesService(createCapabilities("8")),
    operationRepository: new StubOperationRepository(),
    publicClient: createPublicClientStub({
      async readContract() {
        quoteCalled = true;
        throw new Error("should not be called");
      },
    }) as never,
    submitterSigner: createSubmitterSigner(),
  });

  await assert.rejects(
    async () => service.submitTag("AlphaChannel", body, "request-stale", "idem-stale"),
    (error: unknown) => {
      assert.equal((error as { channelApiError?: { code?: string } }).channelApiError?.code, "STALE_PLAN");
      return true;
    },
  );
  assert.equal(quoteCalled, false);
});

test("persists submission_unknown when raw submission is ambiguous", async () => {
  resetChannelApiMetrics();
  const repository = new StubOperationRepository("bfb85fdf-c683-4cc7-a363-f594f59dc664");
  const { sign } = createSignedBody();
  const body = await sign();
  const service = new DefaultChannelApiTagService({
    config: createConfig(),
    capabilitiesService: new StubCapabilitiesService(),
    operationRepository: repository,
    publicClient: createPublicClientStub({
      async sendRawTransaction() {
        throw new TimeoutError({
          body: { method: "eth_sendRawTransaction" },
          url: "http://127.0.0.1:8545",
        });
      },
    }) as never,
    submitterSigner: createSubmitterSigner(),
  });

  await assert.rejects(
    async () => service.submitTag("AlphaChannel", body, "request-unknown", "idem-unknown"),
    (error: unknown) => {
      const channelApiError = (error as { channelApiError?: { code?: string; operationId?: string } }).channelApiError;
      assert.equal(channelApiError?.code, "SUBMISSION_UNKNOWN");
      assert.equal(channelApiError?.operationId, repository.createdOperation.id);
      return true;
    },
  );

  assert.deepEqual(
    repository.transitions.map((transition) => transition.toStatus),
    ["authorized", "submission_unknown"],
  );
});

test("maps idempotency conflicts to IDEMPOTENCY_CONFLICT", async () => {
  class ConflictOperationRepository extends StubOperationRepository {
    override async createIdempotentOperation(
      _operation: ChannelApiOperationRecord,
      _options?: CreateOperationOptions,
    ): Promise<IdempotentOperationResult> {
      throw new IdempotencyConflictError("operation-conflict", "idem-conflict");
    }
  }

  const repository = new ConflictOperationRepository();
  const { sign } = createSignedBody();
  const body = await sign();
  const service = new DefaultChannelApiTagService({
    config: createConfig(),
    capabilitiesService: new StubCapabilitiesService(),
    operationRepository: repository,
    publicClient: createPublicClientStub() as never,
    submitterSigner: createSubmitterSigner(),
  });

  await assert.rejects(
    async () => service.submitTag("AlphaChannel", body, "request-idem-conflict", "idem-conflict"),
    (error: unknown) => {
      const channelApiError = (error as { channelApiError?: { code?: string; operationId?: string } }).channelApiError;
      assert.equal(channelApiError?.code, "IDEMPOTENCY_CONFLICT");
      assert.equal(channelApiError?.operationId, "operation-conflict");
      assert.equal(getStatusCodeForChannelApiError(channelApiError?.code as never), 409);
      return true;
    },
  );

  assert.equal(repository.transitions.length, 0);
});

test("fails deterministic raw submission rejections instead of marking submission_unknown", async () => {
  resetChannelApiMetrics();
  const repository = new StubOperationRepository("d7d2dcf4-b041-4666-a76e-128b93d33aaa");
  const { sign } = createSignedBody();
  const body = await sign();
  const service = new DefaultChannelApiTagService({
    config: createConfig(),
    capabilitiesService: new StubCapabilitiesService(),
    operationRepository: repository,
    publicClient: createPublicClientStub({
      async sendRawTransaction() {
        throw new RpcRequestError({
          body: { method: "eth_sendRawTransaction" },
          error: { code: -32000, message: "nonce too low" },
          url: "http://127.0.0.1:8545",
        });
      },
    }) as never,
    submitterSigner: createSubmitterSigner(),
  });

  await assert.rejects(
    async () => service.submitTag("AlphaChannel", body, "request-submit-rejected", "idem-submit-rejected"),
    (error: unknown) => {
      const channelApiError = (error as { channelApiError?: { code?: string; operationId?: string } }).channelApiError;
      assert.equal(channelApiError?.code, "SUBMITTER_NONCE_CONFLICT");
      assert.equal(channelApiError?.operationId, repository.createdOperation.id);
      assert.equal(getStatusCodeForChannelApiError(channelApiError?.code as never), 503);
      return true;
    },
  );

  assert.deepEqual(
    repository.transitions.map((transition) => [transition.toStatus, transition.errorCode ?? null]),
    [
      ["authorized", null],
      ["failed", "SUBMITTER_NONCE_CONFLICT"],
    ],
  );
});

test("persists insufficient-funds submit errors as submission_unknown with a dedicated code", async () => {
  resetChannelApiMetrics();
  const repository = new ReplayableStubOperationRepository("28656df4-b4cd-49e0-9676-aebf5ef78b0d");
  const { sign } = createSignedBody();
  const body = await sign();
  const service = new DefaultChannelApiTagService({
    config: createConfig(),
    capabilitiesService: new StubCapabilitiesService(),
    operationRepository: repository,
    publicClient: createPublicClientStub({
      async sendRawTransaction() {
        throw new RpcRequestError({
          body: { method: "eth_sendRawTransaction" },
          error: { code: -32000, message: "insufficient funds for gas * price + value" },
          url: "http://127.0.0.1:8545",
        });
      },
    }) as never,
    submitterSigner: createSubmitterSigner(),
  });

  await assert.rejects(
    async () => service.submitTag("AlphaChannel", body, "request-insufficient-funds", "idem-insufficient-funds"),
    (error: unknown) => {
      const channelApiError = (error as { channelApiError?: { code?: string; operationId?: string } }).channelApiError;
      assert.equal(channelApiError?.code, "SUBMITTER_INSUFFICIENT_FUNDS");
      assert.equal(channelApiError?.operationId, repository.createdOperation.id);
      assert.equal(getStatusCodeForChannelApiError(channelApiError?.code as never), 503);
      return true;
    },
  );

  assert.deepEqual(
    repository.transitions.map((transition) => [transition.toStatus, transition.errorCode ?? null]),
    [
      ["authorized", null],
      ["submission_unknown", "SUBMITTER_INSUFFICIENT_FUNDS"],
    ],
  );

  await assert.rejects(
    async () => service.submitTag("AlphaChannel", body, "request-insufficient-funds-retry", "idem-insufficient-funds"),
    (error: unknown) => {
      const channelApiError = (error as { channelApiError?: { code?: string; operationId?: string } }).channelApiError;
      assert.equal(channelApiError?.code, "SUBMISSION_UNKNOWN");
      assert.equal(channelApiError?.operationId, repository.createdOperation.id);
      return true;
    },
  );
});

test("labels pre-send submit outages separately from raw submission failures", async () => {
  resetChannelApiMetrics();
  const repository = new StubOperationRepository("58be7280-af08-4dd1-a3fb-fb79abbb9288");
  const { sign } = createSignedBody();
  const body = await sign();
  const service = new DefaultChannelApiTagService({
    config: createConfig(),
    capabilitiesService: new StubCapabilitiesService(),
    operationRepository: repository,
    publicClient: createPublicClientStub({
      async estimateFeesPerGas() {
        throw new Error("fee estimator unavailable");
      },
    }) as never,
    submitterSigner: createSubmitterSigner(),
  });

  await assert.rejects(
    async () => service.submitTag("AlphaChannel", body, "request-submit-pre-send", "idem-submit-pre-send"),
    (error: unknown) => {
      const channelApiError = (
        error as {
          channelApiError?: { code?: string; operationId?: string; reason?: { dependency?: string } };
        }
      ).channelApiError;
      assert.equal(channelApiError?.code, "UPSTREAM_UNAVAILABLE");
      assert.equal(channelApiError?.operationId, repository.createdOperation.id);
      assert.equal(channelApiError?.reason?.dependency, "submit_pre_send");
      return true;
    },
  );

  assert.deepEqual(
    repository.transitions.map((transition) => [transition.toStatus, transition.errorCode ?? null]),
    [
      ["authorized", null],
      ["failed", "UPSTREAM_UNAVAILABLE"],
    ],
  );
});

test("programmer-shape errors during pre-send re-throw and transition to INTERNAL", async () => {
  // Round-3 GAP-2: TypeError/RangeError/etc. thrown before sendRawTransaction must NOT be
  // mapped to UPSTREAM_UNAVAILABLE (which would mask real bugs as RPC outages). They must
  // re-throw raw and persist a terminal `failed` transition with errorCode INTERNAL.
  resetChannelApiMetrics();
  const repository = new StubOperationRepository("a7f1eb51-1c2f-4b66-9c88-1a0fbcab6d7a");
  const { sign } = createSignedBody();
  const body = await sign();
  const service = new DefaultChannelApiTagService({
    config: createConfig(),
    capabilitiesService: new StubCapabilitiesService(),
    operationRepository: repository,
    publicClient: createPublicClientStub({
      async estimateFeesPerGas() {
        throw new TypeError("Cannot read properties of undefined (reading 'maxFeePerGas')");
      },
    }) as never,
    submitterSigner: createSubmitterSigner(),
  });

  await assert.rejects(
    async () =>
      service.submitTag("AlphaChannel", body, "request-submit-pre-send-typeerror", "idem-submit-pre-send-typeerror"),
    (error: unknown) => {
      assert.ok(error instanceof TypeError, "raw TypeError must propagate, not be wrapped");
      assert.match((error as Error).message, /maxFeePerGas/);
      return true;
    },
  );

  assert.deepEqual(
    repository.transitions.map((transition) => [transition.toStatus, transition.errorCode ?? null]),
    [
      ["authorized", null],
      ["failed", "INTERNAL"],
    ],
  );
});

test("surfaces receipt wait outages instead of treating them as pending submission", async () => {
  const repository = new StubOperationRepository("dba85ce1-9d97-48cd-8344-f74af40d27b7");
  const { sign } = createSignedBody();
  const body = await sign();
  const service = new DefaultChannelApiTagService({
    config: createConfig(),
    capabilitiesService: new StubCapabilitiesService(),
    operationRepository: repository,
    publicClient: createPublicClientStub({
      async waitForTransactionReceipt() {
        throw new Error("rpc outage while waiting for receipt");
      },
    }) as never,
    submitterSigner: createSubmitterSigner(),
  });

  await assert.rejects(
    async () => service.submitTag("AlphaChannel", body, "request-receipt-outage", "idem-receipt-outage"),
    (error: unknown) => {
      const channelApiError = (error as { channelApiError?: { code?: string; operationId?: string } }).channelApiError;
      assert.equal(channelApiError?.code, "UPSTREAM_UNAVAILABLE");
      assert.equal(channelApiError?.operationId, repository.createdOperation.id);
      return true;
    },
  );

  assert.deepEqual(
    repository.transitions.map((transition) => transition.toStatus),
    ["authorized", "submitted"],
  );
});

test("returns a completed response once confirmation depth reaches finality", async () => {
  const repository = new StubOperationRepository("fd87a1f1-7f72-41d5-9bea-a0ab7bb3dd6e");
  const { sign, tagger } = createSignedBody();
  const body = await sign();
  const service = new DefaultChannelApiTagService({
    config: createConfig(),
    capabilitiesService: new StubCapabilitiesService(),
    operationRepository: repository,
    publicClient: createPublicClientStub() as never,
    submitterSigner: createSubmitterSigner(),
  });

  const response = await service.submitTag("AlphaChannel", body, "request-complete", "idem-complete");

  assert.equal(response.statusCode, 200);
  assert.equal(response.body.status, "completed");
  assert.equal(response.body.finality?.status, "finalized");
  assert.equal(response.body.tagger, tagger.address);
  assert.deepEqual(
    repository.transitions.map((transition) => transition.toStatus),
    ["authorized", "submitted", "confirmed", "finalized", "completed"],
  );
  assert.deepEqual(repository.transitions[2]?.detailJson, {
    actor: "tag.confirmed",
    observedBlockHash: "0xcccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
    txHash: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  });
});

test("replays confirmed operations without 500ing when receipt refresh fails", async () => {
  const repository = new StubOperationRepository("78e12335-2d92-4264-870b-4203a2e1db8a", false, {
    status: "confirmed",
    txHash: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  });
  const { sign, tagger } = createSignedBody();
  const body = await sign();
  const service = new DefaultChannelApiTagService({
    config: createConfig(),
    capabilitiesService: new StubCapabilitiesService(),
    operationRepository: repository,
    publicClient: createPublicClientStub({
      async getTransactionReceipt() {
        throw new Error("rpc outage while replaying receipt");
      },
    }) as never,
    submitterSigner: createSubmitterSigner(),
  });

  const response = await service.submitTag("AlphaChannel", body, "request-replay-outage", "idem-1");

  assert.equal(response.statusCode, 202);
  assert.equal(response.body.status, "confirmed");
  assert.equal(response.body.finality?.status, "confirmed");
  assert.equal(response.body.finality?.confirmationDepth, 0);
  assert.equal(response.body.tagger, tagger.address);
});

test("rejects an invalid target-data envelope before quoting", async () => {
  let quoteCalled = false;
  // Version 0 with non-empty bytes violates the version-0-iff-empty invariant
  // (spec §3.2/§7) and must map to the InvalidTargetDataEnvelope revert code.
  const { sign } = createSignedBody("7", {
    inputs: [
      {
        targetURI: "https://ets.xyz/tag-service-test",
        tagStrings: ["#alpha"],
        recordType: "bookmark",
        targetDataVersion: 0,
        targetData: "0x7b7d",
      },
    ],
  });
  const body = await sign();
  const service = new DefaultChannelApiTagService({
    config: createConfig(),
    capabilitiesService: new StubCapabilitiesService(),
    operationRepository: new StubOperationRepository(),
    publicClient: createPublicClientStub({
      async readContract() {
        quoteCalled = true;
        throw new Error("should not be called");
      },
    }) as never,
    submitterSigner: createSubmitterSigner(),
  });

  await assert.rejects(
    async () => service.submitTag("AlphaChannel", body, "request-td-envelope", "idem-td-envelope"),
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

test("rejects per-input and aggregate target-data cap violations deterministically", async () => {
  const oversizedInput = (suffix: string, byteLength: number) => ({
    targetURI: `https://ets.xyz/tag-service-test/${suffix}`,
    tagStrings: ["#alpha"],
    recordType: "bookmark",
    targetDataVersion: 1,
    targetData: `0x${"61".repeat(byteLength)}`,
  });
  // Channel limits must admit the batch so the spec-§9 aggregate cap is what
  // trips, not the per-channel record limit.
  const roomyCapabilities = {
    ...createCapabilities(),
    limits: { maxRecordsPerRequest: 10, maxTagsPerRecord: 5, maxTagsPerRequest: 20 },
  };
  const service = () =>
    new DefaultChannelApiTagService({
      config: createConfig(),
      capabilitiesService: new StubCapabilitiesService(roomyCapabilities),
      operationRepository: new StubOperationRepository(),
      publicClient: createPublicClientStub() as never,
      submitterSigner: createSubmitterSigner(),
    });

  // One input over the 2,048-byte per-input cap.
  const perInput = await createSignedBody("7", { inputs: [oversizedInput("per-input", 2049)] }).sign();
  await assert.rejects(
    async () => service().submitTag("AlphaChannel", perInput, "request-td-input-cap", "idem-td-input-cap"),
    (error: unknown) => {
      const channelApiError = (error as { channelApiError?: { code?: string; reason?: Record<string, unknown> } })
        .channelApiError;
      assert.equal(channelApiError?.code, "REQUEST_SIZE_EXCEEDED");
      const violations = channelApiError?.reason?.violations as Array<{ error: string }>;
      assert.equal(violations?.[0]?.error, "TargetDataSizeExceeded");
      return true;
    },
  );

  // Nine individually-valid inputs whose summed bytes exceed 16,384.
  const aggregate = await createSignedBody("7", {
    inputs: [
      ...Array.from({ length: 8 }, (_, index) => oversizedInput(`aggregate-${index}`, 2048)),
      oversizedInput("aggregate-tail", 1),
    ],
  }).sign();
  await assert.rejects(
    async () => service().submitTag("AlphaChannel", aggregate, "request-td-tx-cap", "idem-td-tx-cap"),
    (error: unknown) => {
      const channelApiError = (error as { channelApiError?: { code?: string; reason?: Record<string, unknown> } })
        .channelApiError;
      assert.equal(channelApiError?.code, "REQUEST_SIZE_EXCEEDED");
      const violations = channelApiError?.reason?.violations as Array<{ error: string }>;
      assert.equal(violations?.[0]?.error, "TargetDataBatchSizeExceeded");
      return true;
    },
  );
});

test("relays bounded low-level target-data bytes to the quote and the submitted transaction unchanged", async () => {
  // Spec §4.2/§10: the service MAY reject but MUST NOT normalize, re-encode,
  // or repair. Malformed, unknown-version, Unicode (NFD), duplicate-key, and
  // XSS-shaped payloads are contract-valid low-level input and must reach
  // the quote read and the signed raw transaction byte for byte.
  const payloads = [
    { name: "truncated-json", targetDataVersion: 1, targetData: "0x7b" },
    { name: "unknown-version", targetDataVersion: 2, targetData: "0xdeadbeef" },
    {
      name: "unicode-nfd",
      targetDataVersion: 1,
      targetData: stringToHex('{"description":"café","title":"東京 🛰️"}'),
    },
    { name: "duplicate-key", targetDataVersion: 1, targetData: stringToHex('{"title":"a","\\u0074itle":"b"}') },
    {
      name: "xss-shaped",
      targetDataVersion: 1,
      targetData: stringToHex('{"image":"javascript:alert(1)","title":"<script>alert(1)</script>"}'),
    },
  ] as const;

  for (const payload of payloads) {
    let quotedPayload: unknown;
    let serializedTransaction: Hex | undefined;
    const { sign } = createSignedBody("7", {
      inputs: [
        {
          targetURI: `https://ets.xyz/tag-service-test/${payload.name}`,
          tagStrings: ["#alpha"],
          recordType: "bookmark",
          targetDataVersion: payload.targetDataVersion,
          targetData: payload.targetData,
        },
      ],
    });
    const body = await sign();
    const service = new DefaultChannelApiTagService({
      config: createConfig(),
      capabilitiesService: new StubCapabilitiesService(),
      operationRepository: new StubOperationRepository(),
      publicClient: createPublicClientStub({
        async readContract(args: { args?: readonly unknown[] }) {
          quotedPayload = args.args?.[1];
          return { protocolFeeWei: 12n, pluginFeeWei: 3n, totalFeeWei: 15n, totalTags: 1 };
        },
        async sendRawTransaction(args: { serializedTransaction: Hex }) {
          serializedTransaction = args.serializedTransaction;
          return "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
        },
      }) as never,
      submitterSigner: createSubmitterSigner(),
    });

    const response = await service.submitTag("AlphaChannel", body, `request-td-${payload.name}`, "idem-td-raw");
    assert.equal(response.statusCode, 200, payload.name);

    const quotedInput = (quotedPayload as { inputs: Array<{ targetDataVersion: number; targetData: Hex }> }).inputs[0];
    assert.equal(Number(quotedInput.targetDataVersion), payload.targetDataVersion, payload.name);
    assert.equal(quotedInput.targetData, payload.targetData, payload.name);

    assert.ok(serializedTransaction, payload.name);
    const submitted = decodeFunctionData({ abi: ETSChannelABI, data: parseTransaction(serializedTransaction).data! });
    const submittedPayload = submitted.args?.[1] as { inputs: Array<{ targetDataVersion: number; targetData: Hex }> };
    assert.equal(submittedPayload.inputs[0].targetDataVersion, payload.targetDataVersion, payload.name);
    assert.equal(submittedPayload.inputs[0].targetData, payload.targetData, payload.name);
    assert.equal(hashExtendedTagExecutionPayload(submittedPayload as never), body.request.inputsHash, payload.name);
  }
});

test("rejects post-signature target-data mutation as a signature failure", async () => {
  // The exact bytes are signed via inputsHash (spec §4.1/§4.2): mutating
  // targetData after signing must fail before any quote or submission.
  const { sign } = createSignedBody();
  const signedBody = await sign();
  const mutatedBody = {
    ...signedBody,
    payload: {
      inputs: [
        {
          ...signedBody.payload.inputs[0],
          targetDataVersion: 1,
          targetData: "0x7b227469746c65223a226d757461746564227d",
        },
      ],
    },
  };
  const service = new DefaultChannelApiTagService({
    config: createConfig(),
    capabilitiesService: new StubCapabilitiesService(),
    operationRepository: new StubOperationRepository(),
    publicClient: createPublicClientStub() as never,
    submitterSigner: createSubmitterSigner(),
  });

  await assert.rejects(
    async () => service.submitTag("AlphaChannel", mutatedBody, "request-td-mutation", "idem-td-mutation"),
    (error: unknown) => {
      assert.equal((error as { channelApiError?: { code?: string } }).channelApiError?.code, "SIGNATURE_INVALID");
      return true;
    },
  );
});
