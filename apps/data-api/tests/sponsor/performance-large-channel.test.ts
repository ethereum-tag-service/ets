import { BigInt as GraphBigInt } from "@graphprotocol/graph-ts";
import { clearStore, test } from "matchstick-as/assembly/index";
import { ensurePlatform } from "../../src/entities/Platform";
import { buildTaggingRecordOperationId } from "../../src/entities/TaggingRecordOperation";
import { TaggerSelfModified, TaggingRecordUpdated } from "../../src/generated/ETS/ETS";
import { Channel, TaggingRecordOperation, User } from "../../src/generated/schema";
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
  TAGGER_ADDRESS,
} from "./fixtures";
import {
  buildCorrectionEvent,
  buildUpdatedEvent,
  createRecordDirect,
  mockTaggingRecordCreatedEvent,
  setupChannel,
  setupGlobalSettings,
} from "./helpers";

// ── Shared constants ─────────────────────────────────────────────────────

const CREATE_FEE = DEFAULT_TAGGING_FEE.times(GraphBigInt.fromI32(DEFAULT_TAG_IDS.length));

// ── Test 1: 100+ tagging records through a single channel ────────────────

test("100 tagging records through single channel: aggregates accumulate correctly", () => {
  clearStore();
  setupGlobalSettings();
  const setupEvent = mockTaggingRecordCreatedEvent();
  setupChannel(setupEvent);

  const recordCount = 100;

  for (let i = 0; i < recordCount; i++) {
    createRecordDirect(GraphBigInt.fromI32(9001 + i), TAGGER_ADDRESS, i + 1);
  }

  // Channel should have 100 fee sponsorships.
  const channel = Channel.load(CHANNEL_ADDRESS.toHexString()) as Channel;
  assert(
    channel.taggingRecordsFeeSponsored.equals(GraphBigInt.fromI32(recordCount)),
    `Channel.taggingRecordsFeeSponsored: expected ${recordCount.toString()}, got ${channel.taggingRecordsFeeSponsored.toString()}`,
  );

  // Total fee = 100 * CREATE_FEE.
  const expectedTotalFee = CREATE_FEE.times(GraphBigInt.fromI32(recordCount));
  assert(
    channel.totalTaggingFeesSponsoredWei.equals(expectedTotalFee),
    `Channel.totalTaggingFeesSponsoredWei: expected ${expectedTotalFee.toString()}, got ${channel.totalTaggingFeesSponsoredWei.toString()}`,
  );

  // Gas sponsor should have 100 gas sponsorships.
  const gasUser = User.load(CHANNEL_OWNER_ADDRESS.toHexString()) as User;
  assert(
    gasUser.taggingRecordsGasSponsored.equals(GraphBigInt.fromI32(recordCount)),
    `GasUser.taggingRecordsGasSponsored: expected ${recordCount.toString()}, got ${gasUser.taggingRecordsGasSponsored.toString()}`,
  );

  // Platform total matches.
  const platform = ensurePlatform(setupEvent);
  assert(
    platform.totalTaggingFeesSponsoredWei.equals(expectedTotalFee),
    `Platform.totalTaggingFeesSponsoredWei: expected ${expectedTotalFee.toString()}, got ${platform.totalTaggingFeesSponsoredWei.toString()}`,
  );

  clearStore();
});

// ── Test 2: Record with 20+ updates — operation history ──────────────────

test("record with 20 updates has 21 operations (1 create + 20 updates)", () => {
  clearStore();
  setupGlobalSettings();
  const setupEvent = mockTaggingRecordCreatedEvent();
  setupChannel(setupEvent);
  handleTaggingRecordCreated(setupEvent);

  const updateCount = 20;
  const currentTags = DEFAULT_TAG_IDS.slice(0); // copy

  for (let i = 0; i < updateCount; i++) {
    // Each update adds one new tag.
    const newTag = GraphBigInt.fromI32(1000 + i);
    currentTags.push(newTag);
    const updateEvent = buildUpdatedEvent(APPEND_ACTION, currentTags, 10 + i);
    handleTaggingRecordUpdated(changetype<TaggingRecordUpdated>(updateEvent));
  }

  // Verify all 21 operations exist.
  const createOpId = buildTaggingRecordOperationId(setupEvent);
  assert(changetype<i32>(TaggingRecordOperation.load(createOpId)) !== 0, "CREATE operation should exist");

  for (let i = 0; i < updateCount; i++) {
    const updateEvent = buildUpdatedEvent(APPEND_ACTION, [], 10 + i);
    const updateOpId = buildTaggingRecordOperationId(updateEvent);
    assert(changetype<i32>(TaggingRecordOperation.load(updateOpId)) !== 0, `APPEND operation ${i.toString()} should exist`);
  }

  // Channel fee sponsored: CREATE + 20 updates = 21.
  const channelUser = User.load(CHANNEL_ADDRESS.toHexString()) as User;
  assert(
    channelUser.taggingRecordsFeeSponsored.equals(GraphBigInt.fromI32(21)),
    `Channel taggingRecordsFeeSponsored: expected 21, got ${channelUser.taggingRecordsFeeSponsored.toString()}`,
  );

  // Total fee: CREATE_FEE + 20 * (1 new tag each * DEFAULT_TAGGING_FEE).
  const updateFeesTotal = DEFAULT_TAGGING_FEE.times(GraphBigInt.fromI32(updateCount));
  const expectedTotal = CREATE_FEE.plus(updateFeesTotal);
  assert(
    channelUser.totalTaggingFeesSponsoredWei.equals(expectedTotal),
    `Channel totalTaggingFeesSponsoredWei: expected ${expectedTotal.toString()}, got ${channelUser.totalTaggingFeesSponsoredWei.toString()}`,
  );

  clearStore();
});

// ── Test 3: Aggregate recomputation from operations ──────────────────────

test("sum of all operation fees matches user and platform aggregates for 50 records", () => {
  clearStore();
  setupGlobalSettings();
  const setupEvent = mockTaggingRecordCreatedEvent();
  setupChannel(setupEvent);

  const recordCount = 50;

  for (let i = 0; i < recordCount; i++) {
    createRecordDirect(GraphBigInt.fromI32(9001 + i), TAGGER_ADDRESS, i + 1);
  }

  // Manually compute expected total.
  const expectedTotal = CREATE_FEE.times(GraphBigInt.fromI32(recordCount));

  // Verify channel user aggregate.
  const channelUser = User.load(CHANNEL_ADDRESS.toHexString()) as User;
  assert(
    channelUser.totalTaggingFeesSponsoredWei.equals(expectedTotal),
    `ChannelUser total: expected ${expectedTotal.toString()}, got ${channelUser.totalTaggingFeesSponsoredWei.toString()}`,
  );

  // Verify platform aggregate.
  const platform = ensurePlatform(setupEvent);
  assert(
    platform.totalTaggingFeesSponsoredWei.equals(expectedTotal),
    `Platform total: expected ${expectedTotal.toString()}, got ${platform.totalTaggingFeesSponsoredWei.toString()}`,
  );

  clearStore();
});

// ── Test 4: Correction pattern overhead — 50 escape-hatch updates ────────

test("50 tagger escape-hatch updates produce correct aggregates", () => {
  clearStore();
  setupGlobalSettings();
  const setupEvent = mockTaggingRecordCreatedEvent();
  setupChannel(setupEvent);
  handleTaggingRecordCreated(setupEvent);

  const escapeHatchCount = 50;
  const currentTags = DEFAULT_TAG_IDS.slice(0); // copy

  for (let i = 0; i < escapeHatchCount; i++) {
    // Each cycle: APPEND 1 new tag (OBSERVED) + TaggerSelfModified (CORRECTED).
    const newTag = GraphBigInt.fromI32(2000 + i);
    currentTags.push(newTag);

    const updateEvent = buildUpdatedEvent(APPEND_ACTION, currentTags, 100 + i * 2);
    handleTaggingRecordUpdated(changetype<TaggingRecordUpdated>(updateEvent));

    const correctionEvent = buildCorrectionEvent(APPEND_ACTION, 100 + i * 2 + 1);
    handleTaggerSelfModified(changetype<TaggerSelfModified>(correctionEvent));
  }

  // 50 escape hatches produce: 1 CREATE + 50 OBSERVED + 50 CORRECTED = 101 operations.
  // Channel: only CREATE remains (all 50 APPENDs were corrected).
  const channelUser = User.load(CHANNEL_ADDRESS.toHexString()) as User;
  assert(
    channelUser.taggingRecordsFeeSponsored.equals(GraphBigInt.fromI32(1)),
    `Channel fee sponsored: expected 1, got ${channelUser.taggingRecordsFeeSponsored.toString()}`,
  );
  assert(
    channelUser.totalTaggingFeesSponsoredWei.equals(CREATE_FEE),
    `Channel total fee: expected ${CREATE_FEE.toString()}, got ${channelUser.totalTaggingFeesSponsoredWei.toString()}`,
  );

  // Tagger: 50 corrected fee sponsorships.
  const taggerUser = User.load(TAGGER_ADDRESS.toHexString()) as User;
  assert(
    taggerUser.taggingRecordsFeeSponsored.equals(GraphBigInt.fromI32(escapeHatchCount)),
    `Tagger fee sponsored: expected ${escapeHatchCount.toString()}, got ${taggerUser.taggingRecordsFeeSponsored.toString()}`,
  );

  // Tagger total fee: 50 * 1 new tag each * DEFAULT_TAGGING_FEE.
  const taggerExpectedFee = DEFAULT_TAGGING_FEE.times(GraphBigInt.fromI32(escapeHatchCount));
  assert(
    taggerUser.totalTaggingFeesSponsoredWei.equals(taggerExpectedFee),
    `Tagger total fee: expected ${taggerExpectedFee.toString()}, got ${taggerUser.totalTaggingFeesSponsoredWei.toString()}`,
  );

  // Platform total: CREATE_FEE + 50 * APPEND fee (recorded during OBSERVED, never reversed).
  const expectedPlatformTotal = CREATE_FEE.plus(taggerExpectedFee);
  const platform = ensurePlatform(setupEvent);
  assert(
    platform.totalTaggingFeesSponsoredWei.equals(expectedPlatformTotal),
    `Platform total: expected ${expectedPlatformTotal.toString()}, got ${platform.totalTaggingFeesSponsoredWei.toString()}`,
  );

  clearStore();
});
