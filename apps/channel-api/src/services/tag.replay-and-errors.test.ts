import assert from "node:assert/strict";
import test from "node:test";
import {
  hashExtendedTagExecutionPayload,
  toAuthorizedTagRequestTypedData,
  toDelegationTypedData,
} from "@ethereum-tag-service/channel-api-types";
import { ETSCoreABI } from "@ethereum-tag-service/contracts/abis";
import { type Hex, encodeAbiParameters, encodeEventTopics } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { loadChannelApiConfig } from "../config/index.js";
import type { ChannelApiOperationRecord } from "../db/schema.js";
import type {
  ChannelApiOperationRepository,
  CreateOperationOptions,
  IdempotentOperationResult,
  TransitionOperationInput,
} from "../repositories/operations.js";
import type { ChannelApiCapabilitiesService } from "./capabilities.js";
import { DefaultChannelApiTagService } from "./tag.js";

const CHANNEL_ID = "0x1111111111111111111111111111111111111111";
const POLICY_PLUGIN = "0x4444444444444444444444444444444444444444";
const TAGGER_KEY = "0x59c6995e998f97a5a0044966f094538dbf0f4ab25f52e36f5f2b7c2c8a5a9f16";
const AUTHORIZED_SIGNER_KEY = "0x8b3a350cf5c34c9194ca3a545d04f35c2f5edb8ce9fe5d84e28790d4f0ff6d36";
const OTHER_SIGNER_KEY = "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc5d1d7e4b1d579b3709271b89";
const SUBMITTER_KEY = "0x646f1ce2f1c1c9e0d4e3fd4f910eedb5f8d5a0bd8c96b86c09f70f9137bac9c7";
const TX_HASH = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" as Hex;
const BLOCK_HASH = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" as Hex;
const ETS_CORE_ADDRESS = "0x7777777777777777777777777777777777777777";
const TAGGER_ADDRESS = privateKeyToAccount(TAGGER_KEY).address;

const taggingRecordCreatedEventAbi = ETSCoreABI.find(
  (entry) => entry.type === "event" && entry.name === "TaggingRecordCreated",
)!;
const taggingRecordCreatedV2EventAbi = ETSCoreABI.find(
  (entry) => entry.type === "event" && entry.name === "TaggingRecordCreatedV2",
)!;
const taggingRecordUpdatedEventAbi = ETSCoreABI.find(
  (entry) => entry.type === "event" && entry.name === "TaggingRecordUpdated",
)!;

function createConfig() {
  return loadChannelApiConfig({
    CHAIN_ID: "84532",
    CHANNEL_API_ENV: "staging",
    CHANNEL_API_RPC_URL: "http://127.0.0.1:8545",
    NODE_ENV: "test",
  });
}

type Capabilities = Awaited<ReturnType<ChannelApiCapabilitiesService["getCapabilities"]>>;

function createCapabilities(overrides: Partial<Capabilities> = {}) {
  return {
    channelId: CHANNEL_ID,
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
        channelEthBalanceWei: "1000",
      },
    },
    attribution: {
      accepted: ["asserted", "delegated", "self"] as const,
      provenanceTier: "any" as const,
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
      policyPlugin: POLICY_PLUGIN,
      pluginVersion: "1.0.0",
      readBlockNumber: 100,
    },
    ...overrides,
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

  async getOperationById(_operationId: string) {
    return null;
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

  async listOperationEvents(_operationId: string) {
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

function createOperationRecord(id: string): ChannelApiOperationRecord {
  return {
    id,
    kind: "tag",
    channelId: CHANNEL_ID,
    fundingMode: "channel-sponsored",
    attributionMode: "asserted",
    gasSponsor: "0x9999999999999999999999999999999999999999",
    feeSponsor: CHANNEL_ID,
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

async function createSponsoredBody(options: {
  mode: "asserted" | "delegated";
  delegation?: Partial<{
    chainId: number;
    channel: string;
    epoch: string;
    tagger: string;
    validUntil: number;
    version: 0 | 1;
  }>;
  delegationSignerKey?: string;
  maxTotalFeeWei?: string;
}) {
  const tagger = privateKeyToAccount(TAGGER_KEY);
  const authorizedSigner = privateKeyToAccount(AUTHORIZED_SIGNER_KEY);
  const delegationSigner = privateKeyToAccount(options.delegationSignerKey ?? TAGGER_KEY);
  const payload = {
    inputs: [
      {
        targetURI: "https://ets.xyz/tag-replay-test",
        tagStrings: ["#alpha"],
        recordType: "bookmark",
        targetDataVersion: 0,
        targetData: "0x",
      },
    ],
  };
  const request = {
    requestVersion: 1 as const,
    channel: CHANNEL_ID,
    action: 0 as const,
    attributionModeClaim: options.mode === "delegated" ? (1 as const) : (0 as const),
    tagger: tagger.address,
    inputsHash: hashExtendedTagExecutionPayload(payload),
    maxTotalFeeWei: options.maxTotalFeeWei ?? "99",
    deadline: 1_900_000_000,
    chainId: 84532,
    clientRequestId: `${options.mode}-request`,
    policyRevision: "7",
  };
  const body: {
    auth: {
      delegation?: {
        chainId: number;
        channel: string;
        epoch: string;
        tagger: string;
        validUntil: number;
        version: 0 | 1;
      };
      delegationSignature?: Hex;
      requestSignature: Hex;
    };
    payload: typeof payload;
    request: typeof request;
  } = {
    request,
    payload,
    auth: {
      requestSignature: (await authorizedSigner.signTypedData(toAuthorizedTagRequestTypedData(request))) as Hex,
    },
  };

  if (options.mode === "delegated") {
    const delegation = {
      version: 1 as const,
      tagger: tagger.address,
      channel: CHANNEL_ID,
      validUntil: 1_900_000_000,
      epoch: "0",
      chainId: 84532,
      ...options.delegation,
    };
    body.auth.delegation = delegation;
    body.auth.delegationSignature = (await delegationSigner.signTypedData(
      toDelegationTypedData(POLICY_PLUGIN, delegation),
    )) as Hex;
  }

  return { body, tagger };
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
      return createAuthorizationResults();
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
      return TX_HASH;
    },
    async waitForTransactionReceipt() {
      return {
        blockHash: BLOCK_HASH,
        blockNumber: 100n,
        logs: [],
        status: "success",
      };
    },
    async getTransactionReceipt() {
      return {
        blockHash: BLOCK_HASH,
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

function createAuthorizationResults(
  overrides: {
    requestConsumed?: boolean;
    signerValidUntil?: bigint;
    taggerEpoch?: bigint;
  } = {},
) {
  return [
    { status: "success", result: false },
    { status: "success", result: false },
    { status: "success", result: overrides.requestConsumed ?? false },
    { status: "success", result: overrides.signerValidUntil ?? 1_900_000_100n },
    { status: "success", result: overrides.taggerEpoch ?? 0n },
  ] as const;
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

function extractErrorCode(error: unknown) {
  return (error as { channelApiError?: { code?: string } }).channelApiError?.code;
}

function createTaggingRecordCreatedLog(taggingRecordId: bigint) {
  return {
    address: ETS_CORE_ADDRESS,
    blockHash: BLOCK_HASH,
    blockNumber: 100n,
    data: encodeAbiParameters(
      [
        { type: "uint256[]", name: "tagIds" },
        { type: "string", name: "recordType" },
        { type: "address", name: "tagger" },
      ],
      [[1n], "bookmark", TAGGER_ADDRESS],
    ),
    logIndex: 0,
    removed: false,
    topics: encodeEventTopics({
      abi: [taggingRecordCreatedEventAbi] as const,
      eventName: "TaggingRecordCreated",
      args: {
        taggingRecordId,
        targetId: 77n,
        channel: CHANNEL_ID,
      },
    }),
    transactionHash: TX_HASH,
    transactionIndex: 0,
  };
}

function createTaggingRecordCreatedV2Log(taggingRecordId: bigint) {
  return {
    address: ETS_CORE_ADDRESS,
    blockHash: BLOCK_HASH,
    blockNumber: 100n,
    data: encodeAbiParameters(
      [
        { type: "uint256[]", name: "tagIds" },
        { type: "string", name: "recordType" },
        { type: "address", name: "tagger" },
        { type: "uint8", name: "attributionMode" },
      ],
      [[2n], "bookmark", TAGGER_ADDRESS, 1],
    ),
    logIndex: 1,
    removed: false,
    topics: encodeEventTopics({
      abi: [taggingRecordCreatedV2EventAbi] as const,
      eventName: "TaggingRecordCreatedV2",
      args: {
        taggingRecordId,
        targetId: 88n,
        channel: CHANNEL_ID,
      },
    }),
    transactionHash: TX_HASH,
    transactionIndex: 0,
  };
}

function createTaggingRecordUpdatedLog(taggingRecordId: bigint) {
  return {
    address: ETS_CORE_ADDRESS,
    blockHash: BLOCK_HASH,
    blockNumber: 100n,
    data: encodeAbiParameters(
      [
        { type: "uint8", name: "action" },
        { type: "uint256[]", name: "tagIds" },
      ],
      [0, [1n, 2n]],
    ),
    logIndex: 2,
    removed: false,
    topics: encodeEventTopics({
      abi: [taggingRecordUpdatedEventAbi] as const,
      eventName: "TaggingRecordUpdated",
      args: {
        taggingRecordId,
      },
    }),
    transactionHash: TX_HASH,
    transactionIndex: 0,
  };
}

test("submitTag resolves asserted and delegated sponsored attribution modes", async () => {
  for (const mode of ["asserted", "delegated"] as const) {
    const repository = new StubOperationRepository(`${mode}-operation`);
    const { body } = await createSponsoredBody({ mode });
    const service = new DefaultChannelApiTagService({
      config: createConfig(),
      capabilitiesService: new StubCapabilitiesService(
        createCapabilities({
          attribution: {
            accepted: [mode],
            provenanceTier: mode === "delegated" ? "consent-required" : "any",
          },
        }),
      ),
      operationRepository: repository,
      publicClient: createPublicClientStub() as never,
      submitterSigner: createSubmitterSigner(),
    });

    const response = await service.submitTag("AlphaChannel", body, `request-${mode}`, `idem-${mode}`);

    assert.equal(response.statusCode, 200);
    assert.equal(response.body.attribution.mode, mode);
    assert.equal(repository.createdOperation.attributionMode, mode);
  }
});

test("submitTag maps negative authorization and settlement paths to typed error codes", async () => {
  const cases = [
    {
      name: "replayed signature",
      expectedCode: "SIGNATURE_REPLAYED",
      body: () => createSponsoredBody({ mode: "asserted" }),
      client: () =>
        createPublicClientStub({
          async multicall() {
            return createAuthorizationResults({ requestConsumed: true });
          },
        }),
    },
    {
      name: "unauthorized signer",
      expectedCode: "SIGNER_NOT_AUTHORIZED",
      body: () => createSponsoredBody({ mode: "asserted" }),
      client: () =>
        createPublicClientStub({
          async multicall() {
            return createAuthorizationResults({ signerValidUntil: 0n });
          },
        }),
    },
    {
      name: "expired signer",
      expectedCode: "SIGNER_EXPIRED",
      body: () => createSponsoredBody({ mode: "asserted" }),
      client: () =>
        createPublicClientStub({
          async multicall() {
            return createAuthorizationResults({ signerValidUntil: 1_799_999_999n });
          },
        }),
    },
    {
      name: "expired delegation",
      expectedCode: "DELEGATION_EXPIRED",
      body: () => createSponsoredBody({ mode: "delegated", delegation: { validUntil: 1_799_999_999 } }),
      client: () => createPublicClientStub(),
    },
    {
      name: "delegation epoch mismatch",
      expectedCode: "DELEGATION_EPOCH_MISMATCH",
      body: () => createSponsoredBody({ mode: "delegated", delegation: { epoch: "1" } }),
      client: () => createPublicClientStub(),
    },
    {
      name: "invalid delegation signature",
      expectedCode: "DELEGATION_INVALID",
      body: () => createSponsoredBody({ mode: "delegated", delegationSignerKey: OTHER_SIGNER_KEY }),
      client: () => createPublicClientStub(),
    },
    {
      name: "quote exceeds max total fee",
      expectedCode: "FEE_CEILING_EXCEEDED",
      body: () => createSponsoredBody({ mode: "asserted", maxTotalFeeWei: "10" }),
      client: () => createPublicClientStub(),
    },
    {
      name: "spend cap exceeded",
      expectedCode: "SPEND_CAP_EXCEEDED",
      body: () => createSponsoredBody({ mode: "asserted" }),
      capabilities: () =>
        createCapabilities({
          risk: {
            maxFeePerRequestWei: "500",
            spendCapPerWindowWei: "20",
            spentInWindowWei: "10",
            windowSec: 60,
          },
        }),
      client: () => createPublicClientStub(),
    },
    {
      name: "channel balance low",
      expectedCode: "CHANNEL_BALANCE_LOW",
      body: () => createSponsoredBody({ mode: "asserted" }),
      capabilities: () =>
        createCapabilities({
          fundingModes: {
            ...createCapabilities().fundingModes,
            sponsored: {
              enabled: true,
              authorizedSignerCount: 1,
              channelEthBalanceWei: "10",
            },
          },
        }),
      client: () => createPublicClientStub(),
    },
    {
      name: "attribution mode disabled",
      expectedCode: "ATTRIBUTION_MODE_DISABLED",
      body: () => createSponsoredBody({ mode: "asserted" }),
      capabilities: () =>
        createCapabilities({
          attribution: {
            accepted: ["self"],
            provenanceTier: "self-only",
          },
        }),
      client: () => createPublicClientStub(),
    },
    {
      name: "onchain revert",
      expectedCode: "ONCHAIN_REVERT",
      body: () => createSponsoredBody({ mode: "asserted" }),
      client: () =>
        createPublicClientStub({
          async waitForTransactionReceipt() {
            return {
              blockHash: BLOCK_HASH,
              blockNumber: 100n,
              logs: [],
              status: "reverted",
            };
          },
        }),
      verify(repository: StubOperationRepository) {
        assert.deepEqual(
          repository.transitions.map((transition) => [transition.toStatus, transition.errorCode ?? null]),
          [
            ["authorized", null],
            ["submitted", null],
            ["failed", "ONCHAIN_REVERT"],
          ],
        );
      },
    },
  ] as const;

  for (const testCase of cases) {
    const repository = new StubOperationRepository(`negative-${testCase.expectedCode}`);
    const { body } = await testCase.body();
    const service = new DefaultChannelApiTagService({
      config: createConfig(),
      capabilitiesService: new StubCapabilitiesService(
        testCase.capabilities ? testCase.capabilities() : createCapabilities(),
      ),
      operationRepository: repository,
      publicClient: testCase.client() as never,
      submitterSigner: createSubmitterSigner(),
    });

    await assert.rejects(
      async () => service.submitTag("AlphaChannel", body, `request-${testCase.name}`, `idem-${testCase.name}`),
      (error: unknown) => {
        assert.equal(extractErrorCode(error), testCase.expectedCode);
        return true;
      },
    );

    testCase.verify?.(repository);
  }
});

test("submitTag replays stored errors and unknown in-flight states", async () => {
  const { body } = await createSponsoredBody({ mode: "asserted" });
  const cases = [
    {
      operation: { status: "failed", errorCode: "ONCHAIN_REVERT" },
      expectedCode: "ONCHAIN_REVERT",
    },
    {
      operation: { status: "received", errorCode: null },
      expectedCode: "SUBMISSION_UNKNOWN",
    },
    {
      operation: { status: "authorized", errorCode: null },
      expectedCode: "SUBMISSION_UNKNOWN",
    },
    {
      operation: { status: "submission_unknown", errorCode: null },
      expectedCode: "SUBMISSION_UNKNOWN",
    },
  ] as const;

  for (const [index, testCase] of cases.entries()) {
    const repository = new StubOperationRepository(`replay-error-${index}`, false, testCase.operation);
    const service = new DefaultChannelApiTagService({
      config: createConfig(),
      capabilitiesService: new StubCapabilitiesService(createCapabilities()),
      operationRepository: repository,
      publicClient: createPublicClientStub() as never,
      submitterSigner: createSubmitterSigner(),
    });

    await assert.rejects(
      async () => service.submitTag("AlphaChannel", body, `request-replay-${index}`, "idem-1"),
      (error: unknown) => {
        assert.equal(extractErrorCode(error), testCase.expectedCode);
        return true;
      },
    );
  }
});

test("submitTag replays submitted and completed operations from persisted state", async () => {
  const { body, tagger } = await createSponsoredBody({ mode: "asserted" });

  const submittedService = new DefaultChannelApiTagService({
    config: createConfig(),
    capabilitiesService: new StubCapabilitiesService(createCapabilities()),
    operationRepository: new StubOperationRepository("replay-submitted", false, {
      status: "submitted",
      txHash: TX_HASH,
    }),
    publicClient: createPublicClientStub() as never,
    submitterSigner: createSubmitterSigner(),
  });

  const submittedResponse = await submittedService.submitTag(
    "AlphaChannel",
    body,
    "request-replay-submitted",
    "idem-1",
  );

  assert.equal(submittedResponse.statusCode, 202);
  assert.equal(submittedResponse.body.status, "submitted");
  assert.equal(submittedResponse.body.txHash, TX_HASH);
  assert.equal(submittedResponse.body.tagger, tagger.address);

  const completedService = new DefaultChannelApiTagService({
    config: createConfig(),
    capabilitiesService: new StubCapabilitiesService(createCapabilities()),
    operationRepository: new StubOperationRepository("replay-completed", false, {
      status: "completed",
      finalityStatus: "finalized",
      txHash: TX_HASH,
    }),
    publicClient: createPublicClientStub({
      async getTransactionReceipt() {
        return {
          blockHash: BLOCK_HASH,
          blockNumber: 100n,
          logs: [
            createTaggingRecordCreatedV2Log(7n),
            createTaggingRecordUpdatedLog(7n),
            createTaggingRecordCreatedLog(9n),
          ],
          status: "success",
        };
      },
    }) as never,
    submitterSigner: createSubmitterSigner(),
  });

  const completedResponse = await completedService.submitTag(
    "AlphaChannel",
    body,
    "request-replay-completed",
    "idem-1",
  );

  assert.equal(completedResponse.statusCode, 200);
  assert.equal(completedResponse.body.status, "completed");
  assert.equal(completedResponse.body.finality?.status, "finalized");
  assert.deepEqual(completedResponse.body.taggingRecordIds, ["7", "9"]);
});
