import assert from "node:assert/strict";
import test from "node:test";
import { encodeAbiParameters, parseAbiParameters } from "viem";
import {
  encodeExtendedTagExecutionPayload,
  encodeTargetMetadataV0,
  maxSizeTargetMetadataBytes,
  targetDataByteLength,
} from "../dist/index.js";

// The pre-cutover 3-field payload encoding, inlined as an analytic baseline
// only. The shared package deleted the legacy encoder with the ets-ount.7
// cutover; this test still needs its byte count to price the delta against
// the ADR-002 measured baseline.
const legacyTagExecutionPayloadAbi = parseAbiParameters(
  "((string targetURI, string[] tagStrings, string recordType)[] inputs)",
);

function encodeLegacyTagExecutionPayload(payload) {
  return encodeAbiParameters(legacyTagExecutionPayloadAbi, [payload]);
}

/**
 * ADR-002 §"Current-path baseline and provisional budgets" regression gate,
 * re-run with the REAL extended encoding (spec §4.1) now that exact calldata
 * bytes are computable. Gas is estimated with the ADR's own method — calldata
 * gas-pricing deltas over the measured 2026-10-23 baseline — plus the known
 * event/hashing costs of the frozen TargetDataObserved emission (spec §5.1).
 * ets-ount.5/.13 replace these estimates with onchain measurements.
 *
 * Baseline (no metadata, fresh Target+Tag+Record per input, SELF request):
 * | records | calldata bytes | gas |
 * |  1 | 1,284 |   784,647 |
 * |  5 | 2,820 | 2,910,533 |
 * | 10 | 5,060 | 5,864,594 |
 *
 * Calldata pricing: 16 gas/nonzero byte, 4 gas/zero byte. EIP-7623 floor
 * pricing (live on Base since Isthmus) never binds here because execution gas
 * dominates every scenario, so the standard schedule prices the margin.
 */
const BASELINE = {
  1: { calldataBytes: 1284, gas: 784_647 },
  5: { calldataBytes: 2820, gas: 2_910_533 },
  10: { calldataBytes: 5060, gas: 5_864_594 },
};

const BUDGETS = {
  typicalPayloadBytes: 512,
  tenRecordTypicalGas: 7_000_000,
  largestLegalGas: 8_000_000,
  largestLegalCalldataBytes: 24 * 1024,
  incrementalGasPer2KiB: 75_000,
};

const typicalMetadataBytes = (() => {
  const make = (pad) => ({
    title: "Typical observation",
    extensions: { "https://ets.xyz/fixtures/pad/v1": { pad } },
  });
  const empty = encodeTargetMetadataV0(make(""));
  return encodeTargetMetadataV0(make("a".repeat(BUDGETS.typicalPayloadBytes - targetDataByteLength(empty))));
})();

function calldataGas(hex) {
  let gas = 0;
  for (let i = 2; i < hex.length; i += 2) {
    gas += hex.slice(i, i + 2) === "00" ? 4 : 16;
  }
  return gas;
}

function byteLength(hex) {
  return (hex.length - 2) / 2;
}

function makeInputs(records, envelopeFor) {
  return Array.from({ length: records }, (_, i) => {
    const [targetDataVersion, targetData] = envelopeFor(i);
    return {
      targetURI: `https://example.com/articles/${String(i).padStart(5, "0")}`,
      tagStrings: [`#tag${String(i).padStart(5, "0")}`],
      recordType: "bookmark",
      targetDataVersion,
      targetData,
    };
  });
}

// TargetDataObserved emission estimate per non-empty observation: LOG4
// (375 + 3 x 375 topic gas) + 8 gas per byte of non-indexed data
// (attributionMode + version + hash + bytes head/length + padded payload)
// + keccak256 of the payload + ~500 gas envelope-check/copy overhead.
function observationGas(payloadBytes) {
  const paddedWords = Math.ceil(payloadBytes / 32);
  const logData = 160 + paddedWords * 32;
  return 1500 + logData * 8 + (30 + 6 * paddedWords) + 500;
}

function scenario(name, records, envelopeFor) {
  const inputs = makeInputs(records, envelopeFor);
  const legacy = encodeLegacyTagExecutionPayload({
    inputs: inputs.map(({ targetURI, tagStrings, recordType }) => ({ targetURI, tagStrings, recordType })),
  });
  const extended = encodeExtendedTagExecutionPayload({ inputs });

  const calldataDeltaBytes = byteLength(extended) - byteLength(legacy);
  const calldataDeltaGas = calldataGas(extended) - calldataGas(legacy);
  const emissionGas = inputs
    .filter((input) => input.targetDataVersion !== 0)
    .reduce((sum, input) => sum + observationGas(targetDataByteLength(input.targetData)), 0);

  const base = BASELINE[records];
  return {
    name,
    records,
    targetDataBytes: inputs.reduce((sum, input) => sum + targetDataByteLength(input.targetData), 0),
    calldataBytes: base.calldataBytes + calldataDeltaBytes,
    estimatedGas: base.gas + calldataDeltaGas + emissionGas,
    deltaGas: calldataDeltaGas + emissionGas,
  };
}

const empty = () => [0, "0x"];
const typical = () => [1, typicalMetadataBytes];
const max = () => [1, maxSizeTargetMetadataBytes];
// Largest legal 10-record transaction: 8 x 2,048-byte observations + 2 empty
// envelopes = 16,384 bytes, the spec §9 transaction cap.
const maxCapped = (i) => (i < 8 ? [1, maxSizeTargetMetadataBytes] : [0, "0x"]);

const matrix = [
  scenario("1-record empty", 1, empty),
  scenario("1-record typical-512B", 1, typical),
  scenario("1-record max-2048B", 1, max),
  scenario("5-record empty", 5, empty),
  scenario("5-record typical-512B", 5, typical),
  scenario("5-record max-2048B", 5, max),
  scenario("10-record empty", 10, empty),
  scenario("10-record typical-512B", 10, typical),
  scenario("10-record largest-legal-16384B", 10, maxCapped),
];

test("extended-encoding 1/5/10 matrix confirms the ADR-002 provisional budgets", () => {
  console.log("| scenario | records | target-data bytes | est. calldata bytes | est. gas | delta vs baseline |");
  console.log("|---|---:|---:|---:|---:|---:|");
  for (const row of matrix) {
    console.log(
      `| ${row.name} | ${row.records} | ${row.targetDataBytes.toLocaleString("en-US")} | ${row.calldataBytes.toLocaleString("en-US")} | ${row.estimatedGas.toLocaleString("en-US")} | +${row.deltaGas.toLocaleString("en-US")} |`,
    );
  }

  assert.equal(targetDataByteLength(typicalMetadataBytes), BUDGETS.typicalPayloadBytes);

  const tenTypical = matrix.find((row) => row.name === "10-record typical-512B");
  assert.ok(
    tenTypical.estimatedGas <= BUDGETS.tenRecordTypicalGas,
    `10-record typical ${tenTypical.estimatedGas} exceeds ${BUDGETS.tenRecordTypicalGas}`,
  );

  const largestLegal = matrix.find((row) => row.name === "10-record largest-legal-16384B");
  assert.ok(
    largestLegal.estimatedGas <= BUDGETS.largestLegalGas,
    `largest legal ${largestLegal.estimatedGas} exceeds ${BUDGETS.largestLegalGas}`,
  );
  assert.ok(
    largestLegal.calldataBytes <= BUDGETS.largestLegalCalldataBytes,
    `largest legal calldata ${largestLegal.calldataBytes} exceeds ${BUDGETS.largestLegalCalldataBytes}`,
  );

  // Incremental cost of one 2 KiB observation versus the otherwise identical
  // empty-envelope transaction.
  const oneMax = matrix.find((row) => row.name === "1-record max-2048B");
  const oneEmpty = matrix.find((row) => row.name === "1-record empty");
  const incremental = oneMax.estimatedGas - oneEmpty.estimatedGas;
  console.log(`incremental gas per 2 KiB observation: ${incremental.toLocaleString("en-US")}`);
  assert.ok(
    incremental <= BUDGETS.incrementalGasPer2KiB,
    `incremental ${incremental} exceeds ${BUDGETS.incrementalGasPer2KiB}`,
  );
});
