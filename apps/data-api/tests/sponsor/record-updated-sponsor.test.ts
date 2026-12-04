import { Bytes, BigInt as GraphBigInt } from "@graphprotocol/graph-ts";
import { clearStore, test } from "matchstick-as/assembly/index";
import { buildTaggingRecordOperationId } from "../../src/entities/TaggingRecordOperation";
import { TaggingRecordUpdated } from "../../src/generated/ETS/ETS";
import { TaggingRecord, TaggingRecordOperation } from "../../src/generated/schema";
import { handleTaggingRecordUpdated } from "../../src/mappings/ETS";
import {
  APPEND_ACTION,
  CHANNEL_ADDRESS,
  CHANNEL_OWNER_ADDRESS,
  DEFAULT_TAGGING_FEE,
  DEFAULT_TAGGING_RECORD_ID,
  DEFAULT_TAG_IDS,
  REMOVE_ACTION,
  REPLACE_ACTION,
  TAGGER_ADDRESS,
} from "./fixtures";
import { assertOperationFields, assertUserSponsorFields, buildUpdatedEvent, createBaseRecord } from "./helpers";

// ── Test 1: APPEND with all new tags ────────────────────────────────────

test("APPEND with all new tags charges fee for each genuinely new tag", () => {
  clearStore();
  createBaseRecord();

  // Original record has tags [101, 205, 309].
  // APPEND event with tagIds = post-operation set [101, 205, 309, 412, 513].
  // Genuinely new: 412, 513 → 2 new tags.
  const newTagIds: GraphBigInt[] = [
    GraphBigInt.fromI32(101),
    GraphBigInt.fromI32(205),
    GraphBigInt.fromI32(309),
    GraphBigInt.fromI32(412),
    GraphBigInt.fromI32(513),
  ];
  const updateEvent = buildUpdatedEvent(APPEND_ACTION, newTagIds);
  handleTaggingRecordUpdated(changetype<TaggingRecordUpdated>(updateEvent));

  const expectedFee = DEFAULT_TAGGING_FEE.times(GraphBigInt.fromI32(2));
  const operationId = buildTaggingRecordOperationId(updateEvent);

  assertOperationFields(
    operationId,
    DEFAULT_TAGGING_RECORD_ID.toString(),
    "APPEND",
    TAGGER_ADDRESS.toHexString(),
    CHANNEL_OWNER_ADDRESS.toHexString(),
    CHANNEL_ADDRESS.toHexString(),
    expectedFee,
    GraphBigInt.fromI32(2), // newTagCount
    GraphBigInt.fromI32(0), // removedTagCount
    "OBSERVED",
    updateEvent,
  );

  // Channel should have fee sponsor from both CREATE and UPDATE
  const record = TaggingRecord.load(DEFAULT_TAGGING_RECORD_ID.toString());
  assert(changetype<i32>(record) !== 0, "TaggingRecord should exist");
  assert(
    (record as TaggingRecord).feeSponsorUser == CHANNEL_ADDRESS.toHexString(),
    "feeSponsorUser should be channel",
  );

  clearStore();
});

// ── Test 2: APPEND with some existing tags (genuinely-new-tag counting) ─

test("APPEND with partial overlap charges fee only for genuinely new tags", () => {
  clearStore();
  createBaseRecord();

  // Original tags: [101, 205, 309].
  // Post-operation set: [101, 205, 309, 412] → genuinely new: [412] → 1 new tag.
  const newTagIds: GraphBigInt[] = [
    GraphBigInt.fromI32(101),
    GraphBigInt.fromI32(205),
    GraphBigInt.fromI32(309),
    GraphBigInt.fromI32(412),
  ];
  const updateEvent = buildUpdatedEvent(APPEND_ACTION, newTagIds);
  handleTaggingRecordUpdated(changetype<TaggingRecordUpdated>(updateEvent));

  const expectedFee = DEFAULT_TAGGING_FEE.times(GraphBigInt.fromI32(1));
  const operationId = buildTaggingRecordOperationId(updateEvent);

  assertOperationFields(
    operationId,
    DEFAULT_TAGGING_RECORD_ID.toString(),
    "APPEND",
    TAGGER_ADDRESS.toHexString(),
    CHANNEL_OWNER_ADDRESS.toHexString(),
    CHANNEL_ADDRESS.toHexString(),
    expectedFee,
    GraphBigInt.fromI32(1),
    GraphBigInt.fromI32(0),
    "OBSERVED",
    updateEvent,
  );

  clearStore();
});

// ── Test 3: APPEND with all existing tags (no-fee case) ──────────────────

test("APPEND with all existing tags produces zero fee", () => {
  clearStore();
  createBaseRecord();

  // Post-operation set identical to original: [101, 205, 309] → 0 genuinely new.
  const sameTagIds: GraphBigInt[] = [GraphBigInt.fromI32(101), GraphBigInt.fromI32(205), GraphBigInt.fromI32(309)];
  const updateEvent = buildUpdatedEvent(APPEND_ACTION, sameTagIds);
  handleTaggingRecordUpdated(changetype<TaggingRecordUpdated>(updateEvent));

  const operationId = buildTaggingRecordOperationId(updateEvent);

  assertOperationFields(
    operationId,
    DEFAULT_TAGGING_RECORD_ID.toString(),
    "APPEND",
    TAGGER_ADDRESS.toHexString(),
    CHANNEL_OWNER_ADDRESS.toHexString(),
    null, // feeSponsorUser is null when fee is zero
    GraphBigInt.fromI32(0), // taggingFeeWei
    GraphBigInt.fromI32(0), // newTagCount
    GraphBigInt.fromI32(0), // removedTagCount
    "OBSERVED",
    updateEvent,
  );

  // Record's feeSponsorUser should be null when fee is zero
  const record = TaggingRecord.load(DEFAULT_TAGGING_RECORD_ID.toString()) as TaggingRecord;
  assert(changetype<i32>(record.feeSponsorUser) === 0, "feeSponsorUser should be null for zero-fee update");

  clearStore();
});

// ── Test 4: REPLACE — adds new tags and removes old ones ────────────────

test("REPLACE charges fee for genuinely new tags and tracks removed tags", () => {
  clearStore();
  createBaseRecord();

  // Original: [101, 205, 309].
  // REPLACE post-operation set: [205, 412, 513].
  // Genuinely new: [412, 513] → 2. Removed: [101, 309] → 2.
  const replaceTagIds: GraphBigInt[] = [GraphBigInt.fromI32(205), GraphBigInt.fromI32(412), GraphBigInt.fromI32(513)];
  const updateEvent = buildUpdatedEvent(REPLACE_ACTION, replaceTagIds);
  handleTaggingRecordUpdated(changetype<TaggingRecordUpdated>(updateEvent));

  const expectedFee = DEFAULT_TAGGING_FEE.times(GraphBigInt.fromI32(2));
  const operationId = buildTaggingRecordOperationId(updateEvent);

  assertOperationFields(
    operationId,
    DEFAULT_TAGGING_RECORD_ID.toString(),
    "REPLACE",
    TAGGER_ADDRESS.toHexString(),
    CHANNEL_OWNER_ADDRESS.toHexString(),
    CHANNEL_ADDRESS.toHexString(),
    expectedFee,
    GraphBigInt.fromI32(2), // newTagCount
    GraphBigInt.fromI32(2), // removedTagCount (101, 309)
    "OBSERVED",
    updateEvent,
  );

  clearStore();
});

// ── Test 5: REMOVE — zero fee and null sponsor ──────────────────────────

test("REMOVE produces zero fee and null fee sponsor", () => {
  clearStore();
  createBaseRecord();

  // REMOVE: post-operation set is empty (all tags removed).
  const emptyTagIds: GraphBigInt[] = [];
  const updateEvent = buildUpdatedEvent(REMOVE_ACTION, emptyTagIds);
  handleTaggingRecordUpdated(changetype<TaggingRecordUpdated>(updateEvent));

  const operationId = buildTaggingRecordOperationId(updateEvent);

  assertOperationFields(
    operationId,
    DEFAULT_TAGGING_RECORD_ID.toString(),
    "REMOVE",
    TAGGER_ADDRESS.toHexString(),
    CHANNEL_OWNER_ADDRESS.toHexString(),
    null, // feeSponsorUser null for REMOVE
    GraphBigInt.fromI32(0), // taggingFeeWei
    GraphBigInt.fromI32(0), // newTagCount
    GraphBigInt.fromI32(3), // removedTagCount (all 3 removed)
    "OBSERVED",
    updateEvent,
  );

  const record = TaggingRecord.load(DEFAULT_TAGGING_RECORD_ID.toString()) as TaggingRecord;
  assert(changetype<i32>(record.feeSponsorUser) === 0, "feeSponsorUser should be null for REMOVE");
  assert(changetype<i32>(record.taggingFeeWei) !== 0, "taggingFeeWei should be set for REMOVE");
  assert((record.taggingFeeWei as GraphBigInt).equals(GraphBigInt.fromI32(0)), "taggingFeeWei should be 0 for REMOVE");

  clearStore();
});

// ── Test 6: Operation created for each update type with correct action ──

test("operation action string matches for APPEND, REPLACE, and REMOVE", () => {
  clearStore();
  createBaseRecord();

  // Fire APPEND
  const appendTagIds: GraphBigInt[] = [
    GraphBigInt.fromI32(101),
    GraphBigInt.fromI32(205),
    GraphBigInt.fromI32(309),
    GraphBigInt.fromI32(412),
  ];
  const appendEvent = buildUpdatedEvent(APPEND_ACTION, appendTagIds, 10);
  handleTaggingRecordUpdated(changetype<TaggingRecordUpdated>(appendEvent));
  const appendOpId = buildTaggingRecordOperationId(appendEvent);
  const appendOp = TaggingRecordOperation.load(appendOpId) as TaggingRecordOperation;
  assert(appendOp.action == "APPEND", "First update action should be APPEND");
  assert(appendOp.attributionSource == "OBSERVED", "attributionSource should be OBSERVED");

  // Fire REPLACE (post APPEND, current tags are [101, 205, 309, 412])
  const replaceTagIds: GraphBigInt[] = [GraphBigInt.fromI32(101), GraphBigInt.fromI32(600)];
  const replaceEvent = buildUpdatedEvent(REPLACE_ACTION, replaceTagIds, 20);
  handleTaggingRecordUpdated(changetype<TaggingRecordUpdated>(replaceEvent));
  const replaceOpId = buildTaggingRecordOperationId(replaceEvent);
  const replaceOp = TaggingRecordOperation.load(replaceOpId) as TaggingRecordOperation;
  assert(replaceOp.action == "REPLACE", "Second update action should be REPLACE");
  assert(replaceOp.attributionSource == "OBSERVED", "attributionSource should be OBSERVED");

  // Fire REMOVE (current tags are [101, 600])
  const removeEvent = buildUpdatedEvent(REMOVE_ACTION, [], 30);
  handleTaggingRecordUpdated(changetype<TaggingRecordUpdated>(removeEvent));
  const removeOpId = buildTaggingRecordOperationId(removeEvent);
  const removeOp = TaggingRecordOperation.load(removeOpId) as TaggingRecordOperation;
  assert(removeOp.action == "REMOVE", "Third update action should be REMOVE");
  assert(removeOp.attributionSource == "OBSERVED", "attributionSource should be OBSERVED");

  // Verify lastOperationId updated on record
  const record = TaggingRecord.load(DEFAULT_TAGGING_RECORD_ID.toString()) as TaggingRecord;
  assert(
    (record.lastOperationId as Bytes).toHexString() == removeOpId.toHexString(),
    "lastOperationId should point to most recent operation",
  );

  clearStore();
});

// ── Test 7: Aggregates accumulate across multiple updates ───────────────

test("sponsor aggregates accumulate across multiple updates", () => {
  clearStore();
  createBaseRecord();

  // CREATE already applied: channel has 1 fee sponsorship + the create fee.
  // The create fee = 3 tags * DEFAULT_TAGGING_FEE.
  const createFee = DEFAULT_TAGGING_FEE.times(GraphBigInt.fromI32(DEFAULT_TAG_IDS.length));

  // Update 1: APPEND adding 1 new tag → fee = 1 * DEFAULT_TAGGING_FEE
  const update1Tags: GraphBigInt[] = [
    GraphBigInt.fromI32(101),
    GraphBigInt.fromI32(205),
    GraphBigInt.fromI32(309),
    GraphBigInt.fromI32(412),
  ];
  const update1Event = buildUpdatedEvent(APPEND_ACTION, update1Tags, 10);
  handleTaggingRecordUpdated(changetype<TaggingRecordUpdated>(update1Event));
  const fee1 = DEFAULT_TAGGING_FEE.times(GraphBigInt.fromI32(1));

  // Update 2: APPEND adding 2 new tags → fee = 2 * DEFAULT_TAGGING_FEE
  const update2Tags: GraphBigInt[] = [
    GraphBigInt.fromI32(101),
    GraphBigInt.fromI32(205),
    GraphBigInt.fromI32(309),
    GraphBigInt.fromI32(412),
    GraphBigInt.fromI32(513),
    GraphBigInt.fromI32(614),
  ];
  const update2Event = buildUpdatedEvent(APPEND_ACTION, update2Tags, 20);
  handleTaggingRecordUpdated(changetype<TaggingRecordUpdated>(update2Event));
  const fee2 = DEFAULT_TAGGING_FEE.times(GraphBigInt.fromI32(2));

  // Update 3: REMOVE — zero fee, no sponsor increment
  const update3Event = buildUpdatedEvent(REMOVE_ACTION, [], 30);
  handleTaggingRecordUpdated(changetype<TaggingRecordUpdated>(update3Event));

  // Channel fee sponsor: CREATE (1) + update1 (1) + update2 (1) = 3 sponsorships
  // (REMOVE doesn't increment because fee is zero)
  const totalFee = createFee.plus(fee1).plus(fee2);
  assertUserSponsorFields(
    CHANNEL_ADDRESS.toHexString(),
    true,
    GraphBigInt.fromI32(0), // tagCreationsSponsored
    GraphBigInt.fromI32(0), // taggingRecordsGasSponsored
    GraphBigInt.fromI32(3), // taggingRecordsFeeSponsored (CREATE + 2 updates with fees)
    totalFee, // totalTaggingFeesSponsoredWei
  );

  // Gas sponsor (CHANNEL_OWNER_ADDRESS = transaction.from):
  // CREATE (1) + update1 (1) + update2 (1) + update3 (1) = 4 gas sponsorships
  assertUserSponsorFields(
    CHANNEL_OWNER_ADDRESS.toHexString(),
    true,
    GraphBigInt.fromI32(0), // tagCreationsSponsored
    GraphBigInt.fromI32(4), // taggingRecordsGasSponsored
    GraphBigInt.fromI32(0), // taggingRecordsFeeSponsored
    GraphBigInt.fromI32(0), // totalTaggingFeesSponsoredWei
  );

  clearStore();
});
