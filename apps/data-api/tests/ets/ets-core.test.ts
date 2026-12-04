import { BigDecimal, BigInt as GraphBigInt } from "@graphprotocol/graph-ts";
import { assert, clearStore, test } from "matchstick-as/assembly/index";
import { Channel, Creator, Platform, TaggingRecord, Target } from "../../src/generated/schema";
import {
  handleFundsWithdrawn,
  handleInitialized,
  handleTaggingFeeSet,
  handleTaggingRecordCreated,
  handleTargetDataFeeAccrued,
  handleTargetDataFeeSet,
} from "../../src/mappings/ETS";
import { withoutReceipt } from "../shared/event-base";
import {
  mockETSInitializedEvent,
  mockETSTaggingFeeSetEvent,
  mockETSTargetDataFeeSetEvent,
  mockFundsWithdrawnEvent,
  mockTaggingRecordCreatedEvent,
  mockTargetDataFeeAccruedEvent,
} from "../shared/events/ets";
import {
  CHANNEL_ADDRESS,
  CREATOR_ADDRESS,
  DEFAULT_GAS_PRICE,
  DEFAULT_GAS_USED,
  DEFAULT_TAGGING_FEE,
  DEFAULT_TAGGING_RECORD_ID,
  DEFAULT_TAG_IDS,
  DEFAULT_TARGET_ID,
  RELAYER_ADDRESS,
  TAGGER_ADDRESS,
} from "../shared/fixtures";
import { mockChannelContracts, mockTagContracts, setupGlobalSettings } from "./helpers";

function expectedTaggingFee(tagCount: i32): GraphBigInt {
  return DEFAULT_TAGGING_FEE.times(GraphBigInt.fromI32(tagCount));
}

function expectedGasCost(): GraphBigInt {
  return DEFAULT_GAS_USED.times(DEFAULT_GAS_PRICE);
}

test("handleInitialized updates Release ETS version data", () => {
  clearStore();

  const event = mockETSInitializedEvent(7);
  handleInitialized(event);

  assert.fieldEquals("Release", "ETSRelease", "ets", event.address.toHexString());
  assert.fieldEquals("Release", "ETSRelease", "etsVersion", "7");
  assert.fieldEquals("Release", "ETSRelease", "etsVersionDate", event.block.timestamp.toString());

  clearStore();
});

test("handleTaggingFeeSet updates global tagging fee", () => {
  clearStore();

  setupGlobalSettings();
  const newFee = DEFAULT_TAGGING_FEE.times(GraphBigInt.fromI32(2));
  const event = mockETSTaggingFeeSetEvent(newFee);
  handleTaggingFeeSet(event);

  assert.fieldEquals("GlobalSettings", "globalSettings", "taggingFee", newFee.toString());

  clearStore();
});

test("handleTargetDataFeeSet updates the global target-data fee", () => {
  clearStore();

  setupGlobalSettings();
  const newFee = GraphBigInt.fromString("100000000000000");
  handleTargetDataFeeSet(mockETSTargetDataFeeSetEvent(newFee));

  assert.fieldEquals("GlobalSettings", "globalSettings", "targetDataFee", newFee.toString());
  // The tagging fee is a separate knob and must not move.
  assert.fieldEquals("GlobalSettings", "globalSettings", "taggingFee", DEFAULT_TAGGING_FEE.toString());

  clearStore();
});

test("handleTargetDataFeeAccrued reports target-data revenue separately and adds it to total revenue", () => {
  clearStore();

  setupGlobalSettings();
  mockChannelContracts();
  mockTagContracts(DEFAULT_TAG_IDS);

  const created = mockTaggingRecordCreatedEvent();
  created.transaction.from = RELAYER_ADDRESS;
  handleTaggingRecordCreated(created);
  const taggingRevenue = (Platform.load("ETSPlatform") as Platform).taggingFeesRevenueEth;

  // Two fee-paying inputs, including one at a changed fee: revenue is read
  // from each event's amount, not derived from the current setting.
  handleTargetDataFeeAccrued(mockTargetDataFeeAccruedEvent(GraphBigInt.fromString("100000000000000"), 2));
  handleTargetDataFeeAccrued(mockTargetDataFeeAccruedEvent(GraphBigInt.fromString("300000000000000"), 3));

  assert.fieldEquals("Platform", "ETSPlatform", "targetDataFeesRevenueEth", "0.0004");
  assert.fieldEquals("Platform", "ETSPlatform", "targetDataFeeCount", "2");
  assert.fieldEquals("Platform", "ETSPlatform", "taggingFeesRevenueEth", taggingRevenue.toString());
  assert.fieldEquals(
    "Platform",
    "ETSPlatform",
    "totalRevenueEth",
    taggingRevenue.plus(BigDecimal.fromString("0.0004")).toString(),
  );

  clearStore();
});

test("handleTaggingRecordCreated updates attribution, stats, and platform gas accounting", () => {
  clearStore();

  setupGlobalSettings();
  mockChannelContracts();
  mockTagContracts(DEFAULT_TAG_IDS);

  const event = mockTaggingRecordCreatedEvent();
  event.transaction.from = RELAYER_ADDRESS;
  handleTaggingRecordCreated(event);

  const record = TaggingRecord.load(DEFAULT_TAGGING_RECORD_ID.toString()) as TaggingRecord;
  assert.stringEquals(record.taggerUser, TAGGER_ADDRESS.toHexString(), "taggerUser should match event tagger");
  assert.assertNotNull(record.gasPaidBy, "gasPaidBy should be set");
  assert.stringEquals(record.gasPaidBy as string, RELAYER_ADDRESS.toHexString(), "gasPaidBy should match relayer");
  assert.assertNotNull(record.feeSponsorUser, "feeSponsorUser should be set");
  assert.stringEquals(
    record.feeSponsorUser as string,
    CHANNEL_ADDRESS.toHexString(),
    "feeSponsorUser should be channel",
  );
  assert.assertTrue(changetype<i32>(record.taggingFeeWei) !== 0, "taggingFeeWei should be set");
  assert.fieldEquals(
    "TaggingRecord",
    DEFAULT_TAGGING_RECORD_ID.toString(),
    "taggingFeeWei",
    expectedTaggingFee(DEFAULT_TAG_IDS.length).toString(),
  );

  const channel = Channel.load(CHANNEL_ADDRESS.toHexString()) as Channel;
  assert.bigIntEquals(
    channel.taggingRecordsPublished,
    GraphBigInt.fromI32(1),
    "channel taggingRecordsPublished should be 1",
  );
  assert.bigIntEquals(channel.tagsApplied, GraphBigInt.fromI32(DEFAULT_TAG_IDS.length), "channel tagsApplied should match tag count");
  assert.bigIntEquals(
    channel.taggingRecordTxns,
    GraphBigInt.fromI32(DEFAULT_TAG_IDS.length),
    "channel taggingRecordTxns should increment per tag",
  );
  assert.bigIntEquals(
    channel.publishedTagsAddedToTaggingRecords,
    GraphBigInt.fromI32(DEFAULT_TAG_IDS.length),
    "channel publishedTagsAddedToTaggingRecords should match tag count",
  );

  const creator = Creator.load(CREATOR_ADDRESS.toHexString()) as Creator;
  assert.bigIntEquals(
    creator.createdTagsAddedToTaggingRecords,
    GraphBigInt.fromI32(DEFAULT_TAG_IDS.length),
    "creator createdTagsAddedToTaggingRecords should match tag count",
  );

  // Target citation counter: initialized to 0 in ensureTarget, bumped once per
  // record create (a multi-tag record still cites the target exactly once).
  const target = Target.load(DEFAULT_TARGET_ID.toString()) as Target;
  assert.bigIntEquals(
    target.taggingRecordCount,
    GraphBigInt.fromI32(1),
    "target taggingRecordCount should be 1 after one record",
  );

  const platform = Platform.load("ETSPlatform") as Platform;
  const gasCost = expectedGasCost();
  assert.bigIntEquals(platform.totalTaggingGasCostWei, gasCost, "platform totalTaggingGasCostWei should update");
  assert.bigIntEquals(platform.totalGasCostWei, gasCost, "platform totalGasCostWei should update");

  clearStore();
});

test("handleTaggingRecordCreated does not double-count the target on a duplicate event", () => {
  clearStore();

  setupGlobalSettings();
  mockChannelContracts();
  mockTagContracts(DEFAULT_TAG_IDS);

  // First create bumps the target's citation counter to 1.
  const first = mockTaggingRecordCreatedEvent();
  first.transaction.from = RELAYER_ADDRESS;
  handleTaggingRecordCreated(first);

  // Re-delivering the same record id (chain re-org / duplicate event) must be a
  // no-op: the early TaggingRecord.load() guard returns before the counter bump.
  const duplicate = mockTaggingRecordCreatedEvent();
  duplicate.transaction.from = RELAYER_ADDRESS;
  handleTaggingRecordCreated(duplicate);

  const target = Target.load(DEFAULT_TARGET_ID.toString()) as Target;
  assert.bigIntEquals(
    target.taggingRecordCount,
    GraphBigInt.fromI32(1),
    "target taggingRecordCount should stay 1 after a duplicate event",
  );

  clearStore();
});

test("handleTaggingRecordCreated without receipt preserves sponsors and leaves gas fields null", () => {
  clearStore();

  setupGlobalSettings();
  mockChannelContracts();
  mockTagContracts(DEFAULT_TAG_IDS);

  const event = withoutReceipt(mockTaggingRecordCreatedEvent());
  event.transaction.from = RELAYER_ADDRESS;
  handleTaggingRecordCreated(event);

  const record = TaggingRecord.load(DEFAULT_TAGGING_RECORD_ID.toString()) as TaggingRecord;
  assert.assertTrue(changetype<i32>(record.gasUsed) === 0, "gasUsed should be null when receipt is missing");
  assert.assertTrue(changetype<i32>(record.gasCostWei) === 0, "gasCostWei should be null when receipt is missing");
  assert.assertNotNull(record.gasPaidBy, "gasPaidBy should be set");
  assert.stringEquals(record.gasPaidBy as string, RELAYER_ADDRESS.toHexString(), "gasPaidBy should still be set");
  assert.assertNotNull(record.feeSponsorUser, "feeSponsorUser should be set");
  assert.stringEquals(
    record.feeSponsorUser as string,
    CHANNEL_ADDRESS.toHexString(),
    "feeSponsorUser should remain channel",
  );

  const platform = Platform.load("ETSPlatform") as Platform;
  assert.bigIntEquals(platform.totalTaggingGasCostWei, GraphBigInt.fromI32(0), "platform tagging gas cost should remain zero");

  clearStore();
});

test("handleFundsWithdrawn is a no-op", () => {
  clearStore();

  setupGlobalSettings();
  mockChannelContracts();
  mockTagContracts(DEFAULT_TAG_IDS);

  const event = mockTaggingRecordCreatedEvent();
  handleTaggingRecordCreated(event);

  const before = Platform.load("ETSPlatform") as Platform;
  const feesBefore = before.totalTaggingFeesSponsoredWei;
  const gasBefore = before.totalTaggingGasCostWei;

  handleFundsWithdrawn(mockFundsWithdrawnEvent());

  const after = Platform.load("ETSPlatform") as Platform;
  assert.bigIntEquals(after.totalTaggingFeesSponsoredWei, feesBefore, "platform fees should be unchanged");
  assert.bigIntEquals(after.totalTaggingGasCostWei, gasBefore, "platform gas costs should be unchanged");

  clearStore();
});
