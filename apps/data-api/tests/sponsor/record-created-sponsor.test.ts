import { BigInt as GraphBigInt } from "@graphprotocol/graph-ts";
import { clearStore, assert as matchstickAssert, test } from "matchstick-as/assembly/index";
import { applyChannelFeeSponsorship } from "../../src/entities/Channel";
import { ensurePlatform, recordPlatformTaggingFeeSponsorship } from "../../src/entities/Platform";
import { applyTaggingFeeSponsor, recordTaggingGasSponsor } from "../../src/entities/Sponsor";
import { buildTaggingRecordOperationId, createTaggingRecordOperation } from "../../src/entities/TaggingRecordOperation";
import { ensureUser } from "../../src/entities/User";
import { TaggingRecord } from "../../src/generated/schema";
import {
  CHANNEL_ADDRESS,
  CHANNEL_OWNER_ADDRESS,
  DEFAULT_TAGGING_FEE,
  DEFAULT_TAGGING_RECORD_ID,
  DEFAULT_TAG_IDS,
  DEFAULT_TARGET_ID,
  TAGGER_ADDRESS,
} from "./fixtures";
import {
  assertOperationFields,
  assertUserSponsorFields,
  mockTaggingRecordCreatedEvent,
  setupChannel,
  setupGlobalSettings,
} from "./helpers";

/**
 * Simulates the core flow of handleTaggingRecordCreated:
 * creates a TaggingRecord, TaggingRecordOperation, and applies all sponsor aggregates.
 * We call entity functions directly to avoid contract-call dependencies in ensureChannel.
 */
function simulateTaggingRecordCreated(logIndex: i32 = 1): TaggingRecord {
  const event = mockTaggingRecordCreatedEvent(logIndex);
  const tagCount = DEFAULT_TAG_IDS.length;
  const taggingFeeWei = DEFAULT_TAGGING_FEE.times(GraphBigInt.fromI32(tagCount));

  const gasSponsorUser = ensureUser(event.transaction.from, event);
  const feeSponsorUser = ensureUser(CHANNEL_ADDRESS, event);

  const taggingRecord = new TaggingRecord(DEFAULT_TAGGING_RECORD_ID.toString());
  taggingRecord.txnHash = event.transaction.hash.toHexString();
  taggingRecord.tags = [DEFAULT_TAG_IDS[0].toString(), DEFAULT_TAG_IDS[1].toString(), DEFAULT_TAG_IDS[2].toString()];
  taggingRecord.target = DEFAULT_TARGET_ID.toString();
  taggingRecord.recordType = "bookmark";
  taggingRecord.channel = CHANNEL_ADDRESS.toHexString();
  taggingRecord.tagger = TAGGER_ADDRESS.toHexString();
  taggingRecord.taggerUser = ensureUser(TAGGER_ADDRESS, event).id;
  taggingRecord.timestamp = event.block.timestamp;
  taggingRecord.gasPaidBy = gasSponsorUser.id;
  taggingRecord.gasPrice = event.transaction.gasPrice;

  const operationId = buildTaggingRecordOperationId(event);
  taggingRecord.feeSponsorUser = feeSponsorUser.id;
  taggingRecord.taggingFeeWei = taggingFeeWei;
  taggingRecord.attributionMode = "ASSERTED";
  taggingRecord.lastOperationId = operationId;

  const receipt = event.receipt;
  if (receipt) {
    taggingRecord.gasUsed = receipt.gasUsed;
    taggingRecord.gasCostWei = receipt.gasUsed.times(event.transaction.gasPrice);
  }

  taggingRecord.save();

  createTaggingRecordOperation(
    operationId,
    taggingRecord.id,
    "CREATE",
    TAGGER_ADDRESS,
    event.transaction.from,
    CHANNEL_ADDRESS,
    null,
    taggingFeeWei,
    GraphBigInt.fromI32(0),
    GraphBigInt.fromI32(tagCount),
    GraphBigInt.fromI32(0),
    "ASSERTED",
    "OBSERVED",
    null,
    null,
    event,
  );

  recordTaggingGasSponsor(event.transaction.from, event);
  applyTaggingFeeSponsor(CHANNEL_ADDRESS, taggingFeeWei, GraphBigInt.fromI32(0), event);
  applyChannelFeeSponsorship(CHANNEL_ADDRESS, taggingFeeWei, GraphBigInt.fromI32(0), event);
  recordPlatformTaggingFeeSponsorship(taggingFeeWei, event);

  return taggingRecord;
}

// Test 1: Basic record creation via channel
test("TaggingRecordCreated sets feeSponsorUser to channel and computes taggingFeeWei", () => {
  clearStore();
  setupGlobalSettings();

  const event = mockTaggingRecordCreatedEvent();
  setupChannel(event);

  simulateTaggingRecordCreated();

  const totalFee = DEFAULT_TAGGING_FEE.times(GraphBigInt.fromI32(DEFAULT_TAG_IDS.length));

  matchstickAssert.fieldEquals(
    "TaggingRecord",
    DEFAULT_TAGGING_RECORD_ID.toString(),
    "feeSponsorUser",
    CHANNEL_ADDRESS.toHexString(),
  );
  matchstickAssert.fieldEquals(
    "TaggingRecord",
    DEFAULT_TAGGING_RECORD_ID.toString(),
    "taggingFeeWei",
    totalFee.toString(),
  );
  matchstickAssert.fieldEquals(
    "TaggingRecord",
    DEFAULT_TAGGING_RECORD_ID.toString(),
    "gasPaidBy",
    CHANNEL_OWNER_ADDRESS.toHexString(),
  );

  clearStore();
});

// Test 2: TaggingRecordOperation created correctly
test("TaggingRecordCreated produces a CREATE operation with correct sponsor fields", () => {
  clearStore();
  setupGlobalSettings();

  const event = mockTaggingRecordCreatedEvent();
  setupChannel(event);

  simulateTaggingRecordCreated();

  const operationId = buildTaggingRecordOperationId(event);
  const totalFee = DEFAULT_TAGGING_FEE.times(GraphBigInt.fromI32(DEFAULT_TAG_IDS.length));

  assertOperationFields(
    operationId,
    DEFAULT_TAGGING_RECORD_ID.toString(),
    "CREATE",
    TAGGER_ADDRESS.toHexString(),
    CHANNEL_OWNER_ADDRESS.toHexString(),
    CHANNEL_ADDRESS.toHexString(),
    totalFee,
    GraphBigInt.fromI32(DEFAULT_TAG_IDS.length),
    GraphBigInt.fromI32(0),
    "OBSERVED",
    event,
  );

  clearStore();
});

// Test 3: User sponsor aggregates updated
test("TaggingRecordCreated updates gas and fee sponsor User aggregates", () => {
  clearStore();
  setupGlobalSettings();

  const event = mockTaggingRecordCreatedEvent();
  setupChannel(event);

  simulateTaggingRecordCreated();

  const totalFee = DEFAULT_TAGGING_FEE.times(GraphBigInt.fromI32(DEFAULT_TAG_IDS.length));

  // Channel (fee sponsor): isSponsor=true, taggingRecordsFeeSponsored=1, totalTaggingFeesSponsoredWei=fee
  assertUserSponsorFields(
    CHANNEL_ADDRESS.toHexString(),
    true,
    GraphBigInt.fromI32(0),
    GraphBigInt.fromI32(0),
    GraphBigInt.fromI32(1),
    totalFee,
  );

  // Gas sponsor (CHANNEL_OWNER_ADDRESS = event.transaction.from): isSponsor=true, taggingRecordsGasSponsored=1
  assertUserSponsorFields(
    CHANNEL_OWNER_ADDRESS.toHexString(),
    true,
    GraphBigInt.fromI32(0),
    GraphBigInt.fromI32(1),
    GraphBigInt.fromI32(0),
    GraphBigInt.fromI32(0),
  );

  clearStore();
});

// Test 4: Channel entity aggregates updated
test("TaggingRecordCreated updates Channel fee sponsorship aggregates", () => {
  clearStore();
  setupGlobalSettings();

  const event = mockTaggingRecordCreatedEvent();
  setupChannel(event);

  simulateTaggingRecordCreated();

  const totalFee = DEFAULT_TAGGING_FEE.times(GraphBigInt.fromI32(DEFAULT_TAG_IDS.length));

  matchstickAssert.fieldEquals("Channel", CHANNEL_ADDRESS.toHexString(), "taggingRecordsFeeSponsored", "1");
  matchstickAssert.fieldEquals(
    "Channel",
    CHANNEL_ADDRESS.toHexString(),
    "totalTaggingFeesSponsoredWei",
    totalFee.toString(),
  );

  clearStore();
});

// Test 5: Platform aggregates updated
test("TaggingRecordCreated updates Platform totalTaggingFeesSponsoredWei and sponsorCount", () => {
  clearStore();
  setupGlobalSettings();

  const event = mockTaggingRecordCreatedEvent();
  setupChannel(event);

  simulateTaggingRecordCreated();

  const totalFee = DEFAULT_TAGGING_FEE.times(GraphBigInt.fromI32(DEFAULT_TAG_IDS.length));
  const platform = ensurePlatform(event);

  assert(
    platform.totalTaggingFeesSponsoredWei.equals(totalFee),
    `Platform totalTaggingFeesSponsoredWei: got ${platform.totalTaggingFeesSponsoredWei.toString()}, expected ${totalFee.toString()}`,
  );
  // Two unique sponsors: CHANNEL_ADDRESS (fee) and CHANNEL_OWNER_ADDRESS (gas)
  assert(
    platform.sponsorCount.equals(GraphBigInt.fromI32(2)),
    `Platform sponsorCount: got ${platform.sponsorCount.toString()}, expected 2`,
  );

  clearStore();
});

// Test 6: lastOperationId set correctly
test("TaggingRecordCreated sets lastOperationId on the TaggingRecord", () => {
  clearStore();
  setupGlobalSettings();

  const event = mockTaggingRecordCreatedEvent();
  setupChannel(event);

  simulateTaggingRecordCreated();

  const operationId = buildTaggingRecordOperationId(event);

  matchstickAssert.fieldEquals(
    "TaggingRecord",
    DEFAULT_TAGGING_RECORD_ID.toString(),
    "lastOperationId",
    operationId.toHexString(),
  );

  clearStore();
});
