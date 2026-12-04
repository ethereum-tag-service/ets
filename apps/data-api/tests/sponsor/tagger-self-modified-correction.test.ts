import { Bytes, BigInt as GraphBigInt, ethereum } from "@graphprotocol/graph-ts";
import { clearStore, test } from "matchstick-as/assembly/index";
import { ensurePlatform } from "../../src/entities/Platform";
import { buildTaggingRecordOperationId } from "../../src/entities/TaggingRecordOperation";
import { TaggerSelfModified, TaggingRecordUpdated } from "../../src/generated/ETS/ETS";
import { Channel, TaggingRecord, TaggingRecordOperation, User } from "../../src/generated/schema";
import {
  handleTaggerSelfModified,
  handleTaggingRecordCreated,
  handleTaggingRecordUpdated,
} from "../../src/mappings/ETS";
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
import {
  assertOperationFields,
  assertUserSponsorFields,
  buildCorrectionEvent,
  buildUpdatedEvent,
  createBaseRecord,
  mockTaggerSelfModifiedEvent,
  mockTaggingRecordCreatedEvent,
  mockTaggingRecordUpdatedEvent,
  setupChannel,
  setupGlobalSettings,
} from "./helpers";

/** Fee for the initial CREATE (3 tags). */
const CREATE_FEE = DEFAULT_TAGGING_FEE.times(GraphBigInt.fromI32(DEFAULT_TAG_IDS.length));

// ── Test 1: APPEND escape hatch — full correction flow ──────────────────

test("APPEND escape hatch: full default-then-correct flow", () => {
  clearStore();
  createBaseRecord();

  // APPEND with 1 genuinely new tag (412 is new; 101, 205, 309 already exist).
  const appendTags: GraphBigInt[] = [
    GraphBigInt.fromI32(101),
    GraphBigInt.fromI32(205),
    GraphBigInt.fromI32(309),
    GraphBigInt.fromI32(412),
  ];
  const updateEvent = buildUpdatedEvent(APPEND_ACTION, appendTags, 10);
  handleTaggingRecordUpdated(changetype<TaggingRecordUpdated>(updateEvent));

  const appendFee = DEFAULT_TAGGING_FEE.times(GraphBigInt.fromI32(1));
  const observedOpId = buildTaggingRecordOperationId(updateEvent);

  // Fire TaggerSelfModified — the correction event.
  const correctionEvent = buildCorrectionEvent(APPEND_ACTION, 20);
  handleTaggerSelfModified(changetype<TaggerSelfModified>(correctionEvent));

  const correctedOpId = buildTaggingRecordOperationId(correctionEvent);

  // Assert: TWO operations exist for this record in this transaction sequence.
  const observedOp = TaggingRecordOperation.load(observedOpId);
  assert(changetype<i32>(observedOp) !== 0, "OBSERVED operation must exist");
  const correctedOp = TaggingRecordOperation.load(correctedOpId);
  assert(changetype<i32>(correctedOp) !== 0, "CORRECTED operation must exist");

  // Assert: First op has attributionSource == OBSERVED, feeSponsorUser == channel.
  assertOperationFields(
    observedOpId,
    DEFAULT_TAGGING_RECORD_ID.toString(),
    "APPEND",
    TAGGER_ADDRESS.toHexString(),
    CHANNEL_OWNER_ADDRESS.toHexString(),
    CHANNEL_ADDRESS.toHexString(),
    appendFee,
    GraphBigInt.fromI32(1),
    GraphBigInt.fromI32(0),
    "OBSERVED",
    updateEvent,
  );

  // Assert: Second op has attributionSource == CORRECTED, feeSponsorUser == tagger.
  assertOperationFields(
    correctedOpId,
    DEFAULT_TAGGING_RECORD_ID.toString(),
    "APPEND",
    TAGGER_ADDRESS.toHexString(),
    TAGGER_ADDRESS.toHexString(), // gas sponsor is tx.from which is TAGGER_ADDRESS for correction
    TAGGER_ADDRESS.toHexString(), // fee sponsor corrected to tagger
    appendFee,
    GraphBigInt.fromI32(1),
    GraphBigInt.fromI32(0),
    "CORRECTED",
    correctionEvent,
    observedOpId, // correctsOperationId points to the OBSERVED operation
  );

  // Assert: TaggingRecord.feeSponsorUser == tagger (corrected).
  const record = TaggingRecord.load(DEFAULT_TAGGING_RECORD_ID.toString()) as TaggingRecord;
  assert(
    record.feeSponsorUser == TAGGER_ADDRESS.toHexString(),
    "TaggingRecord.feeSponsorUser should be corrected to tagger",
  );

  // Assert: TaggingRecord.lastOperationId == corrected operation.
  assert(
    (record.lastOperationId as Bytes).toHexString() == correctedOpId.toHexString(),
    "TaggingRecord.lastOperationId should point to CORRECTED operation",
  );

  clearStore();
});

// ── Test 2: Aggregate reversal and reapplication ────────────────────────

test("correction reverses channel fee sponsorship and applies to tagger", () => {
  clearStore();
  createBaseRecord();

  // After CREATE: channel has 1 fee sponsorship worth CREATE_FEE.
  // APPEND 1 new tag.
  const appendTags: GraphBigInt[] = [
    GraphBigInt.fromI32(101),
    GraphBigInt.fromI32(205),
    GraphBigInt.fromI32(309),
    GraphBigInt.fromI32(412),
  ];
  const updateEvent = buildUpdatedEvent(APPEND_ACTION, appendTags, 10);
  handleTaggingRecordUpdated(changetype<TaggingRecordUpdated>(updateEvent));

  const appendFee = DEFAULT_TAGGING_FEE.times(GraphBigInt.fromI32(1));

  // Before correction: channel has CREATE_FEE + appendFee, 2 sponsorships.
  assertUserSponsorFields(
    CHANNEL_ADDRESS.toHexString(),
    true,
    GraphBigInt.fromI32(0),
    GraphBigInt.fromI32(0),
    GraphBigInt.fromI32(2), // CREATE + APPEND
    CREATE_FEE.plus(appendFee),
  );

  // Tagger has no fee sponsorships yet.
  assertUserSponsorFields(
    TAGGER_ADDRESS.toHexString(),
    false,
    GraphBigInt.fromI32(0),
    GraphBigInt.fromI32(0),
    GraphBigInt.fromI32(0),
    GraphBigInt.fromI32(0),
  );

  // Fire correction.
  const correctionEvent = buildCorrectionEvent(APPEND_ACTION, 20);
  handleTaggerSelfModified(changetype<TaggerSelfModified>(correctionEvent));

  // After correction: channel's APPEND sponsorship reversed (back to just CREATE).
  assertUserSponsorFields(
    CHANNEL_ADDRESS.toHexString(),
    true,
    GraphBigInt.fromI32(0),
    GraphBigInt.fromI32(0),
    GraphBigInt.fromI32(1), // Only CREATE remains
    CREATE_FEE, // Only CREATE fee remains
  );

  // After correction: tagger gains the APPEND fee sponsorship.
  assertUserSponsorFields(
    TAGGER_ADDRESS.toHexString(),
    true,
    GraphBigInt.fromI32(0),
    GraphBigInt.fromI32(0),
    GraphBigInt.fromI32(1),
    appendFee,
  );

  // Platform total unchanged — fee was paid either way.
  const platform = ensurePlatform(correctionEvent);
  const expectedPlatformTotal = CREATE_FEE.plus(appendFee);
  assert(
    platform.totalTaggingFeesSponsoredWei.equals(expectedPlatformTotal),
    `Platform totalTaggingFeesSponsoredWei should be ${expectedPlatformTotal.toString()}, got ${platform.totalTaggingFeesSponsoredWei.toString()}`,
  );

  clearStore();
});

// ── Test 3: Channel entity aggregates reversed ──────────────────────────

test("Channel entity aggregates are reversed after correction", () => {
  clearStore();
  createBaseRecord();

  // APPEND 2 new tags.
  const appendTags: GraphBigInt[] = [
    GraphBigInt.fromI32(101),
    GraphBigInt.fromI32(205),
    GraphBigInt.fromI32(309),
    GraphBigInt.fromI32(412),
    GraphBigInt.fromI32(513),
  ];
  const updateEvent = buildUpdatedEvent(APPEND_ACTION, appendTags, 10);
  handleTaggingRecordUpdated(changetype<TaggingRecordUpdated>(updateEvent));

  const appendFee = DEFAULT_TAGGING_FEE.times(GraphBigInt.fromI32(2));

  // Before correction: channel has 2 fee sponsorships (CREATE + APPEND).
  let channel = Channel.load(CHANNEL_ADDRESS.toHexString()) as Channel;
  assert(
    channel.taggingRecordsFeeSponsored.equals(GraphBigInt.fromI32(2)),
    `Channel.taggingRecordsFeeSponsored before correction: expected 2, got ${channel.taggingRecordsFeeSponsored.toString()}`,
  );
  assert(
    channel.totalTaggingFeesSponsoredWei.equals(CREATE_FEE.plus(appendFee)),
    "Channel.totalTaggingFeesSponsoredWei before correction should be CREATE_FEE + appendFee",
  );

  // Fire correction.
  const correctionEvent = buildCorrectionEvent(APPEND_ACTION, 20);
  handleTaggerSelfModified(changetype<TaggerSelfModified>(correctionEvent));

  // After correction: channel aggregate decremented (back to just CREATE).
  channel = Channel.load(CHANNEL_ADDRESS.toHexString()) as Channel;
  assert(
    channel.taggingRecordsFeeSponsored.equals(GraphBigInt.fromI32(1)),
    `Channel.taggingRecordsFeeSponsored after correction: expected 1, got ${channel.taggingRecordsFeeSponsored.toString()}`,
  );
  assert(
    channel.totalTaggingFeesSponsoredWei.equals(CREATE_FEE),
    `Channel.totalTaggingFeesSponsoredWei after correction: expected ${CREATE_FEE.toString()}, got ${channel.totalTaggingFeesSponsoredWei.toString()}`,
  );

  clearStore();
});

// ── Test 4: REPLACE escape hatch — same pattern as APPEND ───────────────

test("REPLACE escape hatch: correction works the same as APPEND", () => {
  clearStore();
  createBaseRecord();

  // REPLACE: original [101, 205, 309] → [205, 412, 513].
  // Genuinely new: [412, 513] → fee for 2 tags.
  const replaceTags: GraphBigInt[] = [GraphBigInt.fromI32(205), GraphBigInt.fromI32(412), GraphBigInt.fromI32(513)];
  const updateEvent = buildUpdatedEvent(REPLACE_ACTION, replaceTags, 10);
  handleTaggingRecordUpdated(changetype<TaggingRecordUpdated>(updateEvent));

  const replaceFee = DEFAULT_TAGGING_FEE.times(GraphBigInt.fromI32(2));
  const observedOpId = buildTaggingRecordOperationId(updateEvent);

  // Fire REPLACE correction.
  const correctionEvent = buildCorrectionEvent(REPLACE_ACTION, 20);
  handleTaggerSelfModified(changetype<TaggerSelfModified>(correctionEvent));

  const correctedOpId = buildTaggingRecordOperationId(correctionEvent);

  // CORRECTED operation has correct action label and sponsor attribution.
  assertOperationFields(
    correctedOpId,
    DEFAULT_TAGGING_RECORD_ID.toString(),
    "REPLACE",
    TAGGER_ADDRESS.toHexString(),
    TAGGER_ADDRESS.toHexString(),
    TAGGER_ADDRESS.toHexString(),
    replaceFee,
    GraphBigInt.fromI32(2), // newTagCount
    GraphBigInt.fromI32(2), // removedTagCount (101, 309)
    "CORRECTED",
    correctionEvent,
    observedOpId,
  );

  // TaggingRecord corrected to tagger.
  const record = TaggingRecord.load(DEFAULT_TAGGING_RECORD_ID.toString()) as TaggingRecord;
  assert(
    record.feeSponsorUser == TAGGER_ADDRESS.toHexString(),
    "feeSponsorUser should be tagger after REPLACE correction",
  );

  // Channel fee sponsorship reversed for the REPLACE.
  assertUserSponsorFields(
    CHANNEL_ADDRESS.toHexString(),
    true,
    GraphBigInt.fromI32(0),
    GraphBigInt.fromI32(0),
    GraphBigInt.fromI32(1), // Only CREATE remains
    CREATE_FEE,
  );

  // Tagger gains the REPLACE fee sponsorship.
  assertUserSponsorFields(
    TAGGER_ADDRESS.toHexString(),
    true,
    GraphBigInt.fromI32(0),
    GraphBigInt.fromI32(0),
    GraphBigInt.fromI32(1),
    replaceFee,
  );

  clearStore();
});

// ── Test 5: REMOVE escape hatch — no correction needed ──────────────────

test("REMOVE escape hatch: TaggerSelfModified is a no-op", () => {
  clearStore();
  createBaseRecord();

  // REMOVE all tags — produces zero fee.
  const updateEvent = buildUpdatedEvent(REMOVE_ACTION, [], 10);
  handleTaggingRecordUpdated(changetype<TaggingRecordUpdated>(updateEvent));

  const observedOpId = buildTaggingRecordOperationId(updateEvent);

  // Fire TaggerSelfModified with REMOVE action.
  const correctionEvent = buildCorrectionEvent(REMOVE_ACTION, 20);
  handleTaggerSelfModified(changetype<TaggerSelfModified>(correctionEvent));

  const correctedOpId = buildTaggingRecordOperationId(correctionEvent);

  // Assert: only ONE operation from TaggingRecordUpdated. No CORRECTED operation created.
  assert(changetype<i32>(TaggingRecordOperation.load(observedOpId)) !== 0, "OBSERVED REMOVE operation should exist");
  assert(changetype<i32>(TaggingRecordOperation.load(correctedOpId)) === 0, "No CORRECTED operation should be created for REMOVE");

  // feeSponsorUser remains null (REMOVE has zero fee).
  const record = TaggingRecord.load(DEFAULT_TAGGING_RECORD_ID.toString()) as TaggingRecord;
  assert(changetype<i32>(record.feeSponsorUser) === 0, "feeSponsorUser should remain null for REMOVE");

  clearStore();
});

// ── Test 6: isSponsor flag management ───────────────────────────────────

test("isSponsor flag transitions correctly during correction", () => {
  clearStore();
  createBaseRecord();

  // After CREATE: channel is a sponsor (fee sponsor for CREATE).
  let channelUser = User.load(CHANNEL_ADDRESS.toHexString()) as User;
  assert(channelUser.isSponsor == true, "Channel should be sponsor after CREATE");

  // APPEND 1 new tag.
  const appendTags: GraphBigInt[] = [
    GraphBigInt.fromI32(101),
    GraphBigInt.fromI32(205),
    GraphBigInt.fromI32(309),
    GraphBigInt.fromI32(412),
  ];
  const updateEvent = buildUpdatedEvent(APPEND_ACTION, appendTags, 10);
  handleTaggingRecordUpdated(changetype<TaggingRecordUpdated>(updateEvent));

  // Tagger is not yet a fee sponsor.
  let taggerUser = User.load(TAGGER_ADDRESS.toHexString()) as User;
  assert(
    taggerUser.taggingRecordsFeeSponsored.equals(GraphBigInt.fromI32(0)),
    "Tagger should have no fee sponsorships before correction",
  );

  // Fire correction.
  const correctionEvent = buildCorrectionEvent(APPEND_ACTION, 20);
  handleTaggerSelfModified(changetype<TaggerSelfModified>(correctionEvent));

  // After correction: tagger becomes a sponsor.
  taggerUser = User.load(TAGGER_ADDRESS.toHexString()) as User;
  assert(taggerUser.isSponsor == true, "Tagger should be marked as sponsor after correction");

  // Channel remains a sponsor (still has CREATE fee sponsorship).
  channelUser = User.load(CHANNEL_ADDRESS.toHexString()) as User;
  assert(channelUser.isSponsor == true, "Channel should remain sponsor (still has CREATE sponsorship)");

  // Platform.sponsorCount should reflect both unique sponsors.
  const platform = ensurePlatform(correctionEvent);
  // sponsorCount should include: channel owner (gas), channel (fee for CREATE), tagger (fee after correction)
  // Note: sponsorCount increments when isSponsor transitions false→true.
  // Channel was already sponsor. Tagger became sponsor via correction.
  assert(
    platform.sponsorCount.ge(GraphBigInt.fromI32(2)),
    `Platform.sponsorCount should be >= 2, got ${platform.sponsorCount.toString()}`,
  );

  clearStore();
});

// ── Test 7: Multiple corrections in sequence ────────────────────────────

test("multiple update+correction cycles produce correct cumulative aggregates", () => {
  clearStore();
  createBaseRecord();

  // === Cycle 1: APPEND 1 new tag, then correct ===
  const append1Tags: GraphBigInt[] = [
    GraphBigInt.fromI32(101),
    GraphBigInt.fromI32(205),
    GraphBigInt.fromI32(309),
    GraphBigInt.fromI32(412),
  ];
  const update1Event = buildUpdatedEvent(APPEND_ACTION, append1Tags, 10);
  handleTaggingRecordUpdated(changetype<TaggingRecordUpdated>(update1Event));

  const fee1 = DEFAULT_TAGGING_FEE.times(GraphBigInt.fromI32(1));

  const correction1Event = buildCorrectionEvent(APPEND_ACTION, 11);
  handleTaggerSelfModified(changetype<TaggerSelfModified>(correction1Event));

  // After cycle 1: channel has CREATE (1 sponsorship), tagger has 1 correction.
  assertUserSponsorFields(
    CHANNEL_ADDRESS.toHexString(),
    true,
    GraphBigInt.fromI32(0),
    GraphBigInt.fromI32(0),
    GraphBigInt.fromI32(1), // Only CREATE
    CREATE_FEE,
  );
  assertUserSponsorFields(
    TAGGER_ADDRESS.toHexString(),
    true,
    GraphBigInt.fromI32(0),
    GraphBigInt.fromI32(0),
    GraphBigInt.fromI32(1),
    fee1,
  );

  // === Cycle 2: APPEND 2 more new tags, then correct ===
  const append2Tags: GraphBigInt[] = [
    GraphBigInt.fromI32(101),
    GraphBigInt.fromI32(205),
    GraphBigInt.fromI32(309),
    GraphBigInt.fromI32(412),
    GraphBigInt.fromI32(513),
    GraphBigInt.fromI32(614),
  ];
  const update2Event = buildUpdatedEvent(APPEND_ACTION, append2Tags, 20);
  handleTaggingRecordUpdated(changetype<TaggingRecordUpdated>(update2Event));

  const fee2 = DEFAULT_TAGGING_FEE.times(GraphBigInt.fromI32(2));

  const correction2Event = buildCorrectionEvent(APPEND_ACTION, 21);
  handleTaggerSelfModified(changetype<TaggerSelfModified>(correction2Event));

  // After cycle 2: channel still has only CREATE. Tagger has 2 corrections cumulative.
  assertUserSponsorFields(
    CHANNEL_ADDRESS.toHexString(),
    true,
    GraphBigInt.fromI32(0),
    GraphBigInt.fromI32(0),
    GraphBigInt.fromI32(1), // Still just CREATE
    CREATE_FEE,
  );
  assertUserSponsorFields(
    TAGGER_ADDRESS.toHexString(),
    true,
    GraphBigInt.fromI32(0),
    GraphBigInt.fromI32(0),
    GraphBigInt.fromI32(2), // 2 corrections
    fee1.plus(fee2), // cumulative
  );

  // Verify no aggregate drift: manual sum check.
  // Channel fee total: CREATE_FEE
  // Tagger fee total: fee1 + fee2
  // Platform total: CREATE_FEE + fee1 + fee2 (recorded during OBSERVED, never reversed)
  const expectedPlatformTotal = CREATE_FEE.plus(fee1).plus(fee2);
  const platform = ensurePlatform(correction2Event);
  assert(
    platform.totalTaggingFeesSponsoredWei.equals(expectedPlatformTotal),
    `Platform total should be ${expectedPlatformTotal.toString()}, got ${platform.totalTaggingFeesSponsoredWei.toString()}`,
  );

  // Channel entity aggregates should only reflect CREATE.
  const channel = Channel.load(CHANNEL_ADDRESS.toHexString()) as Channel;
  assert(
    channel.taggingRecordsFeeSponsored.equals(GraphBigInt.fromI32(1)),
    `Channel.taggingRecordsFeeSponsored: expected 1, got ${channel.taggingRecordsFeeSponsored.toString()}`,
  );
  assert(
    channel.totalTaggingFeesSponsoredWei.equals(CREATE_FEE),
    `Channel.totalTaggingFeesSponsoredWei: expected ${CREATE_FEE.toString()}, got ${channel.totalTaggingFeesSponsoredWei.toString()}`,
  );

  clearStore();
});
