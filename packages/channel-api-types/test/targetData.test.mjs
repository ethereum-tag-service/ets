import assert from "node:assert/strict";
import test from "node:test";
import { encodeAbiParameters, keccak256, parseAbiParameters } from "viem";
import {
  EMPTY_TARGET_DATA_ENVELOPE,
  MAX_TAGGING_INPUTS_PER_TX,
  MAX_TARGET_DATA_BYTES_PER_INPUT,
  MAX_TARGET_DATA_BYTES_PER_TX,
  channelApiHashFixtures,
  encodeExtendedTagExecutionPayload,
  extendedInputsHashFixtures,
  hashExtendedTagExecutionPayload,
  hashTargetData,
  maxSizeTargetMetadataBytes,
  targetDataByteLength,
  targetDataEnvelopeRejectionFixtures,
  targetDataViolationErrorCodes,
  validateTargetDataBatch,
  validateTargetDataEnvelope,
} from "../dist/index.js";

test("extended inputsHash fixtures are self-consistent", () => {
  for (const fixture of extendedInputsHashFixtures) {
    assert.equal(
      hashExtendedTagExecutionPayload(fixture.payload),
      fixture.expected.inputsHash,
      `inputsHash drift for ${fixture.name}`,
    );
    assert.equal(fixture.payload.inputs.length, fixture.expected.targetDataHashes.length);
    fixture.payload.inputs.forEach((input, index) => {
      assert.equal(
        hashTargetData(input.targetData),
        fixture.expected.targetDataHashes[index],
        `targetDataHash drift for ${fixture.name}[${index}]`,
      );
    });
  }
});

test("extended encoding pins the wrapped outer-tuple form, not the bare array", () => {
  const fixture = extendedInputsHashFixtures.find((entry) => entry.name === "metadata-v0-generic-web");
  const bareArrayAbi = parseAbiParameters(
    "(string targetURI, string[] tagStrings, string recordType, uint16 targetDataVersion, bytes targetData)[]",
  );
  const bare = encodeAbiParameters(bareArrayAbi, [fixture.payload.inputs]);
  const wrapped = encodeExtendedTagExecutionPayload(fixture.payload);

  assert.notEqual(wrapped, bare, "wrapped and bare encodings must differ by the extra offset word");
  assert.equal(keccak256(wrapped), fixture.expected.inputsHash);
  assert.notEqual(keccak256(bare), fixture.expected.inputsHash);
});

test("hash fixtures pin the extended payload encoding", () => {
  for (const fixture of channelApiHashFixtures) {
    assert.equal(hashExtendedTagExecutionPayload(fixture.payload), fixture.expected.inputsHash);
  }
});

test("max-size fixtures sit exactly on the consensus caps", () => {
  assert.equal(targetDataByteLength(maxSizeTargetMetadataBytes), MAX_TARGET_DATA_BYTES_PER_INPUT);

  const batch = extendedInputsHashFixtures.find((entry) => entry.name === "max-size-batch");
  assert.equal(batch.payload.inputs.length, MAX_TAGGING_INPUTS_PER_TX);
  const total = batch.payload.inputs.reduce((sum, input) => sum + targetDataByteLength(input.targetData), 0);
  assert.equal(total, MAX_TARGET_DATA_BYTES_PER_TX);
  assert.deepEqual(validateTargetDataBatch(batch.payload.inputs), []);
});

test("envelope validation enforces version-0-iff-empty and the per-input cap", () => {
  assert.deepEqual(validateTargetDataEnvelope(EMPTY_TARGET_DATA_ENVELOPE), []);
  assert.deepEqual(validateTargetDataEnvelope({ targetDataVersion: 1, targetData: "0x7b" }), []);
  assert.deepEqual(validateTargetDataEnvelope({ targetDataVersion: 65535, targetData: "0x7b" }), []);

  for (const fixture of targetDataEnvelopeRejectionFixtures) {
    const violations = validateTargetDataEnvelope(
      { targetDataVersion: fixture.targetDataVersion, targetData: fixture.targetData },
      3,
    );
    assert.equal(violations.length, 1, `expected one violation for ${fixture.name}`);
    assert.equal(violations[0].error, fixture.expectedError, fixture.name);
    assert.equal(violations[0].inputIndex, 3, fixture.name);
  }

  const oversize = validateTargetDataEnvelope({
    targetDataVersion: 1,
    targetData: `0x${"61".repeat(MAX_TARGET_DATA_BYTES_PER_INPUT + 1)}`,
  });
  assert.deepEqual(oversize, [
    { error: "TargetDataSizeExceeded", inputIndex: 0, length: MAX_TARGET_DATA_BYTES_PER_INPUT + 1 },
  ]);
});

test("batch validation enforces the transaction aggregates", () => {
  const tooMany = validateTargetDataBatch(
    Array.from({ length: MAX_TAGGING_INPUTS_PER_TX + 1 }, () => EMPTY_TARGET_DATA_ENVELOPE),
  );
  assert.deepEqual(tooMany, [{ error: "TooManyTaggingInputs", count: 11 }]);

  // 8 x 2,048 + 1 x 1 byte = 16,385 bytes across 9 inputs: every envelope is
  // individually valid, only the transaction aggregate trips.
  const overAggregate = validateTargetDataBatch([
    ...Array.from({ length: 8 }, () => ({ targetDataVersion: 1, targetData: maxSizeTargetMetadataBytes })),
    { targetDataVersion: 1, targetData: "0x61" },
  ]);
  assert.deepEqual(overAggregate, [
    { error: "TargetDataBatchSizeExceeded", totalLength: MAX_TARGET_DATA_BYTES_PER_TX + 1 },
  ]);

  // A version-0 envelope contributes 0 bytes and still counts as one input.
  const emptyOnly = validateTargetDataBatch(
    Array.from({ length: MAX_TAGGING_INPUTS_PER_TX }, () => EMPTY_TARGET_DATA_ENVELOPE),
  );
  assert.deepEqual(emptyOnly, []);
});

test("violations map onto the existing channel API error-code conventions", () => {
  assert.deepEqual(targetDataViolationErrorCodes, {
    InvalidTargetDataEnvelope: "BAD_REQUEST",
    TargetDataSizeExceeded: "REQUEST_SIZE_EXCEEDED",
    TargetDataBatchSizeExceeded: "REQUEST_SIZE_EXCEEDED",
    TooManyTaggingInputs: "REQUEST_SIZE_EXCEEDED",
  });
});
