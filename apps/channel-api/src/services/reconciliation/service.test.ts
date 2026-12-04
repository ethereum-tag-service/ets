import assert from "node:assert/strict";
import test from "node:test";
import {
  type ChannelApiError,
  type ChannelCapabilities,
  hashAuthorizedTagRequest,
} from "@ethereum-tag-service/channel-api-types";
import { ChannelApiSettlementRouterABI, IChannelApiPolicyABI } from "@ethereum-tag-service/contracts/abis";
import { BASE_SEPOLIA_SWAP_PATH_HASH } from "@ethereum-tag-service/contracts/deployments";
import { type Hex, encodeAbiParameters, encodeEventTopics, encodeFunctionData } from "viem";
import { loadChannelApiConfig } from "../../config/index.js";
import type {
  ChannelApiOperationEventRecord,
  ChannelApiOperationRecord,
  ChannelApiSchemaVersionRecord,
} from "../../db/schema.js";
import { channelApiMetricsRegistry, resetChannelApiMetrics } from "../../observability/metrics.js";
import type {
  AppendOperationEventInput,
  ChannelApiOperationRepository,
  CreateOperationOptions,
  IdempotentOperationResult,
  OperationCreateInput,
  TransitionOperationInput,
} from "../../repositories/operations.js";
import { ChannelApiOperationInvariantError } from "../../repositories/operations.js";
import { UNKNOWN_GAS_SPONSOR } from "../planning/snapshot.js";
import {
  type ChannelApiOperationReconciliationService,
  DefaultChannelApiOperationReconciliationService,
} from "./service.js";

const POLICY_PLUGIN = "0x4444444444444444444444444444444444444444";
const CHANNEL_ID = "0x1111111111111111111111111111111111111111";
const ROUTER_ADDRESS = "0x2222222222222222222222222222222222222222";
const USDC_ADDRESS = "0x3333333333333333333333333333333333333333";
const PAYER = "0x5555555555555555555555555555555555555555";
const GAS_SPONSOR = "0x6666666666666666666666666666666666666666";
const TX_HASH = "0x7777777777777777777777777777777777777777777777777777777777777777";
const BLOCK_HASH = "0x8888888888888888888888888888888888888888888888888888888888888888";

function createTestConfig() {
  return loadChannelApiConfig({
    CHAIN_ID: "84532",
    CHANNEL_API_ENABLED: "true",
    CHANNEL_API_RPC_URL: "http://127.0.0.1:8545",
    CHANNEL_API_ENV: "staging",
    ETS_CHANNEL_API_KEY: "0x59c6995e998f97a5a0044966f094538e1d1d1f4d68b3a6f5f2ff5d596ec8e52e",
    ETS_CHANNEL_API_TREASURY_KEY: "0x8b3a350cf5c34c9194ca3ab2c7f0153dc2e1f0f6e0f0d3ef1e5bce9c2d4c9f77",
    CHANNEL_API_OPERATION_RECONCILIATION_POLL_MS: "5000",
    CHANNEL_API_OPERATION_RECONCILIATION_BACKFILL_BLOCKS: "500",
    CHANNEL_API_OPERATION_STALE_THRESHOLD_SEC: "60",
    NODE_ENV: "test",
  });
}

class InMemoryOperationRepository implements ChannelApiOperationRepository {
  readonly operations = new Map<string, ChannelApiOperationRecord>();
  readonly events = new Map<string, ChannelApiOperationEventRecord[]>();

  constructor(
    initialOperations: ChannelApiOperationRecord[],
    initialEvents: Record<string, ChannelApiOperationEventRecord[]>,
  ) {
    for (const operation of initialOperations) {
      this.operations.set(operation.id, operation);
    }
    for (const [operationId, events] of Object.entries(initialEvents)) {
      this.events.set(operationId, [...events]);
    }
  }

  async assertMinimumSchemaVersion(_minimumVersion?: number): Promise<ChannelApiSchemaVersionRecord> {
    return {
      schemaName: "channel_api",
      schemaVersion: 1,
      updatedAt: new Date(),
    };
  }

  async getOperationById(operationId: string): Promise<ChannelApiOperationRecord | null> {
    return this.operations.get(operationId) ?? null;
  }

  async findOperationByTxHash(txHash: string): Promise<ChannelApiOperationRecord | null> {
    for (const operation of this.operations.values()) {
      if (operation.txHash === txHash) {
        return operation;
      }
    }
    return null;
  }

  async findOperationByIdempotency(
    _channelId: string,
    _idempotencyKey: string | null | undefined,
  ): Promise<ChannelApiOperationRecord | null> {
    return null;
  }

  async listOperationsByStatuses(
    statuses: readonly ChannelApiOperationRecord["status"][],
  ): Promise<ChannelApiOperationRecord[]> {
    return [...this.operations.values()]
      .filter((operation) => statuses.includes(operation.status))
      .sort((left, right) => left.updatedAt.getTime() - right.updatedAt.getTime());
  }

  async createOperation(
    operation: OperationCreateInput,
    _options?: CreateOperationOptions,
  ): Promise<ChannelApiOperationRecord> {
    const record = toOperationRecord(operation);
    this.operations.set(record.id, record);
    return record;
  }

  async createIdempotentOperation(
    operation: OperationCreateInput,
    _options?: CreateOperationOptions,
  ): Promise<IdempotentOperationResult> {
    const record = toOperationRecord(operation);
    this.operations.set(record.id, record);
    return {
      operation: record,
      created: true,
    };
  }

  async listOperationEvents(operationId: string): Promise<ChannelApiOperationEventRecord[]> {
    return [...(this.events.get(operationId) ?? [])];
  }

  async appendOperationEvent(
    operationId: string,
    input: AppendOperationEventInput,
  ): Promise<ChannelApiOperationEventRecord> {
    const operation = this.operations.get(operationId);
    if (!operation) {
      throw new Error(`missing operation ${operationId}`);
    }

    const event: ChannelApiOperationEventRecord = {
      operationId,
      fromState: operation.status,
      toState: operation.status,
      source: input.source,
      detailJson: input.detailJson ?? {},
      createdAt: new Date(operation.updatedAt.getTime() + 1_000),
    };
    const operationEvents = this.events.get(operationId) ?? [];
    operationEvents.push(event);
    this.events.set(operationId, operationEvents);
    return event;
  }

  async transitionOperation(operationId: string, input: TransitionOperationInput): Promise<ChannelApiOperationRecord> {
    const current = this.operations.get(operationId);
    if (!current) {
      throw new Error(`missing operation ${operationId}`);
    }

    const updated: ChannelApiOperationRecord = {
      ...current,
      status: input.toStatus,
      finalityStatus: input.finalityStatus ?? nextFinalityStatus(current.finalityStatus, input.toStatus),
      gasSponsor: input.gasSponsor ?? current.gasSponsor,
      txHash: input.txHash === undefined ? current.txHash : input.txHash,
      observedBlockNumber:
        input.observedBlockNumber === undefined ? current.observedBlockNumber : input.observedBlockNumber,
      settlementPayer: input.settlementPayer === undefined ? current.settlementPayer : input.settlementPayer,
      errorCode: input.errorCode === undefined ? current.errorCode : input.errorCode,
      updatedAt: new Date(current.updatedAt.getTime() + 1_000),
      terminalAt:
        input.toStatus === "completed" ||
        input.toStatus === "reorged" ||
        input.toStatus === "failed" ||
        input.toStatus === "expired"
          ? (current.terminalAt ?? new Date(current.updatedAt.getTime() + 1_000))
          : current.terminalAt,
    };
    this.operations.set(operationId, updated);
    const operationEvents = this.events.get(operationId) ?? [];
    operationEvents.push({
      operationId,
      fromState: current.status,
      toState: input.toStatus,
      source: input.source,
      detailJson: input.detailJson ?? {},
      createdAt: updated.updatedAt,
    });
    this.events.set(operationId, operationEvents);
    return updated;
  }
}

test("attestOperation verifies router execution and links the durable operation", async () => {
  const operation = createOperation({
    id: "operation-attest",
    status: "planned",
    updatedAt: new Date("2026-05-01T00:00:00.000Z"),
  });
  const repository = new InMemoryOperationRepository([operation], {
    [operation.id]: [createPlannedEvent(operation.id)],
  });
  const client = createPublicClientStub({
    txTo: ROUTER_ADDRESS,
    txHash: TX_HASH,
  });
  const service: ChannelApiOperationReconciliationService = new DefaultChannelApiOperationReconciliationService({
    config: createTestConfig(),
    operationRepository: repository,
    publicClient: client as any,
    now: () => Date.parse("2026-05-01T00:00:00.000Z"),
  });

  const updated = await service.attestOperation(operation.id, { txHash: TX_HASH }, "request-attest-1", "idem-attest-1");

  assert.equal(updated.status, "external_submitted");
  assert.equal(updated.txHash, TX_HASH);
  assert.equal(updated.gasSponsor, GAS_SPONSOR);
  assert.equal(updated.settlementPayer, PAYER);
  assert.equal(updated.observedBlockNumber, "100");

  const events = await repository.listOperationEvents(operation.id);
  assert.equal(events.at(-1)?.source, "operations.attested");
  assert.equal((events.at(-1)?.detailJson as { observedBlockHash?: string }).observedBlockHash, BLOCK_HASH);
});

test("attestOperation rejects mismatched router transactions", async () => {
  const operation = createOperation({
    id: "operation-mismatch",
    status: "planned",
    updatedAt: new Date("2026-05-01T00:00:00.000Z"),
  });
  const repository = new InMemoryOperationRepository([operation], {
    [operation.id]: [createPlannedEvent(operation.id)],
  });
  const client = createPublicClientStub({
    txTo: "0x9999999999999999999999999999999999999999",
    txHash: TX_HASH,
  });
  const service = new DefaultChannelApiOperationReconciliationService({
    config: createTestConfig(),
    operationRepository: repository,
    publicClient: client as any,
  });

  await assert.rejects(
    async () => service.attestOperation(operation.id, { txHash: TX_HASH }, "request-attest-2", "idem-attest-2"),
    (error: unknown) => {
      const channelApiError = (error as { channelApiError?: ChannelApiError }).channelApiError;
      assert.equal(channelApiError?.code, "ATTESTATION_MISMATCH");
      assert.equal(channelApiError?.reason?.type, "router_address_mismatch");
      return true;
    },
  );
});

test("runOnce advances linked router operations to completed and expires stale plans", async () => {
  const linkedOperation = createOperation({
    id: "operation-linked",
    status: "external_submitted",
    gasSponsor: GAS_SPONSOR,
    settlementPayer: PAYER,
    txHash: TX_HASH,
    observedBlockNumber: "100",
    updatedAt: new Date("2026-05-01T00:00:00.000Z"),
  });
  const expiredOperation = createOperation({
    id: "operation-expired",
    status: "planned",
    updatedAt: new Date("2026-05-01T00:00:00.000Z"),
  });
  const repository = new InMemoryOperationRepository([linkedOperation, expiredOperation], {
    [linkedOperation.id]: [
      createPlannedEvent(linkedOperation.id),
      {
        operationId: linkedOperation.id,
        fromState: "planned",
        toState: "external_submitted",
        source: "operations.attested",
        detailJson: {
          observedBlockHash: BLOCK_HASH,
        },
        createdAt: new Date("2026-05-01T00:00:01.000Z"),
      },
    ],
    [expiredOperation.id]: [createPlannedEvent(expiredOperation.id, "2026-04-30T23:00:00.000Z")],
  });
  const client = createPublicClientStub({
    txTo: ROUTER_ADDRESS,
    txHash: TX_HASH,
    latestBlockNumber: 106n,
  });
  const service = new DefaultChannelApiOperationReconciliationService({
    config: createTestConfig(),
    operationRepository: repository,
    publicClient: client as any,
    now: () => Date.parse("2026-05-01T00:10:00.000Z"),
  });

  const sweep = await service.runOnce();

  assert.equal(sweep.confirmed, 1);
  assert.equal(sweep.finalized, 1);
  assert.equal(sweep.completed, 1);
  assert.equal(sweep.expired, 1);
  assert.equal((await repository.getOperationById(linkedOperation.id))?.status, "completed");
  assert.equal((await repository.getOperationById(expiredOperation.id))?.status, "expired");
});

test("runOnce marks confirmed operations reorged when the stored block hash no longer matches ancestry", async () => {
  const operation = createOperation({
    id: "operation-reorged",
    status: "confirmed",
    finalityStatus: "confirmed",
    gasSponsor: GAS_SPONSOR,
    settlementPayer: PAYER,
    txHash: TX_HASH,
    observedBlockNumber: "100",
    updatedAt: new Date("2026-05-01T00:00:00.000Z"),
  });
  const repository = new InMemoryOperationRepository([operation], {
    [operation.id]: [
      createPlannedEvent(operation.id),
      {
        operationId: operation.id,
        fromState: "planned",
        toState: "confirmed",
        source: "reconciliation.confirmed",
        detailJson: {
          observedBlockHash: BLOCK_HASH,
        },
        createdAt: new Date("2026-05-01T00:00:01.000Z"),
      },
    ],
  });
  const client = createPublicClientStub({
    txTo: ROUTER_ADDRESS,
    txHash: TX_HASH,
    blockHash: "0x9999999999999999999999999999999999999999999999999999999999999999",
    latestBlockNumber: 101n,
  });
  const service = new DefaultChannelApiOperationReconciliationService({
    config: createTestConfig(),
    operationRepository: repository,
    publicClient: client as any,
  });

  const sweep = await service.runOnce();

  assert.equal(sweep.reorged, 1);
  assert.equal((await repository.getOperationById(operation.id))?.status, "reorged");
});

test("runOnce persists last-failure events for upstream skips without failing the operation", async () => {
  resetChannelApiMetrics();

  const operation = createOperation({
    id: "operation-upstream-skip",
    status: "planned",
    updatedAt: new Date("2026-05-01T00:00:00.000Z"),
  });
  const repository = new InMemoryOperationRepository([operation], {
    [operation.id]: [createPlannedEvent(operation.id)],
  });
  const client = createPublicClientStub({
    txTo: ROUTER_ADDRESS,
    txHash: TX_HASH,
  });
  client.getLogs = async () => {
    throw new Error("filter not found");
  };

  const service = new DefaultChannelApiOperationReconciliationService({
    config: createTestConfig(),
    operationRepository: repository,
    publicClient: client as any,
  });

  const sweep = await service.runOnce();

  assert.equal(sweep.observed, 0);
  assert.equal((await repository.getOperationById(operation.id))?.status, "planned");

  const events = await repository.listOperationEvents(operation.id);
  assert.equal(events.at(-1)?.source, "reconciliation.observe_failed");
  assert.deepEqual(events.at(-1)?.detailJson, {
    actor: "reconciliation",
    code: "UPSTREAM_UNAVAILABLE",
    errorName: "ChannelApiErrorException",
    failureCategory: "upstream_unavailable",
    message: "A required upstream dependency is unavailable.",
    reason: {
      dependency: "request_authorized_logs",
      detail: "filter not found",
      fromBlock: "0",
      toBlock: "106",
    },
  });

  const metrics = channelApiMetricsRegistry.metricsText();
  assert.doesNotMatch(metrics, /channel_api_reconciliation_errors_total/);
});

test("runOnce counts skipped observation passes when getBlockNumber fails", async () => {
  resetChannelApiMetrics();

  const operation = createOperation({
    id: "operation-pass-skipped-rpc",
    status: "planned",
    updatedAt: new Date("2026-05-01T00:00:00.000Z"),
  });
  const repository = new InMemoryOperationRepository([operation], {
    [operation.id]: [createPlannedEvent(operation.id)],
  });
  const client = createPublicClientStub({
    txTo: ROUTER_ADDRESS,
    txHash: TX_HASH,
  });
  client.getBlockNumber = async () => {
    throw new Error("rpc unavailable");
  };

  const service = new DefaultChannelApiOperationReconciliationService({
    config: createTestConfig(),
    operationRepository: repository,
    publicClient: client as any,
  });

  const sweep = await service.runOnce();

  assert.equal(sweep.failed, 1);
  assert.equal(sweep.observed, 0);
  assert.equal((await repository.getOperationById(operation.id))?.status, "planned");

  const metrics = channelApiMetricsRegistry.metricsText();
  assert.match(metrics, /channel_api_reconciliation_errors_total\{category="pass_skipped_rpc"\} 1/);
});

test("runOnce records event-persistence failures when appendOperationEvent throws", async () => {
  resetChannelApiMetrics();

  const operation = createOperation({
    id: "operation-event-persistence-failure",
    status: "planned",
    updatedAt: new Date("2026-05-01T00:00:00.000Z"),
  });

  class AppendFailureRepository extends InMemoryOperationRepository {
    override async appendOperationEvent(): Promise<ChannelApiOperationEventRecord> {
      throw new Error("append unavailable");
    }
  }

  const repository = new AppendFailureRepository([operation], {
    [operation.id]: [createPlannedEvent(operation.id)],
  });
  const client = createPublicClientStub({
    txTo: ROUTER_ADDRESS,
    txHash: TX_HASH,
  });
  client.getLogs = async () => {
    throw new Error("filter not found");
  };

  const service = new DefaultChannelApiOperationReconciliationService({
    config: createTestConfig(),
    operationRepository: repository,
    publicClient: client as any,
  });

  const sweep = await service.runOnce();

  assert.equal(sweep.failed, 0);
  assert.equal((await repository.getOperationById(operation.id))?.status, "planned");

  const metrics = channelApiMetricsRegistry.metricsText();
  assert.match(metrics, /channel_api_reconciliation_errors_total\{category="event_persistence_failed"\} 1/);
});

test("runOnce isolates upstream receipt failures to the affected linked operation row", async () => {
  const failingTxHash = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" as Hex;
  const succeedingTxHash = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" as Hex;
  const failingOperation = createOperation({
    id: "operation-linked-failing",
    status: "external_submitted",
    gasSponsor: GAS_SPONSOR,
    settlementPayer: PAYER,
    txHash: failingTxHash,
    observedBlockNumber: "100",
    updatedAt: new Date("2026-05-01T00:00:00.000Z"),
  });
  const succeedingOperation = createOperation({
    id: "operation-linked-succeeding",
    status: "external_submitted",
    gasSponsor: GAS_SPONSOR,
    settlementPayer: PAYER,
    txHash: succeedingTxHash,
    observedBlockNumber: "100",
    updatedAt: new Date("2026-05-01T00:00:01.000Z"),
  });
  const repository = new InMemoryOperationRepository([failingOperation, succeedingOperation], {
    [failingOperation.id]: [
      createPlannedEvent(failingOperation.id),
      {
        operationId: failingOperation.id,
        fromState: "planned",
        toState: "external_submitted",
        source: "operations.attested",
        detailJson: {
          observedBlockHash: BLOCK_HASH,
        },
        createdAt: new Date("2026-05-01T00:00:01.000Z"),
      },
    ],
    [succeedingOperation.id]: [
      createPlannedEvent(succeedingOperation.id),
      {
        operationId: succeedingOperation.id,
        fromState: "planned",
        toState: "external_submitted",
        source: "operations.attested",
        detailJson: {
          observedBlockHash: BLOCK_HASH,
        },
        createdAt: new Date("2026-05-01T00:00:02.000Z"),
      },
    ],
  });
  const client = createPublicClientStub({
    txTo: ROUTER_ADDRESS,
    txHash: succeedingTxHash,
    latestBlockNumber: 106n,
  });
  client.getTransactionReceipt = async ({ hash }: { hash: Hex }) => {
    if (hash === failingTxHash) {
      throw new Error("receipt RPC unavailable");
    }

    return {
      blockHash: BLOCK_HASH,
      blockNumber: 100n,
      logs: [],
      status: "success",
    };
  };

  const service = new DefaultChannelApiOperationReconciliationService({
    config: createTestConfig(),
    operationRepository: repository,
    publicClient: client as any,
  });

  const sweep = await service.runOnce();

  assert.equal(sweep.failed, 0);
  assert.equal(sweep.confirmed, 1);
  assert.equal(sweep.finalized, 1);
  assert.equal(sweep.completed, 1);
  assert.equal((await repository.getOperationById(failingOperation.id))?.status, "external_submitted");
  assert.equal((await repository.getOperationById(succeedingOperation.id))?.status, "completed");

  const failingEvents = await repository.listOperationEvents(failingOperation.id);
  assert.equal(failingEvents.at(-1)?.source, "reconciliation.confirm_failed");
  assert.deepEqual(
    (failingEvents.at(-1)?.detailJson as { failureCategory?: string; reason?: unknown })?.failureCategory,
    "upstream_unavailable",
  );
});

test("runOnce counts invariant reconciliation errors and records them on the operation", async () => {
  resetChannelApiMetrics();

  const operation = createOperation({
    id: "operation-invariant",
    status: "external_submitted",
    gasSponsor: GAS_SPONSOR,
    settlementPayer: PAYER,
    txHash: TX_HASH,
    observedBlockNumber: "100",
    updatedAt: new Date("2026-05-01T00:00:00.000Z"),
  });

  class InvariantRepository extends InMemoryOperationRepository {
    private threw = false;

    override async listOperationEvents(operationId: string): Promise<ChannelApiOperationEventRecord[]> {
      if (!this.threw && operationId === "operation-invariant") {
        this.threw = true;
        throw new ChannelApiOperationInvariantError("missing persisted observed block evidence");
      }
      return super.listOperationEvents(operationId);
    }
  }

  const repository = new InvariantRepository([operation], {
    [operation.id]: [createPlannedEvent(operation.id)],
  });
  const service = new DefaultChannelApiOperationReconciliationService({
    config: createTestConfig(),
    operationRepository: repository,
    publicClient: createPublicClientStub({
      txTo: ROUTER_ADDRESS,
      txHash: TX_HASH,
    }) as any,
  });

  const sweep = await service.runOnce();

  assert.equal(sweep.confirmed, 0);
  assert.equal((await repository.getOperationById(operation.id))?.status, "external_submitted");

  const events = await repository.listOperationEvents(operation.id);
  assert.equal(events.at(-1)?.source, "reconciliation.confirm_failed");
  assert.deepEqual(events.at(-1)?.detailJson, {
    actor: "reconciliation",
    errorName: "ChannelApiOperationInvariantError",
    failureCategory: "invariant",
    message: "missing persisted observed block evidence",
  });

  const metrics = channelApiMetricsRegistry.metricsText();
  assert.match(metrics, /channel_api_reconciliation_errors_total\{category="invariant"\} 1/);
});

test("runOnce failures increment a counter and close logs in-flight sweep failures", async () => {
  resetChannelApiMetrics();

  const warnings: Array<{ context: unknown; message: string }> = [];
  const deferred = createDeferred<ChannelApiOperationRecord[]>();

  class BlockingRepository extends InMemoryOperationRepository {
    override async listOperationsByStatuses(): Promise<ChannelApiOperationRecord[]> {
      return deferred.promise;
    }
  }

  const service = new DefaultChannelApiOperationReconciliationService({
    config: createTestConfig(),
    logger: {
      warn(context: unknown, message: string) {
        warnings.push({ context, message });
      },
    } as any,
    operationRepository: new BlockingRepository([], {}),
    publicClient: createPublicClientStub({
      txTo: ROUTER_ADDRESS,
      txHash: TX_HASH,
    }) as any,
  });

  const runPromise = service.runOnce();
  const closePromise = service.close();
  deferred.reject(new Error("database unavailable"));

  await closePromise;
  await assert.rejects(runPromise, /database unavailable/);

  const metrics = channelApiMetricsRegistry.metricsText();
  assert.match(metrics, /channel_api_reconciliation_run_failures_total 1/);
  assert.equal(warnings.at(-1)?.message, "Channel API reconciliation sweep failed during close");
});

function createPublicClientStub(input: {
  txTo: string;
  txHash: Hex;
  blockHash?: Hex;
  latestBlockNumber?: bigint;
}) {
  const request = createAuthorizedRequest();
  const requestHash = hashAuthorizedTagRequest(request);
  const callData = encodeFunctionData({
    abi: ChannelApiSettlementRouterABI,
    functionName: "executeWithUSDC",
    args: [
      CHANNEL_ID,
      request,
      {
        inputs: [{ targetURI: "https://ets.xyz/plan", tagStrings: ["#alpha"], recordType: "bookmark" }],
      },
      {
        requestSignature: "0x1234",
        delegation: {
          version: 1,
          tagger: PAYER,
          channel: CHANNEL_ID,
          validUntil: 1_900_000_000,
          epoch: "0",
          chainId: 84532,
        },
        delegationSignature: "0x",
      },
      {
        from: PAYER,
        to: ROUTER_ADDRESS,
        value: 300n,
        validAfter: 1_746_038_400n,
        validBefore: 1_900_000_300n,
        nonce: "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee",
        signature: "0x12",
      },
      {
        version: 1,
        payer: PAYER,
        channel: CHANNEL_ID,
        requestHash,
        swapPathHash: BASE_SEPOLIA_SWAP_PATH_HASH,
        maxUsdcIn: 300n,
        policyRevision: 7n,
        deadline: 1_900_000_000n,
        nonce: 4n,
        chainId: 84532n,
      },
      "0x1234",
      "0x4200000000000000000000000000000000000006000064036cbd53842c5426634e7929541ec2318f3dcf7e",
    ],
  });
  const routerLog = createRouterExecutedLog({
    requestHash,
    blockHash: input.blockHash ?? BLOCK_HASH,
    txHash: input.txHash,
  });
  const policyLog = createRequestAuthorizedLog({
    requestHash,
    blockHash: input.blockHash ?? BLOCK_HASH,
    txHash: input.txHash,
  });

  return {
    async getBlockNumber() {
      return input.latestBlockNumber ?? 106n;
    },
    async getBlock(_parameters?: { blockNumber?: bigint }) {
      return {
        hash: input.blockHash ?? BLOCK_HASH,
        number: 100n,
      };
    },
    async getLogs() {
      return [
        {
          transactionHash: input.txHash,
        },
      ];
    },
    async getTransaction() {
      return {
        from: GAS_SPONSOR,
        input: callData,
        to: input.txTo,
      };
    },
    async getTransactionReceipt() {
      return {
        blockHash: input.blockHash ?? BLOCK_HASH,
        blockNumber: 100n,
        logs: [routerLog, policyLog],
        status: "success",
      };
    },
    async readContract() {
      return POLICY_PLUGIN;
    },
  };
}

function createOperation(overrides: Partial<ChannelApiOperationRecord>): ChannelApiOperationRecord {
  return {
    id: overrides.id ?? "operation-1",
    kind: overrides.kind ?? "tx-plan",
    channelId: overrides.channelId ?? CHANNEL_ID,
    fundingMode: overrides.fundingMode ?? "router",
    attributionMode: overrides.attributionMode ?? "self",
    gasSponsor: overrides.gasSponsor ?? UNKNOWN_GAS_SPONSOR,
    feeSponsor: overrides.feeSponsor ?? CHANNEL_ID,
    settlementPayer: overrides.settlementPayer ?? null,
    status: overrides.status ?? "planned",
    finalityStatus: overrides.finalityStatus ?? "pending",
    idempotencyKey: overrides.idempotencyKey ?? "idem-1",
    requestHash: overrides.requestHash ?? hashAuthorizedTagRequest(createAuthorizedRequest()),
    bodyHash: overrides.bodyHash ?? "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    txHash: overrides.txHash ?? null,
    observedBlockNumber: overrides.observedBlockNumber ?? null,
    policyRevision: overrides.policyRevision ?? "7",
    maxTotalFeeWei: overrides.maxTotalFeeWei ?? "99",
    quotedTotalFeeWei: overrides.quotedTotalFeeWei ?? "15",
    maxUsdcIn: overrides.maxUsdcIn ?? "300",
    errorCode: overrides.errorCode ?? null,
    createdAt: overrides.createdAt ?? new Date("2026-05-01T00:00:00.000Z"),
    updatedAt: overrides.updatedAt ?? new Date("2026-05-01T00:00:00.000Z"),
    terminalAt: overrides.terminalAt ?? null,
  };
}

function createPlannedEvent(
  operationId: string,
  planExpiresAt = "2026-05-01T01:00:00.000Z",
): ChannelApiOperationEventRecord {
  return {
    operationId,
    fromState: null,
    toState: "planned",
    source: "tx-plan.planned",
    detailJson: {
      requestId: `${operationId}-request`,
      quoteExpiresAt: "2026-05-01T00:01:00.000Z",
      planExpiresAt,
      quote: {
        protocolFeeWei: "12",
        pluginFeeWei: "3",
        totalFeeWei: "15",
        tagCount: 1,
        recordCount: 1,
      },
      router: {
        address: ROUTER_ADDRESS,
        usdc: USDC_ADDRESS,
        weth: "0x4200000000000000000000000000000000000006",
        swapPathHash: BASE_SEPOLIA_SWAP_PATH_HASH,
      },
      payerIntent: {
        payer: PAYER,
        nonce: "4",
      },
      usdcAuthorization: {
        validAfter: 1_746_038_400,
        validBefore: 1_900_000_300,
        nonce: "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee",
      },
    },
    createdAt: new Date("2026-05-01T00:00:00.000Z"),
  };
}

function createAuthorizedRequest() {
  return {
    requestVersion: 1 as const,
    channel: CHANNEL_ID,
    action: 0 as const,
    attributionModeClaim: 2 as const,
    tagger: PAYER,
    inputsHash: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    maxTotalFeeWei: "99",
    deadline: 1_900_000_000,
    chainId: 84532,
    clientRequestId: "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    policyRevision: "7",
  };
}

function createRouterExecutedLog(input: { requestHash: Hex; blockHash: Hex; txHash: Hex }) {
  return {
    address: ROUTER_ADDRESS,
    blockHash: input.blockHash,
    blockNumber: 100n,
    data: encodeAbiParameters(
      [
        { type: "uint256", name: "totalFeeWei" },
        { type: "uint256", name: "refundedUsdc" },
      ],
      [15n, 0n],
    ),
    logIndex: 0,
    removed: false,
    topics: encodeEventTopics({
      abi: [routerExecutedEventAbi] as const,
      eventName: "RouterExecuted",
      args: {
        channel: CHANNEL_ID,
        requestHash: input.requestHash,
        payer: PAYER,
      },
    }),
    transactionHash: input.txHash,
    transactionIndex: 0,
  };
}

function createRequestAuthorizedLog(input: { requestHash: Hex; blockHash: Hex; txHash: Hex }) {
  return {
    address: POLICY_PLUGIN,
    blockHash: input.blockHash,
    blockNumber: 100n,
    data: encodeAbiParameters(
      [
        { type: "uint8", name: "attributionMode" },
        { type: "uint8", name: "fundingMode" },
      ],
      [2, 0],
    ),
    logIndex: 1,
    removed: false,
    topics: encodeEventTopics({
      abi: [requestAuthorizedEventAbi] as const,
      eventName: "RequestAuthorized",
      args: {
        channel: CHANNEL_ID,
        requestHash: input.requestHash,
      },
    }),
    transactionHash: input.txHash,
    transactionIndex: 0,
  };
}

function nextFinalityStatus(
  current: ChannelApiOperationRecord["finalityStatus"],
  nextStatus: ChannelApiOperationRecord["status"],
): ChannelApiOperationRecord["finalityStatus"] {
  if (nextStatus === "confirmed") {
    return current === "pending" ? "confirmed" : current;
  }
  if (nextStatus === "finalized" || nextStatus === "completed") {
    return current === "reorged" ? current : "finalized";
  }
  if (nextStatus === "reorged") {
    return "reorged";
  }
  return current;
}

function toOperationRecord(operation: OperationCreateInput): ChannelApiOperationRecord {
  return {
    ...operation,
    finalityStatus: operation.finalityStatus ?? "pending",
    settlementPayer: operation.settlementPayer ?? null,
    txHash: operation.txHash ?? null,
    observedBlockNumber: operation.observedBlockNumber ?? null,
    maxUsdcIn: operation.maxUsdcIn ?? null,
    errorCode: operation.errorCode ?? null,
    createdAt: new Date("2026-05-01T00:00:00.000Z"),
    updatedAt: new Date("2026-05-01T00:00:00.000Z"),
    terminalAt: null,
  };
}

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

const routerExecutedEventAbi = ChannelApiSettlementRouterABI.find(
  (entry) => entry.type === "event" && entry.name === "RouterExecuted",
)!;
const requestAuthorizedEventAbi = IChannelApiPolicyABI.find(
  (entry) => entry.type === "event" && entry.name === "RequestAuthorized",
)!;
