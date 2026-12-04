import { Bytes, BigInt as GraphBigInt } from "@graphprotocol/graph-ts";
import { clearStore, assert as matchstickAssert, test } from "matchstick-as/assembly/index";
import { Target, TargetDataObservation } from "../../src/generated/schema";
import { handleTargetCreated, handleTargetDataObserved } from "../../src/mappings/ETSTarget";
import { ZERO_ADDRESS } from "../../src/utils/constants";
import { mockTargetCreatedEvent, mockTargetDataObservedEvent } from "../shared/events/ets-target";
import {
  CHANNEL_ADDRESS,
  CREATE_TX_HASH,
  CREATOR_ADDRESS,
  DEFAULT_BLOCK_NUMBER,
  DEFAULT_BLOCK_TIMESTAMP,
  DEFAULT_TARGET_DATA,
  DEFAULT_TARGET_DATA_HASH,
  DEFAULT_TARGET_ID,
  TAGGER_ADDRESS,
  UPDATE_TX_HASH,
} from "../shared/fixtures";

const ENTITY = "TargetDataObservation";

function observationId(txHash: Bytes, logIndex: i32): string {
  return txHash.concatI32(logIndex).toHexString();
}

// Spec §11.1: full retention — raw bytes, version, hash, tagger, channel,
// attribution mode, tx hash, log index, block number, block timestamp —
// plus the valid-v0 searchable projection, with zero eth_calls.

test("TargetDataObserved retains raw envelope, provenance, and valid-v0 projection", () => {
  clearStore();

  handleTargetCreated(mockTargetCreatedEvent());
  handleTargetDataObserved(mockTargetDataObservedEvent());

  const id = observationId(UPDATE_TX_HASH, 1);
  matchstickAssert.fieldEquals(ENTITY, id, "target", DEFAULT_TARGET_ID.toString());
  matchstickAssert.fieldEquals(ENTITY, id, "tagger", TAGGER_ADDRESS.toHexString());
  matchstickAssert.fieldEquals(ENTITY, id, "taggerUser", TAGGER_ADDRESS.toHexString());
  matchstickAssert.fieldEquals(ENTITY, id, "channel", CHANNEL_ADDRESS.toHexString());
  matchstickAssert.fieldEquals(ENTITY, id, "attributionMode", "SELF");
  matchstickAssert.fieldEquals(ENTITY, id, "attributionRank", "2");
  matchstickAssert.fieldEquals(ENTITY, id, "targetDataVersion", "1");
  matchstickAssert.fieldEquals(ENTITY, id, "targetDataHash", DEFAULT_TARGET_DATA_HASH.toHexString());
  matchstickAssert.fieldEquals(ENTITY, id, "targetData", DEFAULT_TARGET_DATA.toHexString());
  matchstickAssert.fieldEquals(ENTITY, id, "classification", "VALID");
  matchstickAssert.fieldEquals(ENTITY, id, "transactionHash", UPDATE_TX_HASH.toHexString());
  matchstickAssert.fieldEquals(ENTITY, id, "logIndex", "1");
  matchstickAssert.fieldEquals(ENTITY, id, "blockNumber", DEFAULT_BLOCK_NUMBER.toString());
  matchstickAssert.fieldEquals(ENTITY, id, "timestamp", DEFAULT_BLOCK_TIMESTAMP.toString());

  // Parsed projection (pinned ADR-002 generic-web fixture), stored separately
  // from the raw bytes.
  matchstickAssert.fieldEquals(ENTITY, id, "title", "Ethereum Tag Service");
  matchstickAssert.fieldEquals(ENTITY, id, "description", "A protocol for attributable, onchain tagging.");
  matchstickAssert.fieldEquals(ENTITY, id, "image", "ipfs://bafybeigdyrztx/example.png");
  matchstickAssert.fieldEquals(ENTITY, id, "contentType", "text/html");
  matchstickAssert.fieldEquals(ENTITY, id, "semanticType", "https://schema.org/Article");
  matchstickAssert.fieldEquals(ENTITY, id, "publishedAt", "2026-10-23T05:30:00Z");
  matchstickAssert.fieldEquals(ENTITY, id, "language", "en");
  matchstickAssert.fieldEquals(ENTITY, id, "contentDigest", "zQmQ6nLJvn3V8zWiMQaK8edUz5F6u5RUziytwr5ZZe8yXke");

  // Target keeps no metadata of its own — only the monotonic observation count.
  matchstickAssert.fieldEquals("Target", DEFAULT_TARGET_ID.toString(), "targetDataObservationCount", "1");

  clearStore();
});

test("conflicting observations for one target all coexist with their own provenance", () => {
  clearStore();

  handleTargetCreated(mockTargetCreatedEvent());

  // Three observers assert different things about the same target, with
  // different attribution strengths; one payload is malformed. All are
  // retained; none becomes Target truth; ordering fields expose the default
  // selection policy (rank desc, timestamp desc, logIndex desc).
  const selfObservation = mockTargetDataObservedEvent(1);
  handleTargetDataObserved(selfObservation);

  const delegatedBytes = Bytes.fromUTF8('{"title":"Competing claim"}');
  const delegated = mockTargetDataObservedEvent(
    2,
    DEFAULT_TARGET_ID,
    CREATOR_ADDRESS,
    CHANNEL_ADDRESS,
    1, // DELEGATED
    1,
    DEFAULT_TARGET_DATA_HASH,
    delegatedBytes,
  );
  handleTargetDataObserved(delegated);

  const malformedBytes = Bytes.fromUTF8("not-json");
  const asserted = mockTargetDataObservedEvent(
    3,
    DEFAULT_TARGET_ID,
    CREATOR_ADDRESS,
    CHANNEL_ADDRESS,
    0, // ASSERTED
    1,
    DEFAULT_TARGET_DATA_HASH,
    malformedBytes,
    CREATE_TX_HASH,
  );
  handleTargetDataObserved(asserted);

  matchstickAssert.entityCount(ENTITY, 3);
  matchstickAssert.fieldEquals("Target", DEFAULT_TARGET_ID.toString(), "targetDataObservationCount", "3");

  matchstickAssert.fieldEquals(ENTITY, observationId(UPDATE_TX_HASH, 1), "attributionRank", "2");
  matchstickAssert.fieldEquals(ENTITY, observationId(UPDATE_TX_HASH, 2), "attributionMode", "DELEGATED");
  matchstickAssert.fieldEquals(ENTITY, observationId(UPDATE_TX_HASH, 2), "attributionRank", "1");
  matchstickAssert.fieldEquals(ENTITY, observationId(UPDATE_TX_HASH, 2), "title", "Competing claim");
  matchstickAssert.fieldEquals(ENTITY, observationId(CREATE_TX_HASH, 3), "attributionMode", "ASSERTED");
  matchstickAssert.fieldEquals(ENTITY, observationId(CREATE_TX_HASH, 3), "attributionRank", "0");
  matchstickAssert.fieldEquals(ENTITY, observationId(CREATE_TX_HASH, 3), "classification", "MALFORMED");

  clearStore();
});

test("identical payloads are distinct observations; replayed coordinates are idempotent", () => {
  clearStore();

  handleTargetCreated(mockTargetCreatedEvent());

  // Identity is positional (spec §5.2): the same bytes at two log positions
  // are two observations.
  handleTargetDataObserved(mockTargetDataObservedEvent(1));
  handleTargetDataObserved(mockTargetDataObservedEvent(2));
  matchstickAssert.entityCount(ENTITY, 2);

  // The same coordinates replayed are one observation.
  handleTargetDataObserved(mockTargetDataObservedEvent(1));
  matchstickAssert.entityCount(ENTITY, 2);
  matchstickAssert.fieldEquals("Target", DEFAULT_TARGET_ID.toString(), "targetDataObservationCount", "2");

  clearStore();
});

test("malformed and unknown payloads cannot halt indexing and keep raw bytes inspectable", () => {
  clearStore();

  handleTargetCreated(mockTargetCreatedEvent());

  const hostileBytes = Bytes.fromHexString("0xffd8ffe000104a46494600"); // not UTF-8
  const hostile = mockTargetDataObservedEvent(
    1,
    DEFAULT_TARGET_ID,
    TAGGER_ADDRESS,
    CHANNEL_ADDRESS,
    2,
    1,
    DEFAULT_TARGET_DATA_HASH,
    hostileBytes,
  );
  handleTargetDataObserved(hostile);

  const hostileId = observationId(UPDATE_TX_HASH, 1);
  matchstickAssert.fieldEquals(ENTITY, hostileId, "classification", "MALFORMED");
  matchstickAssert.fieldEquals(ENTITY, hostileId, "targetData", hostileBytes.toHexString());

  const loadedHostile = TargetDataObservation.load(Bytes.fromHexString(hostileId)) as TargetDataObservation;
  assert(loadedHostile.title === null, "malformed observation must populate no searchable projection");
  assert(loadedHostile.description === null, "malformed observation must populate no searchable projection");

  // Unknown version: valid-looking v0 bytes are still never parsed.
  const unknown = mockTargetDataObservedEvent(
    2,
    DEFAULT_TARGET_ID,
    TAGGER_ADDRESS,
    CHANNEL_ADDRESS,
    2,
    3, // future version
    DEFAULT_TARGET_DATA_HASH,
    DEFAULT_TARGET_DATA,
  );
  handleTargetDataObserved(unknown);

  const unknownId = observationId(UPDATE_TX_HASH, 2);
  matchstickAssert.fieldEquals(ENTITY, unknownId, "classification", "UNKNOWN");
  matchstickAssert.fieldEquals(ENTITY, unknownId, "targetDataVersion", "3");
  const loadedUnknown = TargetDataObservation.load(Bytes.fromHexString(unknownId)) as TargetDataObservation;
  assert(loadedUnknown.title === null, "unknown-version observation must not be parsed as v0");

  matchstickAssert.fieldEquals("Target", DEFAULT_TARGET_ID.toString(), "targetDataObservationCount", "2");

  clearStore();
});

test("observation for an unindexed target creates a placeholder from logs alone", () => {
  clearStore();

  // No TargetCreated was indexed and no contract call is mocked: if the
  // handler attempted an eth_call, Matchstick would abort on the unmocked
  // function. Re-indexing stays deterministic from logs alone (spec §11.1).
  handleTargetDataObserved(mockTargetDataObservedEvent());

  const target = Target.load(DEFAULT_TARGET_ID.toString());
  assert(target !== null, "placeholder target should be created without an eth_call");
  const placeholder = target as Target;
  assert(placeholder.createdBy == ZERO_ADDRESS, "placeholder creator is unknown");
  assert(placeholder.targetURI == "unknown://pruned-state", "placeholder URI marks pruned state");
  assert(placeholder.targetDataObservationCount.equals(GraphBigInt.fromI32(1)), "count still tracks");

  matchstickAssert.fieldEquals("Platform", "ETSPlatform", "targetCount", "1");
  matchstickAssert.entityCount(ENTITY, 1);

  clearStore();
});
