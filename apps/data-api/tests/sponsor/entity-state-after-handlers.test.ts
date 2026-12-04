import { Address, Bytes, BigInt as GraphBigInt, ethereum } from "@graphprotocol/graph-ts";
import { assert, clearStore, test } from "matchstick-as/assembly/index";
import { recordTagCreationSponsor } from "../../src/entities/Sponsor";
import { buildTaggingRecordOperationId } from "../../src/entities/TaggingRecordOperation";
import { ensureUser } from "../../src/entities/User";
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
  CREATOR_ADDRESS,
  DEFAULT_TAGGING_FEE,
  DEFAULT_TAGGING_RECORD_ID,
  DEFAULT_TAG_IDS,
  TAGGER_ADDRESS,
} from "./fixtures";
import {
  buildCorrectionEvent,
  buildUpdatedEvent,
  createBaseRecord,
  mockTagCreatedEvent,
  mockTaggerSelfModifiedEvent,
  mockTaggingRecordCreatedEvent,
  mockTaggingRecordUpdatedEvent,
  setupChannel,
  setupGlobalSettings,
} from "./helpers";

// ── Shared helpers ──────────────────────────────────────────────────────

const CREATE_FEE = DEFAULT_TAGGING_FEE.times(GraphBigInt.fromI32(DEFAULT_TAG_IDS.length));

// ── Test 1: Tag detail query — creator vs sponsor ────────────────────────

test("Explorer tag detail: creationGasPaidBy has correct sponsor fields", () => {
  clearStore();
  setupGlobalSettings();

  // Simulate TAG creation where the gas payer (creator) is the sponsor.
  const tagEvent = mockTagCreatedEvent();
  recordTagCreationSponsor(tagEvent.transaction.from, tagEvent);

  // Simulate what the Explorer query would return:
  // query { tag(id: "808") { creatorUser { id } creationGasPaidBy { id isSponsor tagCreationsSponsored } } }
  const creatorUser = User.load(CREATOR_ADDRESS.toHexString());
  assert.assertTrue(changetype<i32>(creatorUser) !== 0, "Query: creatorUser should exist");

  const sponsor = creatorUser as User;
  assert.assertTrue(sponsor.isSponsor, "Query: creationGasPaidBy.isSponsor should be true");
  assert.assertTrue(
    sponsor.tagCreationsSponsored.equals(GraphBigInt.fromI32(1)),
    `Query: creationGasPaidBy.tagCreationsSponsored expected 1, got ${sponsor.tagCreationsSponsored.toString()}`,
  );

  // Simulate relay pattern: different gas payer.
  const tagEvent2 = mockTagCreatedEvent(2);
  tagEvent2.transaction.from = CHANNEL_OWNER_ADDRESS;
  recordTagCreationSponsor(tagEvent2.transaction.from, tagEvent2);

  const relayer = User.load(CHANNEL_OWNER_ADDRESS.toHexString()) as User;
  assert.assertTrue(relayer.isSponsor, "Query: relayer.isSponsor should be true");
  assert.assertTrue(
    relayer.tagCreationsSponsored.equals(GraphBigInt.fromI32(1)),
    `Query: relayer.tagCreationsSponsored expected 1, got ${relayer.tagCreationsSponsored.toString()}`,
  );

  clearStore();
});

// ── Test 2: TaggingRecord query — fee sponsor + gas sponsor ──────────────

test("Explorer tagging record detail: feeSponsorUser and gasPaidBy resolve correctly", () => {
  clearStore();
  createBaseRecord();

  // Simulate Explorer query:
  // query { taggingRecord(id: "9001") { taggerUser { id } gasPaidBy { id } feeSponsorUser { id } taggingFeeWei } }
  const record = TaggingRecord.load(DEFAULT_TAGGING_RECORD_ID.toString()) as TaggingRecord;

  // taggerUser should be TAGGER_ADDRESS
  assert.stringEquals(
    record.taggerUser,
    TAGGER_ADDRESS.toHexString(),
    `Query: taggerUser expected ${TAGGER_ADDRESS.toHexString()}, got ${record.taggerUser}`,
  );

  // gasPaidBy should be CHANNEL_OWNER_ADDRESS (transaction.from in mock)
  const gasPaidBy = record.gasPaidBy;
  assert.assertTrue(changetype<i32>(gasPaidBy) !== 0, "Query: gasPaidBy should be set");
  assert.stringEquals(
    gasPaidBy as string,
    CHANNEL_OWNER_ADDRESS.toHexString(),
    `Query: gasPaidBy expected ${CHANNEL_OWNER_ADDRESS.toHexString()}, got ${gasPaidBy as string}`,
  );

  // feeSponsorUser should be CHANNEL_ADDRESS (channel-mediated)
  const feeSponsorUser = record.feeSponsorUser;
  assert.assertTrue(changetype<i32>(feeSponsorUser) !== 0, "Query: feeSponsorUser should be set");
  assert.stringEquals(
    feeSponsorUser as string,
    CHANNEL_ADDRESS.toHexString(),
    `Query: feeSponsorUser expected ${CHANNEL_ADDRESS.toHexString()}, got ${feeSponsorUser as string}`,
  );

  // taggingFeeWei should be CREATE_FEE
  const taggingFeeWei = record.taggingFeeWei;
  assert.assertTrue(changetype<i32>(taggingFeeWei) !== 0, "Query: taggingFeeWei should be set");
  const taggingFeeWeiValue = taggingFeeWei as GraphBigInt;
  assert.assertTrue(
    taggingFeeWeiValue.equals(CREATE_FEE),
    `Query: taggingFeeWei expected ${CREATE_FEE.toString()}, got ${taggingFeeWeiValue.toString()}`,
  );

  // Now test escape-hatch correction: feeSponsorUser changes to tagger.
  const appendTags: GraphBigInt[] = [
    GraphBigInt.fromI32(101),
    GraphBigInt.fromI32(205),
    GraphBigInt.fromI32(309),
    GraphBigInt.fromI32(412),
  ];
  const updateEvent = buildUpdatedEvent(APPEND_ACTION, appendTags, 10);
  handleTaggingRecordUpdated(changetype<TaggingRecordUpdated>(updateEvent));

  const correctionEvent = buildCorrectionEvent(APPEND_ACTION, 11);
  handleTaggerSelfModified(changetype<TaggerSelfModified>(correctionEvent));

  // After correction, feeSponsorUser should be tagger (escape-hatch)
  const correctedRecord = TaggingRecord.load(DEFAULT_TAGGING_RECORD_ID.toString()) as TaggingRecord;
  const correctedFeeSponsorUser = correctedRecord.feeSponsorUser;
  assert.assertTrue(changetype<i32>(correctedFeeSponsorUser) !== 0, "Query after correction: feeSponsorUser should be set");
  assert.stringEquals(
    correctedFeeSponsorUser as string,
    TAGGER_ADDRESS.toHexString(),
    `Query after correction: feeSponsorUser expected ${TAGGER_ADDRESS.toHexString()}, got ${correctedFeeSponsorUser as string}`,
  );

  clearStore();
});

// ── Test 3: User profile query — sponsor aggregates ─────────────────────

test("Explorer user profile: sponsor aggregate fields match expected values", () => {
  clearStore();
  createBaseRecord();

  // Fire tag creation to add tagCreationsSponsored to CREATOR_ADDRESS.
  const tagEvent = mockTagCreatedEvent();
  recordTagCreationSponsor(tagEvent.transaction.from, tagEvent);

  // Simulate Explorer query:
  // query { user(id: "0x20...") { isSponsor tagCreationsSponsored taggingRecordsGasSponsored
  //         taggingRecordsFeeSponsored totalTaggingFeesSponsoredWei } }

  // Channel owner is gas sponsor (1 record created).
  const gasUser = User.load(CHANNEL_OWNER_ADDRESS.toHexString()) as User;
  assert.assertTrue(gasUser.isSponsor, "Query: gas sponsor isSponsor should be true");
  assert.assertTrue(
    gasUser.taggingRecordsGasSponsored.equals(GraphBigInt.fromI32(1)),
    `Query: taggingRecordsGasSponsored expected 1, got ${gasUser.taggingRecordsGasSponsored.toString()}`,
  );
  assert.assertTrue(
    gasUser.taggingRecordsFeeSponsored.equals(GraphBigInt.fromI32(0)),
    "Query: gas-only sponsor should have 0 fee sponsorships",
  );

  // Channel is fee sponsor (1 record created).
  const feeUser = User.load(CHANNEL_ADDRESS.toHexString()) as User;
  assert.assertTrue(feeUser.isSponsor, "Query: fee sponsor isSponsor should be true");
  assert.assertTrue(
    feeUser.taggingRecordsFeeSponsored.equals(GraphBigInt.fromI32(1)),
    `Query: taggingRecordsFeeSponsored expected 1, got ${feeUser.taggingRecordsFeeSponsored.toString()}`,
  );
  assert.assertTrue(
    feeUser.totalTaggingFeesSponsoredWei.equals(CREATE_FEE),
    `Query: totalTaggingFeesSponsoredWei expected ${CREATE_FEE.toString()}, got ${feeUser.totalTaggingFeesSponsoredWei.toString()}`,
  );

  // Creator has tag creation sponsorship.
  const creatorUser = User.load(CREATOR_ADDRESS.toHexString()) as User;
  assert.assertTrue(creatorUser.isSponsor, "Query: creator isSponsor should be true");
  assert.assertTrue(
    creatorUser.tagCreationsSponsored.equals(GraphBigInt.fromI32(1)),
    `Query: tagCreationsSponsored expected 1, got ${creatorUser.tagCreationsSponsored.toString()}`,
  );

  // Tagger has no sponsor activity.
  const taggerUser = User.load(TAGGER_ADDRESS.toHexString()) as User;
  assert.assertTrue(!taggerUser.isSponsor, "Query: tagger (non-sponsor) isSponsor should be false");
  assert.assertTrue(
    taggerUser.tagCreationsSponsored.equals(GraphBigInt.fromI32(0)),
    "Query: tagger tagCreationsSponsored should be 0",
  );
  assert.assertTrue(
    taggerUser.taggingRecordsFeeSponsored.equals(GraphBigInt.fromI32(0)),
    "Query: tagger taggingRecordsFeeSponsored should be 0",
  );

  clearStore();
});

// ── Test 4: Channel detail query — sponsorship totals ───────────────────

test("Explorer channel detail: taggingRecordsFeeSponsored and totalTaggingFeesSponsoredWei", () => {
  clearStore();
  createBaseRecord();

  // Add an APPEND with 2 new tags.
  const appendTags: GraphBigInt[] = [
    GraphBigInt.fromI32(101),
    GraphBigInt.fromI32(205),
    GraphBigInt.fromI32(309),
    GraphBigInt.fromI32(412),
    GraphBigInt.fromI32(513),
  ];
  const appendEvent = buildUpdatedEvent(APPEND_ACTION, appendTags, 10);
  handleTaggingRecordUpdated(changetype<TaggingRecordUpdated>(appendEvent));

  const appendFee = DEFAULT_TAGGING_FEE.times(GraphBigInt.fromI32(2));

  // Simulate Explorer query:
  // query { channel(id: "0x40...") { taggingRecordsFeeSponsored totalTaggingFeesSponsoredWei } }
  const channel = Channel.load(CHANNEL_ADDRESS.toHexString()) as Channel;
  assert.assertTrue(
    channel.taggingRecordsFeeSponsored.equals(GraphBigInt.fromI32(2)),
    `Query: channel.taggingRecordsFeeSponsored expected 2 (CREATE + APPEND), got ${channel.taggingRecordsFeeSponsored.toString()}`,
  );
  assert.assertTrue(
    channel.totalTaggingFeesSponsoredWei.equals(CREATE_FEE.plus(appendFee)),
    `Query: channel.totalTaggingFeesSponsoredWei expected ${CREATE_FEE.plus(appendFee).toString()}, got ${channel.totalTaggingFeesSponsoredWei.toString()}`,
  );

  clearStore();
});

// ── Test 5: Operation history — pagination and correction chains ─────────

test("Explorer operation history: operations in correct order with CORRECTED chain", () => {
  clearStore();
  createBaseRecord();

  // APPEND via escape hatch (will get corrected).
  const appendTags: GraphBigInt[] = [
    GraphBigInt.fromI32(101),
    GraphBigInt.fromI32(205),
    GraphBigInt.fromI32(309),
    GraphBigInt.fromI32(412),
  ];
  const updateEvent = buildUpdatedEvent(APPEND_ACTION, appendTags, 10);
  handleTaggingRecordUpdated(changetype<TaggingRecordUpdated>(updateEvent));

  const correctionEvent = buildCorrectionEvent(APPEND_ACTION, 11);
  handleTaggerSelfModified(changetype<TaggerSelfModified>(correctionEvent));

  // Simulate Explorer query:
  // query { taggingRecordOperations(where: { taggingRecord: "9001" }, orderBy: timestamp) {
  //   action feeSponsorUser { id } attributionSource correctsOperationId } }

  // Collect all operation IDs.
  const createOpId = buildTaggingRecordOperationId(mockTaggingRecordCreatedEvent());
  const observedOpId = buildTaggingRecordOperationId(updateEvent);
  const correctedOpId = buildTaggingRecordOperationId(correctionEvent);

  // CREATE operation
  const createOp = TaggingRecordOperation.load(createOpId) as TaggingRecordOperation;
  const createOpFeeSponsorUser = createOp.feeSponsorUser;
  assert.assertTrue(createOp.action == "CREATE", "Op 1: action should be CREATE");
  assert.assertTrue(createOp.attributionSource == "OBSERVED", "Op 1: attributionSource should be OBSERVED");
  assert.assertTrue(changetype<i32>(createOp.correctsOperationId) === 0, "Op 1: correctsOperationId should be null");
  assert.assertTrue(createOp.taggingRecord == DEFAULT_TAGGING_RECORD_ID.toString(), "Op 1: taggingRecord reference correct");
  assert.assertTrue(changetype<i32>(createOpFeeSponsorUser) !== 0, "Op 1: feeSponsorUser should be set");
  assert.stringEquals(
    createOpFeeSponsorUser as string,
    CHANNEL_ADDRESS.toHexString(),
    `Op 1: feeSponsorUser expected channel, got ${createOpFeeSponsorUser as string}`,
  );

  // OBSERVED APPEND operation
  const observedOp = TaggingRecordOperation.load(observedOpId) as TaggingRecordOperation;
  const observedOpFeeSponsorUser = observedOp.feeSponsorUser;
  assert.assertTrue(observedOp.action == "APPEND", "Op 2: action should be APPEND");
  assert.assertTrue(observedOp.attributionSource == "OBSERVED", "Op 2: attributionSource should be OBSERVED");
  assert.assertTrue(changetype<i32>(observedOp.correctsOperationId) === 0, "Op 2: correctsOperationId should be null");
  assert.assertTrue(changetype<i32>(observedOpFeeSponsorUser) !== 0, "Op 2: feeSponsorUser should be set");
  assert.stringEquals(
    observedOpFeeSponsorUser as string,
    CHANNEL_ADDRESS.toHexString(),
    `Op 2: feeSponsorUser expected channel, got ${observedOpFeeSponsorUser as string}`,
  );

  // CORRECTED APPEND operation
  const correctedOp = TaggingRecordOperation.load(correctedOpId) as TaggingRecordOperation;
  const correctedOpFeeSponsorUser = correctedOp.feeSponsorUser;
  assert.assertTrue(correctedOp.action == "APPEND", "Op 3: action should be APPEND");
  assert.assertTrue(correctedOp.attributionSource == "CORRECTED", "Op 3: attributionSource should be CORRECTED");
  assert.assertTrue(changetype<i32>(correctedOp.correctsOperationId) !== 0, "Op 3: correctsOperationId should be set");
  assert.assertTrue(
    (correctedOp.correctsOperationId as Bytes).toHexString() == observedOpId.toHexString(),
    "Op 3: correctsOperationId should point to the observed operation",
  );
  assert.assertTrue(changetype<i32>(correctedOpFeeSponsorUser) !== 0, "Op 3: feeSponsorUser should be set");
  assert.stringEquals(
    correctedOpFeeSponsorUser as string,
    TAGGER_ADDRESS.toHexString(),
    `Op 3: feeSponsorUser expected tagger, got ${correctedOpFeeSponsorUser as string}`,
  );

  // All operations reference the same taggingRecord — pagination won't break the chain.
  assert.assertTrue(
    observedOp.taggingRecord == DEFAULT_TAGGING_RECORD_ID.toString(),
    "Op 2: taggingRecord reference should match",
  );
  assert.assertTrue(
    correctedOp.taggingRecord == DEFAULT_TAGGING_RECORD_ID.toString(),
    "Op 3: taggingRecord reference should match",
  );

  clearStore();
});

// ── Test 6: Self-sponsored vs subsidized detection ──────────────────────

test("Explorer: self-sponsored vs subsidized detection from entity fields", () => {
  clearStore();
  createBaseRecord();

  // Scenario A: Channel-mediated (subsidized) — tagger != feeSponsorUser.
  const record = TaggingRecord.load(DEFAULT_TAGGING_RECORD_ID.toString()) as TaggingRecord;
  assert.assertTrue(changetype<i32>(record.feeSponsorUser) !== 0, "Channel-mediated: feeSponsorUser should be set");
  assert.assertTrue(changetype<i32>(record.gasPaidBy) !== 0, "Channel-mediated: gasPaidBy should be set");
  const isSelfSponsored = record.taggerUser == (record.feeSponsorUser as string) && record.taggerUser == (record.gasPaidBy as string);
  const isSubsidized = !isSelfSponsored;

  assert.assertTrue(!isSelfSponsored, "Channel-mediated: should NOT be detected as self-sponsored");
  assert.assertTrue(isSubsidized, "Channel-mediated: should be detected as subsidized");

  // Scenario B: Escape hatch (self-sponsored) — correction makes tagger == feeSponsorUser.
  const appendTags: GraphBigInt[] = [
    GraphBigInt.fromI32(101),
    GraphBigInt.fromI32(205),
    GraphBigInt.fromI32(309),
    GraphBigInt.fromI32(412),
  ];
  const updateEvent = buildUpdatedEvent(APPEND_ACTION, appendTags, 10);
  handleTaggingRecordUpdated(changetype<TaggingRecordUpdated>(updateEvent));

  const correctionEvent = buildCorrectionEvent(APPEND_ACTION, 11);
  handleTaggerSelfModified(changetype<TaggerSelfModified>(correctionEvent));

  const correctedRecord = TaggingRecord.load(DEFAULT_TAGGING_RECORD_ID.toString()) as TaggingRecord;

  // After correction: tagger == feeSponsorUser (tagger paid the fee directly).
  assert.assertTrue(changetype<i32>(correctedRecord.feeSponsorUser) !== 0, "Escape hatch: feeSponsorUser should be set");
  const correctedIsSelfSponsored = correctedRecord.taggerUser == (correctedRecord.feeSponsorUser as string);
  const correctedIsSubsidized = !correctedIsSelfSponsored;

  assert.assertTrue(correctedIsSelfSponsored, "Escape hatch: should be detected as self-sponsored");
  assert.assertTrue(!correctedIsSubsidized, "Escape hatch: should NOT be detected as subsidized");

  // Verify via operation-level inspection (Explorer could also query operations).
  const correctedOpId = buildTaggingRecordOperationId(correctionEvent);
  const correctedOp = TaggingRecordOperation.load(correctedOpId) as TaggingRecordOperation;
  assert.assertTrue(changetype<i32>(correctedOp.feeSponsorUser) !== 0, "Operation-level: corrected op feeSponsorUser should be set");
  const opIsSelfSponsored = correctedOp.taggerUser == (correctedOp.feeSponsorUser as string);
  assert.assertTrue(opIsSelfSponsored, "Operation-level: corrected op should be self-sponsored");

  clearStore();
});
