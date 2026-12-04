import assert from "node:assert/strict";
import test from "node:test";
import {
  type AuthorizedTagRequest,
  type TagExecutionPayload,
  hashExtendedTagExecutionPayload,
  toAuthorizedTagRequestTypedData,
  verifyAuthorizedTagRequestSignature,
} from "@ethereum-tag-service/channel-api-types";
import { type Hex, parseTransaction } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { loadChannelApiConfig } from "../config/index.js";
import { getNamedChannelApiSignerConfig } from "../config/signers.js";
import { createSubmitterSigner, createTreasurySigner } from "./factory.js";
import { checkChannelApiSignerHealth } from "./health.js";
import { type RemoteSignerBackend, assertRemoteContext } from "./remote.js";

const LOCAL_SUBMITTER_KEY = "0x59c6995e998f97a5a0044976f4d4bd4b8a6cf4c1d6d17c8d0dfc4fc5b7d3cf11";
const LOCAL_TREASURY_KEY = "0x8b3a350cf5c34c9194ca3a545d12d1af5d7d92a9f5b6fc6b7a3e02aa527969b5";
const REMOTE_SUBMITTER_KEY = "0x47e179ec1974887d0d01ff2dbf897e71b76e6978d1ef434a3d7909f6eae625c0";
const REMOTE_REF = "projects/demo/locations/global/keyRings/ring/cryptoKeys/submitter/cryptoKeyVersions/1";

function createPayload(): TagExecutionPayload {
  return {
    inputs: [
      {
        targetURI: "https://ets.xyz/targets/alpha",
        tagStrings: ["alpha", "beta"],
        recordType: "bookmark",
        targetDataVersion: 0,
        targetData: "0x",
      },
    ],
  };
}

function createAuthorizedRequest(tagger: `0x${string}`): AuthorizedTagRequest {
  const payload = createPayload();

  return {
    requestVersion: 1,
    channel: "0x1111111111111111111111111111111111111111",
    action: 0,
    attributionModeClaim: 2,
    tagger,
    inputsHash: hashExtendedTagExecutionPayload(payload),
    maxTotalFeeWei: "1000",
    deadline: 1_893_456_000,
    chainId: 84532,
    clientRequestId: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    policyRevision: "1",
  };
}

function createProbeTransaction(address: `0x${string}`) {
  return {
    type: "eip1559" as const,
    chainId: 84532,
    to: address,
    value: 0n,
    gas: 21_000n,
    nonce: 0,
    maxFeePerGas: 1n,
    maxPriorityFeePerGas: 1n,
  };
}

function createTestConfig(env: NodeJS.ProcessEnv = {}) {
  return loadChannelApiConfig({
    NODE_ENV: "test",
    CHANNEL_API_ENV: "development",
    CHANNEL_API_ENABLED: "false",
    CHAIN_ID: "84532",
    ETS_CHANNEL_API_KEY: LOCAL_SUBMITTER_KEY,
    ETS_CHANNEL_API_TREASURY_KEY: LOCAL_TREASURY_KEY,
    ...env,
  });
}

function createRemoteBackend(privateKey: Hex): RemoteSignerBackend {
  const account = privateKeyToAccount(privateKey);

  return {
    async getAddress() {
      return account.address;
    },
    async signTransaction(_context, transaction) {
      return account.signTransaction(transaction);
    },
    async signTypedData(_context, typedData) {
      return account.signTypedData(typedData as never) as Promise<Hex>;
    },
  };
}

test("local submitter signer signs typed requests and transactions", async () => {
  const signer = createSubmitterSigner(createTestConfig());
  const expectedAccount = privateKeyToAccount(LOCAL_SUBMITTER_KEY);
  const request = createAuthorizedRequest(expectedAccount.address);

  const signature = await signer.signTypedData(toAuthorizedTagRequestTypedData(request));
  assert.equal(await verifyAuthorizedTagRequestSignature(request, signature, expectedAccount.address), true);

  const serialized = await signer.signTransaction(createProbeTransaction(expectedAccount.address));
  const parsed = parseTransaction(serialized);

  assert.equal(await signer.getAddress(), expectedAccount.address);
  assert.equal(parsed.to?.toLowerCase(), expectedAccount.address.toLowerCase());
  assert.equal(parsed.chainId, 84532);
});

test("remote submitter signer uses the same interface for typed requests and transactions", async () => {
  const remoteAccount = privateKeyToAccount(REMOTE_SUBMITTER_KEY);
  const config = createTestConfig({
    CHANNEL_API_SUBMITTER_SIGNER_KIND: "kms",
    CHANNEL_API_SUBMITTER_SIGNER_REF: REMOTE_REF,
    CHANNEL_API_SUBMITTER_SIGNER_REGION: "us-central1",
  });
  const signer = createSubmitterSigner(config, { remoteBackend: createRemoteBackend(REMOTE_SUBMITTER_KEY) });
  const request = createAuthorizedRequest(remoteAccount.address);

  const signature = await signer.signTypedData(toAuthorizedTagRequestTypedData(request));
  assert.equal(await verifyAuthorizedTagRequestSignature(request, signature, remoteAccount.address), true);

  const serialized = await signer.signTransaction(createProbeTransaction(remoteAccount.address));
  const parsed = parseTransaction(serialized);

  assert.equal(await signer.getAddress(), remoteAccount.address);
  assert.equal(parsed.to?.toLowerCase(), remoteAccount.address.toLowerCase());
  assert.equal(parsed.chainId, 84532);
});

test("treasury signer supports the same transaction interface directly", async () => {
  const signer = createTreasurySigner(createTestConfig());
  const expectedAccount = privateKeyToAccount(LOCAL_TREASURY_KEY);
  const serialized = await signer.signTransaction(createProbeTransaction(expectedAccount.address));
  const parsed = parseTransaction(serialized);

  assert.equal(await signer.getAddress(), expectedAccount.address);
  assert.equal(parsed.to?.toLowerCase(), expectedAccount.address.toLowerCase());
  assert.equal(parsed.chainId, 84532);
});

test("remote submitter signer without a backend fails as unavailable on first operation", async () => {
  const config = createTestConfig({
    CHANNEL_API_SUBMITTER_SIGNER_KIND: "kms",
    CHANNEL_API_SUBMITTER_SIGNER_REF: REMOTE_REF,
    CHANNEL_API_SUBMITTER_SIGNER_REGION: "us-central1",
  });
  const signer = createSubmitterSigner(config);

  await assert.rejects(
    async () => signer.getAddress(),
    (error: unknown) =>
      error instanceof Error &&
      error.name === "SubmitterSignerError" &&
      (error as { code?: string }).code === "unavailable",
  );
});

test("assertRemoteContext rejects missing remote reference and region", () => {
  const missingRemoteRef = getNamedChannelApiSignerConfig(
    createTestConfig({
      CHANNEL_API_SUBMITTER_SIGNER_KIND: "kms",
      CHANNEL_API_SUBMITTER_SIGNER_REGION: "us-central1",
    }),
    "submitter",
  );
  const missingRemoteRegion = getNamedChannelApiSignerConfig(
    createTestConfig({
      CHANNEL_API_SUBMITTER_SIGNER_KIND: "kms",
      CHANNEL_API_SUBMITTER_SIGNER_REF: REMOTE_REF,
    }),
    "submitter",
  );

  assert.throws(() => assertRemoteContext(missingRemoteRef), /missing its remote reference/);
  assert.throws(() => assertRemoteContext(missingRemoteRegion), /missing its remote region/);
});

test("production-like environments reject raw hex submitter keys", async () => {
  const config = createTestConfig({
    NODE_ENV: "production",
    CHANNEL_API_ENV: "production",
  });

  assert.throws(
    () => createSubmitterSigner(config),
    (error: unknown) =>
      error instanceof Error &&
      error.message === "submitter hex signer cannot use raw private keys in staging/production",
  );
});

test("signer health reports remote backend timeouts without leaking the signer reference", async () => {
  const config = createTestConfig({
    CHANNEL_API_SUBMITTER_SIGNER_KIND: "kms",
    CHANNEL_API_SUBMITTER_SIGNER_REF: REMOTE_REF,
    CHANNEL_API_SUBMITTER_SIGNER_REGION: "us-central1",
  });
  const hangingBackend: RemoteSignerBackend = {
    async getAddress() {
      return await new Promise(() => undefined);
    },
    async signTransaction() {
      return await new Promise(() => undefined);
    },
    async signTypedData() {
      return await new Promise(() => undefined);
    },
  };

  const report = await checkChannelApiSignerHealth(config, {
    remoteBackend: hangingBackend,
    operationTimeoutMs: 10,
  });

  assert.equal(report.status, "error");
  assert.equal(report.submitter.status, "error");
  assert.equal(report.submitter.reason, "timeout");
  assert.match(report.submitter.message ?? "", /timed out/);
  assert.equal((report.submitter.message ?? "").includes(REMOTE_REF), false);
});

test("signer health redacts remote references and malformed local keys from errors", async () => {
  const unavailableConfig = createTestConfig({
    CHANNEL_API_SUBMITTER_SIGNER_KIND: "kms",
    CHANNEL_API_SUBMITTER_SIGNER_REF: REMOTE_REF,
    CHANNEL_API_SUBMITTER_SIGNER_REGION: "us-central1",
  });
  const unavailableBackend: RemoteSignerBackend = {
    async getAddress() {
      throw new Error(`backend refused signer ${REMOTE_REF}`);
    },
    async signTransaction() {
      throw new Error(`backend refused signer ${REMOTE_REF}`);
    },
    async signTypedData() {
      throw new Error(`backend refused signer ${REMOTE_REF}`);
    },
  };
  const unavailableReport = await checkChannelApiSignerHealth(unavailableConfig, {
    remoteBackend: unavailableBackend,
  });

  assert.equal(unavailableReport.submitter.reason, "unavailable");
  assert.equal((unavailableReport.submitter.message ?? "").includes(REMOTE_REF), false);

  const malformedKey = "not-a-private-key";
  const malformedReport = await checkChannelApiSignerHealth(
    createTestConfig({
      ETS_CHANNEL_API_KEY: malformedKey,
    }),
  );

  assert.equal(malformedReport.submitter.reason, "misconfigured");
  assert.equal((malformedReport.submitter.message ?? "").includes(malformedKey), false);
  assert.match(malformedReport.submitter.message ?? "", /invalid private key/);
});
