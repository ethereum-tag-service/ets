import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { toFunctionSelector } from "viem";
import {
  channelApiErrorCodeValues,
  contractErrorMappings,
  createChannelApiError,
  extractChannelApiErrorSelector,
  mapContractErrorSelectorToChannelApiError,
  offchainOnlyChannelApiErrorCodes,
  targetDataContractErrorEntries,
} from "../dist/index.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const abiRoot = path.resolve(__dirname, "../../contracts/src/abi-data");

function loadAbiErrors(filename) {
  const abi = JSON.parse(readFileSync(path.join(abiRoot, filename), "utf8"));
  return abi
    .filter((item) => item.type === "error")
    .map((item) => `${item.name}(${(item.inputs ?? []).map((input) => input.type).join(",")})`);
}

test("maps critical selectors to the expected public error codes", () => {
  const stalePlan = mapContractErrorSelectorToChannelApiError(
    toFunctionSelector("StalePolicyRevision(address,uint64,uint64)"),
    "request-1",
  );
  const requestSize = mapContractErrorSelectorToChannelApiError(
    toFunctionSelector("TagsPerRecordLimitExceeded(address,uint32,uint32)"),
    "request-2",
  );
  const attestation = mapContractErrorSelectorToChannelApiError(
    toFunctionSelector("RequestHashMismatch(bytes32,bytes32)"),
    "request-3",
  );

  assert.equal(stalePlan?.code, "STALE_PLAN");
  assert.equal(requestSize?.code, "REQUEST_SIZE_EXCEEDED");
  assert.equal(attestation?.code, "ATTESTATION_MISMATCH");
});

test("maps the frozen target-data selectors to the documented codes", () => {
  const expectedCodes = {
    "InvalidTargetDataEnvelope(uint256,uint16,uint256)": "BAD_REQUEST",
    "TargetDataSizeExceeded(uint256,uint256)": "REQUEST_SIZE_EXCEEDED",
    "TargetDataBatchSizeExceeded(uint256)": "REQUEST_SIZE_EXCEEDED",
    "TooManyTaggingInputs(uint256)": "REQUEST_SIZE_EXCEEDED",
  };

  assert.deepEqual(Object.fromEntries(targetDataContractErrorEntries), expectedCodes);
  for (const [signature, code] of Object.entries(expectedCodes)) {
    const mapped = mapContractErrorSelectorToChannelApiError(toFunctionSelector(signature), "request-td");
    assert.equal(mapped?.code, code, signature);
    assert.equal(mapped?.reason?.signature, signature);
  }
});

test("maps UnauthorizedCaller selector to a typed ChannelApiError", () => {
  const selector = toFunctionSelector("UnauthorizedCaller(address,address)");
  const mapped = mapContractErrorSelectorToChannelApiError(selector, "request-unauth");

  assert.ok(mapped, "UnauthorizedCaller selector should map to a ChannelApiError");
  assert.equal(mapped?.code, "ONCHAIN_REVERT");
  assert.equal(mapped?.requestId, "request-unauth");
  assert.equal(mapped?.reason?.selector, selector.toLowerCase());
  assert.equal(mapped?.reason?.signature, "UnauthorizedCaller(address,address)");
});

test("extracts revert selectors from nested viem-style error objects", () => {
  const selector = extractChannelApiErrorSelector({
    cause: {
      data: "0x7d7d3f5c00000000000000000000000000000000000000000000000000000000",
    },
  });

  assert.equal(selector, "0x7d7d3f5c");
});

test("keeps the frozen target-data error signatures present in the regenerated ETS ABI", () => {
  // The four spec-§10 errors live in ETS Core since ets-ount.5. The pinned
  // targetDataContractErrorEntries must stay in lockstep with the ABI.
  const etsAbiErrors = new Set(loadAbiErrors("ETS.abi.json"));
  for (const [signature] of targetDataContractErrorEntries) {
    assert.ok(etsAbiErrors.has(signature), `${signature} missing from ETS.abi.json`);
  }
});

test("covers every typed contract error selector used by channel API execution", () => {
  const targetDataSignatures = new Set(targetDataContractErrorEntries.map(([signature]) => signature));
  const expectedSignatures = new Set([
    ...loadAbiErrors("ChannelApiPolicyPlugin.abi.json"),
    ...loadAbiErrors("ETSChannel.abi.json"),
    ...loadAbiErrors("ChannelApiSettlementRouter.abi.json"),
    // ETS Core errors the Channel API maps: the provenance floor plus the
    // frozen target-data errors (AUTONOMOUS-TARGET-DATA-SPEC.md §10, in the
    // ABI since ets-ount.5).
    ...loadAbiErrors("ETS.abi.json").filter(
      (signature) => signature.startsWith("ProvenanceFloorViolated(") || targetDataSignatures.has(signature),
    ),
  ]);
  const mappedSignatures = new Set(contractErrorMappings.map((entry) => entry.signature));

  assert.deepEqual([...expectedSignatures].sort(), [...mappedSignatures].sort());
});

test("keeps every public ChannelApiError code reachable via selector maps or offchain fast-rejects", () => {
  const reachableCodes = new Set([
    ...contractErrorMappings.map((entry) => entry.code),
    ...offchainOnlyChannelApiErrorCodes,
  ]);

  assert.deepEqual([...reachableCodes].sort(), [...channelApiErrorCodeValues].sort());
});

test("creates schema-valid ChannelApiError payloads", () => {
  const error = createChannelApiError({
    code: "SUBMISSION_UNKNOWN",
    requestId: "request-9",
    operationId: "operation-9",
  });

  assert.equal(error.code, "SUBMISSION_UNKNOWN");
  assert.equal(error.operationId, "operation-9");
});
