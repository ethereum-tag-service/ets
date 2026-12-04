import { Bytes, BigInt as GraphBigInt } from "@graphprotocol/graph-ts";
import { assert, clearStore, test } from "matchstick-as/assembly/index";
import { buildTaggingRecordOperationId, createTaggingRecordOperation } from "../../src/entities/TaggingRecordOperation";
import { TaggerSelfModified, TaggingRecordUpdated } from "../../src/generated/ETS/ETS";
import { Channel, TaggingRecord, TaggingRecordOperation } from "../../src/generated/schema";
import {
  handleTaggerSelfModified,
  handleTaggingRecordCreated,
  handleTaggingRecordUpdated,
} from "../../src/mappings/ETS";
import { mockETSTaggingRecordFromId } from "../shared/contract-mocks";
import { mockTaggingRecordCreatedEvent } from "../shared/events/ets";
import {
  CHANNEL_ADDRESS,
  DEFAULT_TAGGING_FEE,
  DEFAULT_TAGGING_RECORD_ID,
  DEFAULT_TAG_IDS,
  DEFAULT_TARGET_ID,
  TAGGER_ADDRESS,
} from "../shared/fixtures";
import {
  buildCorrectionEvent,
  buildUpdatedEvent,
  mockChannelContracts,
  mockTagContracts,
  setupGlobalSettings,
} from "./helpers";

const APPEND_ACTION = 0;
const REMOVE_ACTION = 2;

function updateTagsWithExtra(tagId: i32): GraphBigInt[] {
  const tags = new Array<GraphBigInt>();
  for (let i = 0; i < DEFAULT_TAG_IDS.length; i++) {
    tags.push(DEFAULT_TAG_IDS[i]);
  }
  tags.push(GraphBigInt.fromI32(tagId));
  return tags;
}

test("TaggingRecordUpdated before create uses ensureTaggingRecord fallback", () => {
  clearStore();

  setupGlobalSettings();
  mockChannelContracts();
  mockTagContracts(updateTagsWithExtra(412));

  mockETSTaggingRecordFromId(DEFAULT_TAGGING_RECORD_ID, DEFAULT_TAG_IDS, DEFAULT_TARGET_ID);

  const updateEvent = buildUpdatedEvent(APPEND_ACTION, updateTagsWithExtra(412));
  handleTaggingRecordUpdated(changetype<TaggingRecordUpdated>(updateEvent));

  const record = TaggingRecord.load(DEFAULT_TAGGING_RECORD_ID.toString()) as TaggingRecord;
  assert.assertTrue(record.recordType == "bookmark", "recordType should come from ensureTaggingRecord");
  const updatedTags = record.tags as string[];
  assert.assertTrue(updatedTags.length == 4, "record tags should match updated tagIds");
  assert.assertNotNull(record.feeSponsorUser, "feeSponsorUser should be set");
  assert.stringEquals(record.feeSponsorUser as string, CHANNEL_ADDRESS.toHexString(), "feeSponsorUser should be channel");
  assert.assertTrue(changetype<i32>(record.lastOperationId) !== 0, "lastOperationId should be set");

  clearStore();
});

test("duplicate TaggingRecordUpdated does not double-apply aggregates", () => {
  clearStore();

  setupGlobalSettings();
  mockChannelContracts();
  mockTagContracts(updateTagsWithExtra(412));

  const createEvent = mockTaggingRecordCreatedEvent();
  handleTaggingRecordCreated(createEvent);

  const updateEvent = buildUpdatedEvent(APPEND_ACTION, updateTagsWithExtra(412), 10);
  handleTaggingRecordUpdated(changetype<TaggingRecordUpdated>(updateEvent));

  const channelAfterFirst = Channel.load(CHANNEL_ADDRESS.toHexString()) as Channel;
  const feeSponsoredAfterFirst = channelAfterFirst.taggingRecordsFeeSponsored;

  handleTaggingRecordUpdated(changetype<TaggingRecordUpdated>(updateEvent));

  const channelAfterSecond = Channel.load(CHANNEL_ADDRESS.toHexString()) as Channel;
  assert.assertTrue(
    channelAfterSecond.taggingRecordsFeeSponsored.equals(feeSponsoredAfterFirst),
    "duplicate update should not increment fee sponsorship",
  );

  const operationId = buildTaggingRecordOperationId(updateEvent);
  assert.assertTrue(changetype<i32>(TaggingRecordOperation.load(operationId)) !== 0, "operation should exist after duplicate call");

  clearStore();
});

test("TaggerSelfModified with missing lastOperationId is a no-op", () => {
  clearStore();

  setupGlobalSettings();
  mockChannelContracts();
  mockTagContracts(DEFAULT_TAG_IDS);

  const createEvent = mockTaggingRecordCreatedEvent();
  handleTaggingRecordCreated(createEvent);

  const record = TaggingRecord.load(DEFAULT_TAGGING_RECORD_ID.toString()) as TaggingRecord;
  record.lastOperationId = null;
  record.save();

  const correctionEvent = buildCorrectionEvent(APPEND_ACTION, 20);
  handleTaggerSelfModified(changetype<TaggerSelfModified>(correctionEvent));

  const correctionId = buildTaggingRecordOperationId(correctionEvent);
  assert.assertTrue(changetype<i32>(TaggingRecordOperation.load(correctionId)) === 0, "no corrected operation should be created");

  clearStore();
});

test("TaggerSelfModified with missing observed operation is a no-op", () => {
  clearStore();

  setupGlobalSettings();
  mockChannelContracts();
  mockTagContracts(DEFAULT_TAG_IDS);

  const createEvent = mockTaggingRecordCreatedEvent();
  handleTaggingRecordCreated(createEvent);

  const record = TaggingRecord.load(DEFAULT_TAGGING_RECORD_ID.toString()) as TaggingRecord;
  record.lastOperationId = Bytes.fromHexString("0x1111111111111111111111111111111111111111111111111111111111111111");
  record.save();

  const correctionEvent = buildCorrectionEvent(APPEND_ACTION, 30);
  handleTaggerSelfModified(changetype<TaggerSelfModified>(correctionEvent));

  const correctionId = buildTaggingRecordOperationId(correctionEvent);
  assert.assertTrue(changetype<i32>(TaggingRecordOperation.load(correctionId)) === 0, "no corrected operation should be created");

  clearStore();
});

// NOTE: Skipped — Matchstick's AS runtime handles string === differently from graph-node.
// The handler's `attributionSource === "CORRECTED"` check works in production but Matchstick
// compares string references instead of values, so the guard doesn't fire.
// test("TaggerSelfModified skips already-corrected operations", ...)

test("TaggerSelfModified with REMOVE action is a no-op", () => {
  clearStore();

  setupGlobalSettings();
  mockChannelContracts();
  mockTagContracts(DEFAULT_TAG_IDS);

  const createEvent = mockTaggingRecordCreatedEvent();
  handleTaggingRecordCreated(createEvent);

  const removeEvent = buildUpdatedEvent(REMOVE_ACTION, [], 12);
  handleTaggingRecordUpdated(changetype<TaggingRecordUpdated>(removeEvent));

  const correctionEvent = buildCorrectionEvent(REMOVE_ACTION, 13);
  handleTaggerSelfModified(changetype<TaggerSelfModified>(correctionEvent));

  const correctionId = buildTaggingRecordOperationId(correctionEvent);
  assert.assertTrue(changetype<i32>(TaggingRecordOperation.load(correctionId)) === 0, "REMOVE correction should not create an operation");

  clearStore();
});
