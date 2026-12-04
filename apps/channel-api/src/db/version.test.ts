import assert from "node:assert/strict";
import test from "node:test";
import { CHANNEL_API_MIN_SCHEMA_VERSION, isChannelApiSchemaVersionSatisfied } from "./version.js";

test("schema version boundary: current=min is accepted", () => {
  assert.equal(
    isChannelApiSchemaVersionSatisfied(CHANNEL_API_MIN_SCHEMA_VERSION, CHANNEL_API_MIN_SCHEMA_VERSION),
    true,
  );
});

test("schema version boundary: current=min-1 is rejected", () => {
  assert.equal(
    isChannelApiSchemaVersionSatisfied(CHANNEL_API_MIN_SCHEMA_VERSION - 1, CHANNEL_API_MIN_SCHEMA_VERSION),
    false,
  );
});

test("schema version boundary: current=min+1 is accepted", () => {
  assert.equal(
    isChannelApiSchemaVersionSatisfied(CHANNEL_API_MIN_SCHEMA_VERSION + 1, CHANNEL_API_MIN_SCHEMA_VERSION),
    true,
  );
});
