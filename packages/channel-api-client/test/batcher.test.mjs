import assert from "node:assert/strict";
import test from "node:test";

import { genericWebTargetMetadataBytes, maxSizeTargetMetadataBytes } from "@ethereum-tag-service/channel-api-types";
import { createTagBatcher } from "../dist/index.js";

const stringToHex = (text) => `0x${Buffer.from(text, "utf8").toString("hex")}`;

const TAGGER_A = "0x1111111111111111111111111111111111111111";
const TAGGER_B = "0x2222222222222222222222222222222222222222";
const CHANNEL = "0x3333333333333333333333333333333333333333";

function makeInput(id, envelope = {}) {
  return {
    targetURI: `https://example.com/post/${id}`,
    tagStrings: [`#tag-${id}`],
    recordType: "discovery",
    targetDataVersion: 0,
    targetData: "0x",
    ...envelope,
  };
}

function jsonResponse(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

function tagResponseBody(operationId) {
  return {
    requestId: "req-1",
    operationId,
    status: "submitted",
    channelId: "1",
    taggingRecordIds: [],
    tagger: TAGGER_A,
    attribution: { mode: "asserted" },
    sponsor: { gasSponsor: TAGGER_A, feeSponsor: TAGGER_A },
    quote: {
      protocolFee: "0",
      pluginFees: [],
      totalWei: "0",
      tagCount: 0,
      maxTotalFeeWei: "0",
    },
    payment: { mode: "channel-sponsored" },
    index: { status: "pending" },
  };
}

function recordingFetch() {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    return jsonResponse(200, tagResponseBody(`op-${calls.length}`));
  };
  return { calls, fetchImpl };
}

function fakeSigner() {
  let count = 0;
  return async () => {
    count += 1;
    return `0x${"ab".repeat(32)}${count.toString(16).padStart(2, "0")}`;
  };
}

function baseOptions(overrides = {}) {
  return {
    channelApiUrl: "http://localhost:3010",
    channelRef: "ETSChannel",
    channelAddress: CHANNEL,
    chainId: 84532,
    attributionModeClaim: 0,
    maxTotalFeeWei: "1000000000000000",
    getPolicyRevision: () => "1",
    signRequest: fakeSigner(),
    windowMs: 25,
    maxRecordsPerBatch: 5,
    generateIdempotencyKey: () => "idem-key",
    generateClientRequestId: () => "client-req-id",
    ...overrides,
  };
}

test("N records within a window from one tagger coalesce into exactly 1 POST", async () => {
  const { calls, fetchImpl } = recordingFetch();
  const batcher = createTagBatcher(baseOptions({ fetch: fetchImpl }));

  const adds = [
    batcher.add(TAGGER_A, makeInput(1)),
    batcher.add(TAGGER_A, makeInput(2)),
    batcher.add(TAGGER_A, makeInput(3)),
  ];

  await batcher.flush();
  const results = await Promise.all(adds);

  assert.equal(calls.length, 1, "exactly one POST should be issued for a single tagger window");
  assert.equal(calls[0].body.payload.inputs.length, 3, "all three records should land in one envelope");
  assert.equal(calls[0].body.request.tagger.toLowerCase(), TAGGER_A.toLowerCase());
  assert.equal(calls[0].url, "http://localhost:3010/channels/ETSChannel/tag");
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[0].init.headers["x-idempotency-key"], "idem-key");

  // All three add() promises see the same submission result.
  assert.equal(results[0], results[1]);
  assert.equal(results[1], results[2]);
  assert.equal(results[0].status, "ok");
  assert.equal(results[0].statusCode, 200);
});

test("records from different taggers never share an envelope (per-tagger isolation)", async () => {
  const { calls, fetchImpl } = recordingFetch();
  const batcher = createTagBatcher(baseOptions({ fetch: fetchImpl }));

  await Promise.all([
    batcher.add(TAGGER_A, makeInput("a1")),
    batcher.add(TAGGER_B, makeInput("b1")),
    batcher.add(TAGGER_A, makeInput("a2")),
    batcher.add(TAGGER_B, makeInput("b2")),
    batcher.flush(),
  ]);

  assert.equal(calls.length, 2, "two distinct taggers => two POSTs");
  const taggers = calls.map((c) => c.body.request.tagger.toLowerCase()).sort();
  assert.deepEqual(taggers, [TAGGER_A.toLowerCase(), TAGGER_B.toLowerCase()]);
  for (const call of calls) {
    const recordCount = call.body.payload.inputs.length;
    assert.equal(recordCount, 2, "each tagger should batch exactly its own two records");
  }
});

test("timeout-triggered flush fires after windowMs without hitting count limit", async () => {
  const { calls, fetchImpl } = recordingFetch();
  const batcher = createTagBatcher(
    baseOptions({
      fetch: fetchImpl,
      windowMs: 30,
      maxRecordsPerBatch: 10,
    }),
  );

  const start = Date.now();
  const p = batcher.add(TAGGER_A, makeInput(1));
  const result = await p;
  const elapsed = Date.now() - start;

  assert.equal(calls.length, 1, "single record should flush on timer");
  assert.equal(calls[0].body.payload.inputs.length, 1);
  assert.equal(result.status, "ok");
  assert.ok(elapsed >= 25, `timer should wait roughly windowMs before flushing (elapsed ${elapsed}ms)`);

  await batcher.close();
});

test("count-triggered flush fires synchronously when maxRecordsPerBatch is hit", async () => {
  const { calls, fetchImpl } = recordingFetch();
  const batcher = createTagBatcher(
    baseOptions({
      fetch: fetchImpl,
      windowMs: 60_000, // would not fire on its own during this test
      maxRecordsPerBatch: 3,
    }),
  );

  const start = Date.now();
  const adds = [
    batcher.add(TAGGER_A, makeInput(1)),
    batcher.add(TAGGER_A, makeInput(2)),
    batcher.add(TAGGER_A, makeInput(3)),
  ];
  await Promise.all(adds);
  const elapsed = Date.now() - start;

  assert.equal(calls.length, 1, "exactly one POST on count threshold");
  assert.equal(calls[0].body.payload.inputs.length, 3);
  assert.ok(elapsed < 1_000, `count flush should not wait for the long timer (elapsed ${elapsed}ms)`);

  await batcher.close();
});

test("explicit flush() submits open per-tagger batches without waiting for the timer", async () => {
  const { calls, fetchImpl } = recordingFetch();
  const batcher = createTagBatcher(
    baseOptions({
      fetch: fetchImpl,
      windowMs: 60_000,
      maxRecordsPerBatch: 10,
    }),
  );

  const p = batcher.add(TAGGER_A, makeInput(1));
  // Without flush() the timer would not fire within the test horizon.
  await batcher.flush();
  const result = await p;

  assert.equal(calls.length, 1, "flush() should submit the open batch immediately");
  assert.equal(result.status, "ok");

  await batcher.close();
});

test("close() flushes pending records and rejects subsequent add() calls", async () => {
  const { calls, fetchImpl } = recordingFetch();
  const batcher = createTagBatcher(
    baseOptions({
      fetch: fetchImpl,
      windowMs: 60_000,
      maxRecordsPerBatch: 10,
    }),
  );

  const p = batcher.add(TAGGER_A, makeInput(1));
  await batcher.close();
  const result = await p;
  assert.equal(result.status, "ok");
  assert.equal(calls.length, 1, "close() must flush pending records");

  await assert.rejects(() => batcher.add(TAGGER_A, makeInput("late")), /closed/i, "post-close add() should reject");
});

test("HTTP error rejects all per-record promises with ChannelApiSubmitError", async () => {
  const apiError = {
    code: "SIGNATURE_INVALID",
    message: "signature did not recover an authorized signer",
    requestId: "req-x",
  };
  const fetchImpl = async () => jsonResponse(401, apiError);

  const batcher = createTagBatcher(baseOptions({ fetch: fetchImpl, windowMs: 10 }));

  const a = batcher.add(TAGGER_A, makeInput(1));
  const b = batcher.add(TAGGER_A, makeInput(2));

  await assert.rejects(a, (err) => {
    assert.equal(err.name, "ChannelApiSubmitError");
    assert.equal(err.statusCode, 401);
    assert.equal(err.apiError?.code, "SIGNATURE_INVALID");
    return true;
  });
  await assert.rejects(b, (err) => err.name === "ChannelApiSubmitError");

  await batcher.close();
});

test("202 SUBMISSION_UNKNOWN surfaces as an operation result, not an error", async () => {
  const opBody = { operationId: "op-202", code: "SUBMISSION_UNKNOWN", message: "tx ambiguous" };
  const fetchImpl = async () => jsonResponse(202, opBody);

  const batcher = createTagBatcher(baseOptions({ fetch: fetchImpl }));
  const result = await batcher.add(TAGGER_A, makeInput(1));

  assert.equal(result.status, "operation");
  assert.equal(result.statusCode, 202);
  assert.equal(result.response.operationId, "op-202");

  await batcher.close();
});

test("each batch reuses a single signature and a single inputsHash", async () => {
  const { calls, fetchImpl } = recordingFetch();
  let signCount = 0;
  const batcher = createTagBatcher(
    baseOptions({
      fetch: fetchImpl,
      signRequest: async () => {
        signCount += 1;
        return `0x${"cd".repeat(32)}${signCount.toString(16).padStart(2, "0")}`;
      },
    }),
  );

  await Promise.all([
    batcher.add(TAGGER_A, makeInput(1)),
    batcher.add(TAGGER_A, makeInput(2)),
    batcher.add(TAGGER_A, makeInput(3)),
    batcher.flush(),
  ]);

  assert.equal(signCount, 1, "single batch should require exactly one signature");
  assert.equal(calls.length, 1, "single batch should produce a single POST");

  const inputsHash = calls[0].body.request.inputsHash;
  assert.match(inputsHash, /^0x[0-9a-f]{64}$/, "inputsHash should be a 32-byte hex string");

  await batcher.close();
});

test("maxRecordsPerBatch above the consensus input cap is refused at construction", () => {
  assert.throws(() => createTagBatcher(baseOptions({ maxRecordsPerBatch: 11 })), RangeError);
});

test("an invalid target-data envelope is rejected at add() and never batched", async () => {
  const { calls, fetchImpl } = recordingFetch();
  const batcher = createTagBatcher(baseOptions({ fetch: fetchImpl }));

  // Version 0 with non-empty bytes violates version-0-iff-empty (spec §3.2).
  await assert.rejects(
    batcher.add(TAGGER_A, makeInput("bad", { targetDataVersion: 0, targetData: "0x7b7d" })),
    (err) => {
      assert.equal(err.name, "TargetDataViolationError");
      assert.equal(err.code, "BAD_REQUEST");
      assert.equal(err.violations[0]?.error, "InvalidTargetDataEnvelope");
      return true;
    },
  );

  // Over the 2,048-byte per-input cap (spec §9).
  await assert.rejects(
    batcher.add(TAGGER_A, makeInput("huge", { targetDataVersion: 1, targetData: `0x${"61".repeat(2049)}` })),
    (err) => {
      assert.equal(err.name, "TargetDataViolationError");
      assert.equal(err.code, "REQUEST_SIZE_EXCEEDED");
      assert.equal(err.violations[0]?.error, "TargetDataSizeExceeded");
      return true;
    },
  );

  await batcher.close();
  assert.equal(calls.length, 0, "rejected records must never reach the API");
});

test("version-1 bytes that are not valid Target Metadata v0 are refused before signing", async () => {
  // ADR-002 "Shared clients": the official client validates v0 before it
  // signs. Each case must reject with zero signatures and zero POSTs.
  const { calls, fetchImpl } = recordingFetch();
  let signCount = 0;
  const batcher = createTagBatcher(
    baseOptions({
      fetch: fetchImpl,
      signRequest: async () => {
        signCount += 1;
        return `0x${"ab".repeat(65)}`;
      },
    }),
  );

  const invalid = [
    ["truncated JSON", "0x7b"],
    ["duplicate key", stringToHex('{"title":"a","title":"b"}')],
    ["executable image URI", stringToHex('{"image":"javascript:alert(1)"}')],
  ];
  for (const [name, targetData] of invalid) {
    const pending = batcher.add(TAGGER_A, makeInput(name, { targetDataVersion: 1, targetData }));
    assert.ok(pending instanceof Promise, `${name}: add() must reject, never throw`);
    await assert.rejects(pending, (err) => {
      assert.equal(err.name, "TargetDataViolationError", name);
      assert.equal(err.code, "BAD_REQUEST", name);
      assert.match(err.message, /^Invalid Target Metadata v0: /, name);
      return true;
    });
  }

  await batcher.close();
  assert.equal(signCount, 0, "invalid v0 must never be signed");
  assert.equal(calls.length, 0, "invalid v0 must never reach the API");
});

test("valid v0 and opaque version-2 bytes are batched, signed, and submitted unchanged", async () => {
  const { calls, fetchImpl } = recordingFetch();
  const batcher = createTagBatcher(baseOptions({ fetch: fetchImpl }));

  const valid = makeInput("valid-v0", { targetDataVersion: 1, targetData: genericWebTargetMetadataBytes });
  const opaque = makeInput("opaque-v2", { targetDataVersion: 2, targetData: "0x7b" });
  const results = await Promise.all([batcher.add(TAGGER_A, valid), batcher.add(TAGGER_A, opaque), batcher.flush()]);

  assert.equal(results[0].status, "ok");
  assert.equal(results[1].status, "ok");
  assert.equal(calls.length, 1);
  assert.deepEqual(
    calls[0].body.payload.inputs.map(({ targetDataVersion, targetData }) => [targetDataVersion, targetData]),
    [
      [1, genericWebTargetMetadataBytes],
      [2, "0x7b"],
    ],
  );
  await batcher.close();
});

test("the aggregate byte cap splits batches deterministically instead of overflowing", async () => {
  const { calls, fetchImpl } = recordingFetch();
  const batcher = createTagBatcher(
    baseOptions({
      fetch: fetchImpl,
      windowMs: 60_000,
      maxRecordsPerBatch: 10,
    }),
  );

  // Each record carries exactly 2,048 target-data bytes; nine of them sum to
  // 18,432 bytes, over the 16,384-byte transaction cap (spec §9). The first
  // eight (16,384 bytes exactly) share one envelope; the ninth starts a new one.
  const maxBytes = { targetDataVersion: 1, targetData: maxSizeTargetMetadataBytes };
  const adds = Array.from({ length: 9 }, (_, index) => batcher.add(TAGGER_A, makeInput(`cap-${index}`, maxBytes)));

  await batcher.flush();
  await Promise.all(adds);

  assert.equal(calls.length, 2, "nine max-size records must split into two envelopes");
  assert.equal(calls[0].body.payload.inputs.length, 8);
  assert.equal(calls[1].body.payload.inputs.length, 1);
});

test("a record whose envelope does not even parse rejects instead of throwing", async () => {
  const { calls, fetchImpl } = recordingFetch();
  const batcher = createTagBatcher(baseOptions({ fetch: fetchImpl }));

  const malformed = [
    // Odd-length hex.
    makeInput("odd-hex", { targetDataVersion: 1, targetData: "0xabc" }),
    // Not hex at all.
    makeInput("not-hex", { targetDataVersion: 1, targetData: "hello" }),
    // Envelope fields missing entirely.
    { targetURI: "https://example.com/post/missing", tagStrings: ["#x"], recordType: "discovery" },
  ];

  for (const input of malformed) {
    // The call itself must not throw synchronously; the promise rejects typed.
    const pending = batcher.add(TAGGER_A, input);
    await assert.rejects(pending, (err) => {
      assert.equal(err.name, "TargetDataViolationError");
      assert.equal(err.code, "BAD_REQUEST");
      assert.match(err.message, /Malformed target-data envelope/);
      return true;
    });
  }

  await batcher.close();
  assert.equal(calls.length, 0, "malformed records must never reach the API");
});
