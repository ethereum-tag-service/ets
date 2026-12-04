import assert from "node:assert/strict";
import test from "node:test";
import { privateKeyToAccount } from "viem/accounts";
import {
  ChannelApiErrorException,
  HASH_FIXTURE_VERSION,
  attributionRank,
  hashExtendedTagExecutionPayload,
  meetsFloor,
  resolveAuthorizedTagRequest,
  toAuthorizedTagRequestTypedData,
  toDelegationTypedData,
  verifyAuthorizedTagRequestSignature,
  verifyDelegationSignature,
} from "../dist/index.js";

const tagger = privateKeyToAccount("0x59c6995e998f97a5a0044976f4d4bd4b8a6cf4c1d6d17c8d0dfc4fc5b7d3cf11");
const channelSigner = privateKeyToAccount("0x8b3a350cf5c34c9194ca3a545d12d1af5d7d92a9f5b6fc6b7a3e02aa527969b5");
const routerCaller = privateKeyToAccount("0x0dbbe8e4d2c74f5c2c3a44f4ab79f6dfdeed2a1a278e6b8980c97c7c1b3e76a1");
const randomCaller = privateKeyToAccount("0x47e179ec1974887d0d01ff2dbf897e71b76e6978d1ef434a3d7909f6eae625c0");

const requestId = "test-request-id";
const policyPlugin = "0x3333333333333333333333333333333333333333";

function baseBody(overrides = {}) {
  const payload = {
    inputs: [
      {
        targetURI: "https://ets.xyz/channel-api/auth-test",
        tagStrings: ["#auth"],
        recordType: "bookmark",
        targetDataVersion: 0,
        targetData: "0x",
      },
    ],
  };

  return {
    request: {
      requestVersion: 1,
      channel: "0x1111111111111111111111111111111111111111",
      action: 0,
      attributionModeClaim: 2,
      tagger: tagger.address,
      inputsHash: hashExtendedTagExecutionPayload(payload),
      maxTotalFeeWei: "100000000000000000",
      deadline: 1_900_000_000,
      chainId: 84532,
      clientRequestId: "auth-test",
      policyRevision: "7",
      ...overrides,
    },
    payload,
    auth: {
      requestSignature: "0x",
    },
  };
}

function baseSnapshot(caller = randomCaller.address) {
  return {
    policyPlugin,
    caller,
    currentTimestamp: 1_800_000_000,
    taggerEpoch: "4",
    signerValidUntilByAddress: {
      [channelSigner.address]: 1_800_000_100,
    },
    routerSubmitterValidUntilByAddress: {
      [routerCaller.address]: 1_800_000_100,
    },
  };
}

async function expectChannelApiError(runner, expectedCode) {
  try {
    await runner;
    assert.fail(`Expected ${expectedCode}`);
  } catch (error) {
    assert.ok(error instanceof ChannelApiErrorException);
    assert.equal(error.channelApiError.code, expectedCode);
    return error;
  }
}

test("verifies ETSChannel request signatures and delegation signatures in their own domains", async () => {
  const body = baseBody();
  const requestSignature = await tagger.signTypedData({
    account: tagger,
    ...toAuthorizedTagRequestTypedData(body.request),
  });

  const delegation = {
    version: 1,
    tagger: tagger.address,
    channel: body.request.channel,
    validUntil: 1_900_000_000,
    epoch: "4",
    chainId: body.request.chainId,
  };
  const delegationSignature = await tagger.signTypedData({
    account: tagger,
    ...toDelegationTypedData(policyPlugin, delegation),
  });

  assert.equal(await verifyAuthorizedTagRequestSignature(body.request, requestSignature, tagger.address), true);
  assert.equal(await verifyDelegationSignature(policyPlugin, delegation, delegationSignature, tagger.address), true);
  assert.equal(await verifyAuthorizedTagRequestSignature(body.request, delegationSignature, tagger.address), false);
  assert.equal(await verifyDelegationSignature(policyPlugin, delegation, requestSignature, tagger.address), false);
});

test("verifyAuthorizedTagRequestSignature throws ChannelApiErrorException on malformed input", async () => {
  const body = baseBody();
  const error = await expectChannelApiError(
    verifyAuthorizedTagRequestSignature(body.request, "0xnot-a-valid-hex-signature", tagger.address),
    "SIGNATURE_INVALID",
  );
  assert.equal(error.channelApiError.reason?.domain, "AuthorizedTagRequest");
  assert.equal(typeof error.channelApiError.reason?.cause, "string");
});

test("verifyDelegationSignature throws ChannelApiErrorException on malformed input", async () => {
  const delegation = {
    version: 1,
    tagger: tagger.address,
    channel: "0x1111111111111111111111111111111111111111",
    validUntil: 1_900_000_000,
    epoch: "4",
    chainId: 84532,
  };
  const error = await expectChannelApiError(
    verifyDelegationSignature(policyPlugin, delegation, "0xnot-a-valid-hex-signature", tagger.address),
    "DELEGATION_INVALID",
  );
  assert.equal(error.channelApiError.reason?.domain, "Delegation");
  assert.equal(typeof error.channelApiError.reason?.cause, "string");
});

test("resolves IMPLICIT_SELF from an empty-signature direct call", async () => {
  const body = baseBody({ attributionModeClaim: 3 });
  const resolved = await resolveAuthorizedTagRequest(body, baseSnapshot(tagger.address), requestId);

  assert.equal(resolved.fundingMode, "direct");
  assert.equal(resolved.attributionMode, "implicit-self");
  assert.equal(resolved.implicitSelf, true);
});

test("resolves SELF when the tagger signs the request", async () => {
  const body = baseBody();
  body.auth.requestSignature = await tagger.signTypedData({
    account: tagger,
    ...toAuthorizedTagRequestTypedData(body.request),
  });

  const resolved = await resolveAuthorizedTagRequest(body, baseSnapshot(randomCaller.address), requestId);
  assert.equal(resolved.fundingMode, "sponsored");
  assert.equal(resolved.attributionMode, "self");
  assert.equal(resolved.recoveredSigner, tagger.address);
});

test("resolves ASSERTED when an authorized channel signer signs the request", async () => {
  const body = baseBody({ attributionModeClaim: 0 });
  body.auth.requestSignature = await channelSigner.signTypedData({
    account: channelSigner,
    ...toAuthorizedTagRequestTypedData(body.request),
  });

  const resolved = await resolveAuthorizedTagRequest(body, baseSnapshot(randomCaller.address), requestId);
  assert.equal(resolved.fundingMode, "sponsored");
  assert.equal(resolved.attributionMode, "asserted");
  assert.equal(resolved.recoveredSigner, channelSigner.address);
});

test("resolves DELEGATED when an authorized signer and a valid delegation are both present", async () => {
  const body = baseBody({ attributionModeClaim: 1 });
  body.auth.requestSignature = await channelSigner.signTypedData({
    account: channelSigner,
    ...toAuthorizedTagRequestTypedData(body.request),
  });
  body.auth.delegation = {
    version: 1,
    tagger: tagger.address,
    channel: body.request.channel,
    validUntil: 1_900_000_000,
    epoch: "4",
    chainId: body.request.chainId,
  };
  body.auth.delegationSignature = await tagger.signTypedData({
    account: tagger,
    ...toDelegationTypedData(policyPlugin, body.auth.delegation),
  });

  const resolved = await resolveAuthorizedTagRequest(body, baseSnapshot(randomCaller.address), requestId);
  assert.equal(resolved.attributionMode, "delegated");
  assert.equal(resolved.recoveredSigner, channelSigner.address);
  assert.equal(resolved.recoveredDelegationSigner, tagger.address);
});

test("fast-rejects expired request deadlines", async () => {
  const body = baseBody({ deadline: 1_700_000_000 });
  await expectChannelApiError(
    resolveAuthorizedTagRequest(body, baseSnapshot(tagger.address), requestId),
    "SIGNATURE_EXPIRED",
  );
});

test("fast-rejects expired router submitters when there is no request signature", async () => {
  const body = baseBody();
  const snapshot = {
    ...baseSnapshot(routerCaller.address),
    routerSubmitterValidUntilByAddress: {
      [routerCaller.address]: 1_700_000_000,
    },
  };

  await expectChannelApiError(resolveAuthorizedTagRequest(body, snapshot, requestId), "SUBMITTER_EXPIRED");
});

test("fast-rejects unauthorized callers with no signature path", async () => {
  const body = baseBody();
  await expectChannelApiError(
    resolveAuthorizedTagRequest(body, baseSnapshot(randomCaller.address), requestId),
    "SUBMITTER_NOT_AUTHORIZED",
  );
});

test("fast-rejects expired authorized signers", async () => {
  const body = baseBody({ attributionModeClaim: 0 });
  body.auth.requestSignature = await channelSigner.signTypedData({
    account: channelSigner,
    ...toAuthorizedTagRequestTypedData(body.request),
  });

  const snapshot = {
    ...baseSnapshot(randomCaller.address),
    signerValidUntilByAddress: {
      [channelSigner.address]: 1_700_000_000,
    },
  };

  await expectChannelApiError(resolveAuthorizedTagRequest(body, snapshot, requestId), "SIGNER_EXPIRED");
});

test("rejects attribution mode claim mismatches", async () => {
  const body = baseBody({ attributionModeClaim: 2 });
  body.auth.requestSignature = await channelSigner.signTypedData({
    account: channelSigner,
    ...toAuthorizedTagRequestTypedData(body.request),
  });

  await expectChannelApiError(
    resolveAuthorizedTagRequest(body, baseSnapshot(randomCaller.address), requestId),
    "SIGNATURE_INVALID",
  );
});

test("rejects a captured request signature when clientRequestId is mutated", async () => {
  // Sign request A with the tagger's key, then attempt to reuse the same
  // signature with a different clientRequestId. clientRequestId is part of
  // the EIP-712 struct, so the signature MUST NOT verify for the mutated
  // request. This protects against an attacker capturing a sponsored
  // signature and replaying it under a different requestId to bypass the
  // SIGNATURE_REPLAYED guard rail.
  const requestA = baseBody({ clientRequestId: "auth-test-original" }).request;
  const requestB = { ...requestA, clientRequestId: "auth-test-mutated" };

  const signatureA = await tagger.signTypedData({
    account: tagger,
    ...toAuthorizedTagRequestTypedData(requestA),
  });

  // Sanity: the signature must verify for the request it was signed over.
  assert.equal(await verifyAuthorizedTagRequestSignature(requestA, signatureA, tagger.address), true);

  // The mutated request must NOT verify against the captured signature.
  assert.equal(await verifyAuthorizedTagRequestSignature(requestB, signatureA, tagger.address), false);
});

test("HASH_FIXTURE_VERSION is pinned so cross-language consumers must opt into hash drift", () => {
  // Bumping this constant signals a breaking change in the canonical hash surface.
  // Keep this assertion in lockstep with the version exported from src/hashFixtures.ts.
  // Version 2: the ets-ount.7 cutover to the extended target-data payload encoding.
  assert.equal(HASH_FIXTURE_VERSION, 2);
});

test("meetsFloor encodes the Provenance Floor strength order across all 4x4 attribution combinations", () => {
  // Rank ordering: asserted(0) < delegated(1) < self(2) == implicit-self(2).
  assert.equal(attributionRank.asserted, 0);
  assert.equal(attributionRank.delegated, 1);
  assert.equal(attributionRank.self, 2);
  assert.equal(attributionRank["implicit-self"], 2);

  const modes = ["asserted", "delegated", "self", "implicit-self"];
  for (const submitted of modes) {
    for (const floor of modes) {
      const expected = attributionRank[submitted] >= attributionRank[floor];
      assert.equal(
        meetsFloor(submitted, floor),
        expected,
        `meetsFloor("${submitted}", "${floor}") should be ${expected}`,
      );
    }
  }

  // Spot-check the canonical cases the constitution highlights.
  assert.equal(meetsFloor("self", "implicit-self"), true);
  assert.equal(meetsFloor("implicit-self", "self"), true);
  assert.equal(meetsFloor("delegated", "self"), false);
  assert.equal(meetsFloor("asserted", "delegated"), false);
  assert.equal(meetsFloor("self", "asserted"), true);
});
