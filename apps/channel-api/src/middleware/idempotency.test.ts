import assert from "node:assert/strict";
import test from "node:test";
import { IdempotencyConflictError } from "../repositories/operations.js";
import { isIdempotencyConflictError, requireIdempotencyKey } from "./idempotency.js";

test("reads the mandatory idempotency key header", () => {
  assert.equal(
    requireIdempotencyKey({ id: "request-idem-1", headers: { "x-idempotency-key": "  key-123  " } as never }),
    "key-123",
  );
});

test("rejects missing idempotency keys", () => {
  assert.throws(
    () => requireIdempotencyKey({ id: "request-idem-2", headers: {} as never }),
    (error: unknown) =>
      error instanceof Error &&
      error.name === "ChannelApiErrorException" &&
      (error as { channelApiError?: { code?: string } }).channelApiError?.code === "BAD_REQUEST",
  );
});

test("rejects repeated idempotency key headers", () => {
  assert.throws(
    () =>
      requireIdempotencyKey({
        id: "request-idem-3",
        headers: { "x-idempotency-key": ["key-123", "key-456"] } as never,
      }),
    (error: unknown) =>
      error instanceof Error &&
      error.name === "ChannelApiErrorException" &&
      (error as { channelApiError?: { code?: string } }).channelApiError?.code === "BAD_REQUEST",
  );
});

test("detects repository idempotency conflicts", () => {
  assert.equal(isIdempotencyConflictError(new IdempotencyConflictError("op-1", "key-1")), true);
  assert.equal(isIdempotencyConflictError(new Error("other")), false);
});
