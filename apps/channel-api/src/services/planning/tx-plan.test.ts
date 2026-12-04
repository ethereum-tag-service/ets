import assert from "node:assert/strict";
import test from "node:test";
import {
  type ChannelCapabilities,
  hashAuthorizedTagRequest,
  hashExtendedTagExecutionPayload,
  normalizeClientRequestId,
} from "@ethereum-tag-service/channel-api-types";
import {
  BASE_SEPOLIA_SWAP_PATH,
  BASE_SEPOLIA_SWAP_PATH_HASH,
  BASE_SEPOLIA_USDC,
  BASE_SEPOLIA_WETH9,
} from "@ethereum-tag-service/contracts/deployments";
import { encodeFunctionResult, keccak256, toBytes } from "viem";
import { loadChannelApiConfig } from "../../config/index.js";
import type { ChannelApiOperationEventRecord, ChannelApiOperationRecord } from "../../db/schema.js";
import type {
  ChannelApiOperationRepository,
  CreateOperationOptions,
  IdempotentOperationResult,
  OperationCreateInput,
  TransitionOperationInput,
} from "../../repositories/operations.js";
import { IdempotencyConflictError } from "../../repositories/operations.js";
import type { ChannelApiCapabilitiesService } from "../capabilities.js";
import { UNKNOWN_GAS_SPONSOR } from "./snapshot.js";
import { DefaultChannelApiTxPlanService } from "./tx-plan.js";

const QUOTER_V2_ABI = [
  {
    type: "function",
    name: "quoteExactOutput",
    stateMutability: "nonpayable",
    inputs: [
      { name: "path", type: "bytes" },
      { name: "amountOut", type: "uint256" },
    ],
    outputs: [
      { name: "amountIn", type: "uint256" },
      { name: "sqrtPriceX96AfterList", type: "uint160[]" },
      { name: "initializedTicksCrossedList", type: "uint32[]" },
      { name: "gasEstimate", type: "uint256" },
    ],
  },
] as const;

function createTestConfig() {
  return loadChannelApiConfig({
    CHAIN_ID: "84532",
    CHANNEL_API_ENV: "staging",
    CHANNEL_API_RPC_URL: "http://127.0.0.1:8545",
    NODE_ENV: "test",
  });
}

function createCapabilities(): ChannelCapabilities {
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
        usdc: BASE_SEPOLIA_USDC,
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
      maxRecordsPerRequest: 2,
      maxTagsPerRecord: 5,
      maxTagsPerRequest: 5,
    },
    risk: {
      maxFeePerRequestWei: "99",
      spendCapPerWindowWei: "500",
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

function createQuoteBody() {
  return {
    request: {
      requestVersion: 1 as const,
      channel: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      action: 0 as const,
      attributionModeClaim: 2 as const,
      tagger: "0x5555555555555555555555555555555555555555",
      inputsHash: "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
      maxTotalFeeWei: "99",
      deadline: 1_900_000_000,
      chainId: 1,
      clientRequestId: "plan-client-1",
      policyRevision: "0",
    },
    payload: {
      inputs: [
        {
          targetURI: "https://ets.xyz/plan",
          tagStrings: ["#alpha"],
          recordType: "bookmark",
          targetDataVersion: 0,
          targetData: "0x",
        },
      ],
    },
  };
}

class StubCapabilitiesService implements ChannelApiCapabilitiesService {
  constructor(private readonly capabilities: ChannelCapabilities = createCapabilities()) {}

  async getCapabilities(_channelRef: string, _requestId: string): Promise<ChannelCapabilities> {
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
  createdOperation?: OperationCreateInput;
  createdOptions?: CreateOperationOptions;

  constructor(
    private readonly existingOperation: ChannelApiOperationRecord | null = null,
    private readonly events: ChannelApiOperationEventRecord[] = [],
  ) {}

  async assertMinimumSchemaVersion(_minimumVersion?: number) {
    return {
      schemaName: "channel_api",
      schemaVersion: 1,
      updatedAt: new Date(),
    };
  }

  async getOperationById(operationId: string): Promise<ChannelApiOperationRecord | null> {
    return this.existingOperation?.id === operationId ? this.existingOperation : null;
  }

  async findOperationByIdempotency(
    _channelId: string,
    _idempotencyKey: string | null | undefined,
  ): Promise<ChannelApiOperationRecord | null> {
    return this.existingOperation;
  }

  async createOperation(
    operation: OperationCreateInput,
    options?: CreateOperationOptions,
  ): Promise<ChannelApiOperationRecord> {
    this.createdOperation = operation;
    this.createdOptions = options;
    return toOperationRecord(operation);
  }

  async createIdempotentOperation(
    operation: OperationCreateInput,
    options?: CreateOperationOptions,
  ): Promise<IdempotentOperationResult> {
    this.createdOperation = operation;
    this.createdOptions = options;
    return {
      created: true,
      operation: toOperationRecord(operation),
    };
  }

  async listOperationEvents(_operationId: string): Promise<ChannelApiOperationEventRecord[]> {
    return this.events;
  }

  async transitionOperation(
    _operationId: string,
    _input: TransitionOperationInput,
  ): Promise<ChannelApiOperationRecord> {
    throw new Error("not used");
  }
}

test("createPlan persists a durable tx-plan snapshot and returns the signing templates", async () => {
  const capabilities = createCapabilities();
  const repository = new StubOperationRepository();
  let capturedRequest: Record<string, unknown> | undefined;
  let capturedPayload: Record<string, unknown> | undefined;

  const service = new DefaultChannelApiTxPlanService({
    config: createTestConfig(),
    capabilitiesService: new StubCapabilitiesService(capabilities),
    operationRepository: repository,
    settlementQuoteConfig: {
      quoterV2Address: "0x6666666666666666666666666666666666666666",
      swapPath: BASE_SEPOLIA_SWAP_PATH,
      swapPathHash: BASE_SEPOLIA_SWAP_PATH_HASH,
    },
    publicClient: {
      async getBlock() {
        return { number: 100n, timestamp: 1_746_038_400n } as any;
      },
      async multicall() {
        return [
          { status: "success", result: false },
          { status: "success", result: false },
          { status: "success", result: true },
          { status: "success", result: 1_746_039_000n },
          { status: "success", result: false },
          { status: "success", result: false },
          { status: "success", result: 4n },
          { status: "success", result: BASE_SEPOLIA_USDC },
          { status: "success", result: BASE_SEPOLIA_WETH9 },
          { status: "success", result: BASE_SEPOLIA_SWAP_PATH_HASH },
        ] as const;
      },
      async readContract(parameters) {
        const [request, payload] = parameters.args as [Record<string, unknown>, Record<string, unknown>];
        capturedRequest = request;
        capturedPayload = payload;

        return {
          protocolFeeWei: 12n,
          pluginFeeWei: 3n,
          totalFeeWei: 15n,
          recordCount: 1,
          totalTags: 1,
        };
      },
      async call() {
        return {
          data: encodeFunctionResult({
            abi: QUOTER_V2_ABI,
            functionName: "quoteExactOutput",
            result: [250n, [], [], 10_000n],
          }),
        };
      },
    },
    now: () => Date.parse("2026-05-01T00:00:00.000Z"),
  });

  const body = createQuoteBody();
  const response = await service.createPlan("AlphaChannel", body, "request-plan-1", "idem-plan-1");

  const expectedRequest = {
    ...body.request,
    channel: capabilities.channelId,
    chainId: 84532,
    clientRequestId: normalizeClientRequestId(body.request.clientRequestId),
    inputsHash: hashExtendedTagExecutionPayload(body.payload),
    policyRevision: capabilities.policyRevision,
  };

  assert.deepEqual(capturedRequest, expectedRequest);
  assert.deepEqual(capturedPayload, body.payload);
  assert.equal(response.requestId, "request-plan-1");
  assert.equal(response.status, "planned");
  assert.equal(response.requestHash, hashAuthorizedTagRequest(expectedRequest));
  assert.deepEqual(response.request, expectedRequest);
  assert.equal(response.quoteExpiresAt, "2026-05-01T00:01:00.000Z");
  assert.equal(response.planExpiresAt, new Date((body.request.deadline + 300) * 1000).toISOString());
  assert.equal(response.router.address, capabilities.fundingModes.router.routerAddress);
  assert.equal(response.router.usdc, BASE_SEPOLIA_USDC);
  assert.equal(response.router.weth, BASE_SEPOLIA_WETH9);
  assert.equal(response.router.swapPath, BASE_SEPOLIA_SWAP_PATH);
  assert.equal(response.router.swapPathHash, BASE_SEPOLIA_SWAP_PATH_HASH);
  assert.equal(keccak256(response.router.swapPath), response.router.swapPathHash);
  assert.equal(response.payerIntentTemplate.payer, body.request.tagger);
  assert.equal(response.payerIntentTemplate.nonce, "4");
  assert.equal(response.payerIntentTemplate.maxUsdcIn, "263");
  assert.equal(response.usdcAuthorizationTemplate.to, capabilities.fundingModes.router.routerAddress);
  assert.equal(response.usdcAuthorizationTemplate.value, "263");
  assert.equal(response.requestSignatureTemplate.domain.verifyingContract, capabilities.channelId);

  assert.ok(repository.createdOperation);
  assert.equal(repository.createdOperation?.kind, "tx-plan");
  assert.equal(repository.createdOperation?.gasSponsor, UNKNOWN_GAS_SPONSOR);
  assert.equal(repository.createdOperation?.feeSponsor, capabilities.channelId);
  assert.equal(repository.createdOperation?.maxUsdcIn, "263");
  assert.equal(repository.createdOptions?.eventSource, "tx-plan.planned");
  assert.equal(repository.createdOptions?.eventDetailJson?.requestId, "request-plan-1");
  const storedSnapshot = repository.createdOptions?.eventDetailJson as
    | { router?: { address?: string; swapPath?: string; swapPathHash?: string } }
    | undefined;
  assert.equal(storedSnapshot?.router?.address, capabilities.fundingModes.router.routerAddress);
  assert.equal(storedSnapshot?.router?.swapPath, BASE_SEPOLIA_SWAP_PATH);
  assert.equal(storedSnapshot?.router?.swapPathHash, BASE_SEPOLIA_SWAP_PATH_HASH);
});

test("createPlan replays an existing tx-plan snapshot on idempotent retries", async () => {
  const capabilities = createCapabilities();
  const body = createQuoteBody();
  const canonicalRequest = {
    ...body.request,
    channel: capabilities.channelId,
    chainId: 84532,
    clientRequestId: normalizeClientRequestId(body.request.clientRequestId),
    inputsHash: hashExtendedTagExecutionPayload(body.payload),
    policyRevision: capabilities.policyRevision,
  };
  const requestHash = hashAuthorizedTagRequest(canonicalRequest);
  const bodyHash = keccak256(toBytes(JSON.stringify([requestHash, canonicalRequest.inputsHash])));
  const existingOperation = toOperationRecord({
    id: "plan-operation-replay",
    kind: "tx-plan",
    channelId: capabilities.channelId,
    fundingMode: "router",
    attributionMode: "self",
    gasSponsor: UNKNOWN_GAS_SPONSOR,
    feeSponsor: capabilities.channelId,
    settlementPayer: null,
    status: "planned",
    finalityStatus: "pending",
    idempotencyKey: "idem-plan-1",
    requestHash,
    bodyHash,
    txHash: null,
    observedBlockNumber: null,
    policyRevision: capabilities.policyRevision,
    maxTotalFeeWei: canonicalRequest.maxTotalFeeWei,
    quotedTotalFeeWei: "15",
    maxUsdcIn: "263",
    errorCode: null,
  });
  const repository = new StubOperationRepository(existingOperation, [
    {
      operationId: existingOperation.id,
      fromState: null,
      toState: "planned",
      source: "tx-plan.planned",
      detailJson: {
        requestId: "original-request-id",
        quoteExpiresAt: "2026-05-01T00:01:00.000Z",
        planExpiresAt: new Date((body.request.deadline + 300) * 1000).toISOString(),
        quote: {
          protocolFeeWei: "12",
          pluginFeeWei: "3",
          totalFeeWei: "15",
          tagCount: 1,
          recordCount: 1,
        },
        router: {
          address: capabilities.fundingModes.router.routerAddress,
          usdc: BASE_SEPOLIA_USDC,
          weth: BASE_SEPOLIA_WETH9,
          swapPath: BASE_SEPOLIA_SWAP_PATH,
          swapPathHash: BASE_SEPOLIA_SWAP_PATH_HASH,
        },
        payerIntent: {
          payer: body.request.tagger,
          nonce: "4",
        },
        usdcAuthorization: {
          validAfter: 1_746_038_400,
          validBefore: body.request.deadline + 300,
          nonce: "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee",
        },
      },
      createdAt: new Date("2026-05-01T00:00:00.000Z"),
    },
  ]);
  let liveCalls = 0;

  const service = new DefaultChannelApiTxPlanService({
    config: createTestConfig(),
    capabilitiesService: new StubCapabilitiesService(capabilities),
    operationRepository: repository,
    settlementQuoteConfig: {
      quoterV2Address: "0x6666666666666666666666666666666666666666",
      swapPath: BASE_SEPOLIA_SWAP_PATH,
      swapPathHash: BASE_SEPOLIA_SWAP_PATH_HASH,
    },
    publicClient: {
      async getBlock() {
        liveCalls += 1;
        throw new Error("should not be called during replay");
      },
      async multicall() {
        liveCalls += 1;
        throw new Error("should not be called during replay");
      },
      async readContract() {
        liveCalls += 1;
        throw new Error("should not be called during replay");
      },
      async call() {
        liveCalls += 1;
        throw new Error("should not be called during replay");
      },
    },
  });

  const response = await service.createPlan("AlphaChannel", body, "request-plan-replay", "idem-plan-1");

  assert.equal(liveCalls, 0);
  assert.equal(response.requestId, "request-plan-replay");
  assert.equal(response.operationId, existingOperation.id);
  assert.equal(response.quoteExpiresAt, "2026-05-01T00:01:00.000Z");
  assert.equal(response.planExpiresAt, new Date((body.request.deadline + 300) * 1000).toISOString());
  assert.equal(response.router.swapPath, BASE_SEPOLIA_SWAP_PATH);
  assert.equal(keccak256(response.router.swapPath), response.router.swapPathHash);
  assert.equal(response.payerIntentTemplate.maxUsdcIn, "263");
  assert.equal(response.usdcAuthorizationTemplate.to, capabilities.fundingModes.router.routerAddress);
});

test("createPlan throws IdempotencyConflictError when the same idempotency key is reused for a different body", async () => {
  const capabilities = createCapabilities();
  const body = createQuoteBody();
  const canonicalRequest = {
    ...body.request,
    channel: capabilities.channelId,
    chainId: 84532,
    clientRequestId: normalizeClientRequestId(body.request.clientRequestId),
    inputsHash: hashExtendedTagExecutionPayload(body.payload),
    policyRevision: capabilities.policyRevision,
  };
  const requestHash = hashAuthorizedTagRequest(canonicalRequest);
  const bodyHash = keccak256(toBytes(JSON.stringify([requestHash, canonicalRequest.inputsHash])));
  const existingOperation = toOperationRecord({
    id: "plan-operation-conflict",
    kind: "tx-plan",
    channelId: capabilities.channelId,
    fundingMode: "router",
    attributionMode: "self",
    gasSponsor: UNKNOWN_GAS_SPONSOR,
    feeSponsor: capabilities.channelId,
    settlementPayer: null,
    status: "planned",
    finalityStatus: "pending",
    idempotencyKey: "idem-plan-1",
    requestHash,
    bodyHash,
    txHash: null,
    observedBlockNumber: null,
    policyRevision: capabilities.policyRevision,
    maxTotalFeeWei: canonicalRequest.maxTotalFeeWei,
    quotedTotalFeeWei: "15",
    maxUsdcIn: "263",
    errorCode: null,
  });
  const repository = new StubOperationRepository(existingOperation, []);
  let liveCalls = 0;

  const service = new DefaultChannelApiTxPlanService({
    config: createTestConfig(),
    capabilitiesService: new StubCapabilitiesService(capabilities),
    operationRepository: repository,
    settlementQuoteConfig: {
      quoterV2Address: "0x6666666666666666666666666666666666666666",
      swapPath: BASE_SEPOLIA_SWAP_PATH,
      swapPathHash: BASE_SEPOLIA_SWAP_PATH_HASH,
    },
    publicClient: {
      async getBlock() {
        liveCalls += 1;
        throw new Error("should not be called during idempotency conflict replay");
      },
      async multicall() {
        liveCalls += 1;
        throw new Error("should not be called during idempotency conflict replay");
      },
      async readContract() {
        liveCalls += 1;
        throw new Error("should not be called during idempotency conflict replay");
      },
      async call() {
        liveCalls += 1;
        throw new Error("should not be called during idempotency conflict replay");
      },
    },
  });

  const mutatedBody = {
    ...body,
    payload: {
      inputs: [
        {
          targetURI: "https://ets.xyz/plan",
          tagStrings: ["#beta"],
          recordType: "bookmark",
          targetDataVersion: 0,
          targetData: "0x",
        },
      ],
    },
  };

  await assert.rejects(
    async () => service.createPlan("AlphaChannel", mutatedBody, "request-plan-conflict", "idem-plan-1"),
    (error: unknown) => {
      assert.ok(error instanceof IdempotencyConflictError);
      assert.equal(error.operationId, existingOperation.id);
      assert.equal(error.idempotencyKey, "idem-plan-1");
      return true;
    },
  );

  assert.equal(liveCalls, 0);
});

function toOperationRecord(operation: OperationCreateInput): ChannelApiOperationRecord {
  const now = new Date("2026-05-01T00:00:00.000Z");

  return {
    ...operation,
    finalityStatus: operation.finalityStatus ?? "pending",
    txHash: operation.txHash ?? null,
    observedBlockNumber: operation.observedBlockNumber ?? null,
    settlementPayer: operation.settlementPayer ?? null,
    maxUsdcIn: operation.maxUsdcIn ?? null,
    errorCode: operation.errorCode ?? null,
    createdAt: now,
    updatedAt: now,
    terminalAt: null,
  };
}
