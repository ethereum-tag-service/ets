import { Address, BigInt as GraphBigInt, ethereum } from "@graphprotocol/graph-ts";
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
import { mockETSGetTaggingRecordAttributionMode } from "../shared/contract-mocks";
import {
  APPEND_ACTION,
  CHANNEL_ADDRESS,
  CHANNEL_OWNER_ADDRESS,
  DEFAULT_TAGGING_FEE,
  DEFAULT_TAGGING_RECORD_ID,
  DEFAULT_TAG_IDS,
  ETS_CONTRACT_ADDRESS,
  RELAYER_ADDRESS,
  REMOVE_ACTION,
  TAGGER_ADDRESS,
} from "./fixtures";
import {
  assertUserSponsorFields,
  buildCorrectionEvent,
  buildUpdatedEvent,
  createBaseRecord,
  createRecordDirect,
  mockTaggerSelfModifiedEvent,
  mockTaggingRecordCreatedEvent,
  mockTaggingRecordUpdatedEvent,
  setupChannel,
  setupGlobalSettings,
} from "./helpers";

// ── Shared helpers ──────────────────────────────────────────────────────

const CREATE_FEE = DEFAULT_TAGGING_FEE.times(GraphBigInt.fromI32(DEFAULT_TAG_IDS.length));

// ── Test 1: Full channel-mediated lifecycle ──────────────────────────────

test("full channel-mediated lifecycle: create → append → remove", () => {
  clearStore();
  createBaseRecord();

  // a. CREATE already done. Verify base state.
  const createEvent = mockTaggingRecordCreatedEvent();
  const createOpId = buildTaggingRecordOperationId(createEvent);

  let record = TaggingRecord.load(DEFAULT_TAGGING_RECORD_ID.toString()) as TaggingRecord;
  assert(record.feeSponsorUser == CHANNEL_ADDRESS.toHexString(), "After CREATE: feeSponsorUser should be channel");

  // b. APPEND 2 new tags.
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
  const appendOpId = buildTaggingRecordOperationId(appendEvent);

  record = TaggingRecord.load(DEFAULT_TAGGING_RECORD_ID.toString()) as TaggingRecord;
  assert(
    record.feeSponsorUser == CHANNEL_ADDRESS.toHexString(),
    "After APPEND: feeSponsorUser should still be channel",
  );

  // c. REMOVE all tags.
  const removeEvent = buildUpdatedEvent(REMOVE_ACTION, [], 20);
  handleTaggingRecordUpdated(changetype<TaggingRecordUpdated>(removeEvent));

  const removeOpId = buildTaggingRecordOperationId(removeEvent);

  record = TaggingRecord.load(DEFAULT_TAGGING_RECORD_ID.toString()) as TaggingRecord;
  assert(changetype<i32>(record.feeSponsorUser) === 0, "After REMOVE: feeSponsorUser should be null");

  // d. Verify: all 3 operations exist.
  assert(changetype<i32>(TaggingRecordOperation.load(createOpId)) !== 0, "CREATE operation should exist");
  assert(changetype<i32>(TaggingRecordOperation.load(appendOpId)) !== 0, "APPEND operation should exist");
  assert(changetype<i32>(TaggingRecordOperation.load(removeOpId)) !== 0, "REMOVE operation should exist");

  // e. Verify aggregates consistency.
  // Channel: 2 fee sponsorships (CREATE + APPEND; REMOVE has zero fee).
  assertUserSponsorFields(
    CHANNEL_ADDRESS.toHexString(),
    true,
    GraphBigInt.fromI32(0),
    GraphBigInt.fromI32(0),
    GraphBigInt.fromI32(2),
    CREATE_FEE.plus(appendFee),
  );

  // Gas sponsor: 3 gas sponsorships (CREATE + APPEND + REMOVE).
  assertUserSponsorFields(
    CHANNEL_OWNER_ADDRESS.toHexString(),
    true,
    GraphBigInt.fromI32(0),
    GraphBigInt.fromI32(3),
    GraphBigInt.fromI32(0),
    GraphBigInt.fromI32(0),
  );

  clearStore();
});

// ── Test 2: Full tagger escape-hatch lifecycle ───────────────────────────

test("tagger escape hatch: channel update + correction + REMOVE no-op", () => {
  clearStore();
  createBaseRecord();

  // a. Channel APPEND 1 new tag.
  const appendTags: GraphBigInt[] = [
    GraphBigInt.fromI32(101),
    GraphBigInt.fromI32(205),
    GraphBigInt.fromI32(309),
    GraphBigInt.fromI32(412),
  ];
  const updateEvent = buildUpdatedEvent(APPEND_ACTION, appendTags, 10);
  handleTaggingRecordUpdated(changetype<TaggingRecordUpdated>(updateEvent));

  const appendFee = DEFAULT_TAGGING_FEE.times(GraphBigInt.fromI32(1));

  // b. TaggerSelfModified fires — correction.
  const correctionEvent = buildCorrectionEvent(APPEND_ACTION, 11);
  handleTaggerSelfModified(changetype<TaggerSelfModified>(correctionEvent));

  const observedOpId = buildTaggingRecordOperationId(updateEvent);
  const correctedOpId = buildTaggingRecordOperationId(correctionEvent);

  // Both operations should exist.
  assert(changetype<i32>(TaggingRecordOperation.load(observedOpId)) !== 0, "OBSERVED APPEND should exist");
  assert(changetype<i32>(TaggingRecordOperation.load(correctedOpId)) !== 0, "CORRECTED APPEND should exist");

  // c. Tagger REMOVE via escape hatch.
  const removeEvent = buildUpdatedEvent(REMOVE_ACTION, [], 20);
  handleTaggingRecordUpdated(changetype<TaggingRecordUpdated>(removeEvent));

  // TaggerSelfModified for REMOVE — should be a no-op.
  const removeCorrectionEvent = buildCorrectionEvent(REMOVE_ACTION, 21);
  handleTaggerSelfModified(changetype<TaggerSelfModified>(removeCorrectionEvent));

  const removeCorrectedOpId = buildTaggingRecordOperationId(removeCorrectionEvent);
  assert(changetype<i32>(TaggingRecordOperation.load(removeCorrectedOpId)) === 0, "REMOVE correction should not create an operation");

  // d. Aggregates: channel has only CREATE sponsorship. Tagger has APPEND correction.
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
    GraphBigInt.fromI32(1), // Corrected APPEND
    appendFee,
  );

  clearStore();
});

// ── Test 3: Mixed flow — channel then tagger on same record ─────────────

test("mixed flow: channel creates, channel appends, tagger escape-hatch appends", () => {
  clearStore();
  createBaseRecord();

  // Step 1: Channel APPEND 1 new tag.
  const channelAppendTags: GraphBigInt[] = [
    GraphBigInt.fromI32(101),
    GraphBigInt.fromI32(205),
    GraphBigInt.fromI32(309),
    GraphBigInt.fromI32(412),
  ];
  const channelAppendEvent = buildUpdatedEvent(APPEND_ACTION, channelAppendTags, 10);
  handleTaggingRecordUpdated(changetype<TaggingRecordUpdated>(channelAppendEvent));

  const channelAppendFee = DEFAULT_TAGGING_FEE.times(GraphBigInt.fromI32(1));

  // Step 2: Tagger escape hatch APPEND 2 new tags.
  const taggerAppendTags: GraphBigInt[] = [
    GraphBigInt.fromI32(101),
    GraphBigInt.fromI32(205),
    GraphBigInt.fromI32(309),
    GraphBigInt.fromI32(412),
    GraphBigInt.fromI32(513),
    GraphBigInt.fromI32(614),
  ];
  const taggerAppendEvent = buildUpdatedEvent(APPEND_ACTION, taggerAppendTags, 20);
  handleTaggingRecordUpdated(changetype<TaggingRecordUpdated>(taggerAppendEvent));

  const taggerAppendFee = DEFAULT_TAGGING_FEE.times(GraphBigInt.fromI32(2));

  // TaggerSelfModified correction.
  const correctionEvent = buildCorrectionEvent(APPEND_ACTION, 21);
  handleTaggerSelfModified(changetype<TaggerSelfModified>(correctionEvent));

  // Verify: 4 operations total (CREATE + channel APPEND + tagger APPEND observed + tagger APPEND corrected).
  const createOpId = buildTaggingRecordOperationId(mockTaggingRecordCreatedEvent());
  const channelAppendOpId = buildTaggingRecordOperationId(channelAppendEvent);
  const taggerAppendObservedOpId = buildTaggingRecordOperationId(taggerAppendEvent);
  const taggerAppendCorrectedOpId = buildTaggingRecordOperationId(correctionEvent);

  assert(changetype<i32>(TaggingRecordOperation.load(createOpId)) !== 0, "CREATE op should exist");
  assert(changetype<i32>(TaggingRecordOperation.load(channelAppendOpId)) !== 0, "Channel APPEND op should exist");
  assert(changetype<i32>(TaggingRecordOperation.load(taggerAppendObservedOpId)) !== 0, "Tagger APPEND OBSERVED op should exist");
  assert(changetype<i32>(TaggingRecordOperation.load(taggerAppendCorrectedOpId)) !== 0, "Tagger APPEND CORRECTED op should exist");

  // Aggregates: channel has 2 channel-sponsored ops (CREATE + channel APPEND).
  // Tagger has 1 correction-sponsored op.
  assertUserSponsorFields(
    CHANNEL_ADDRESS.toHexString(),
    true,
    GraphBigInt.fromI32(0),
    GraphBigInt.fromI32(0),
    GraphBigInt.fromI32(2), // CREATE + channel APPEND
    CREATE_FEE.plus(channelAppendFee),
  );
  assertUserSponsorFields(
    TAGGER_ADDRESS.toHexString(),
    true,
    GraphBigInt.fromI32(0),
    GraphBigInt.fromI32(0),
    GraphBigInt.fromI32(1), // Corrected tagger APPEND
    taggerAppendFee,
  );

  // Platform total reflects all fees (CREATE + channel APPEND + tagger APPEND).
  const expectedPlatformTotal = CREATE_FEE.plus(channelAppendFee).plus(taggerAppendFee);
  const platform = ensurePlatform(correctionEvent);
  assert(
    platform.totalTaggingFeesSponsoredWei.equals(expectedPlatformTotal),
    `Platform total: expected ${expectedPlatformTotal.toString()}, got ${platform.totalTaggingFeesSponsoredWei.toString()}`,
  );

  clearStore();
});

// ── Test 4: Batch create simulation — multiple records, same channel ─────

test("batch: multiple records via same channel preserve sponsor aggregates", () => {
  clearStore();
  setupGlobalSettings();

  const event = mockTaggingRecordCreatedEvent();
  setupChannel(event);

  // Create first record via handler.
  handleTaggingRecordCreated(event);

  // Create second and third records via simulation (different record IDs + taggers).
  const tagger2 = Address.fromString("0x7000000000000000000000000000000000000007");
  const tagger3 = Address.fromString("0x8000000000000000000000000000000000000008");

  createRecordDirect(GraphBigInt.fromI32(9002), tagger2, 2);
  createRecordDirect(GraphBigInt.fromI32(9003), tagger3, 3);

  // Verify: channel has 3 fee sponsorships (one per record creation).
  assertUserSponsorFields(
    CHANNEL_ADDRESS.toHexString(),
    true,
    GraphBigInt.fromI32(0),
    GraphBigInt.fromI32(0),
    GraphBigInt.fromI32(3),
    CREATE_FEE.times(GraphBigInt.fromI32(3)),
  );

  // Verify: gas sponsor has 3 gas sponsorships.
  assertUserSponsorFields(
    CHANNEL_OWNER_ADDRESS.toHexString(),
    true,
    GraphBigInt.fromI32(0),
    GraphBigInt.fromI32(3),
    GraphBigInt.fromI32(0),
    GraphBigInt.fromI32(0),
  );

  // Verify: all tagger users exist.
  assert(changetype<i32>(User.load(TAGGER_ADDRESS.toHexString())) !== 0, "Tagger 1 should exist");
  assert(changetype<i32>(User.load(tagger2.toHexString())) !== 0, "Tagger 2 should exist");
  assert(changetype<i32>(User.load(tagger3.toHexString())) !== 0, "Tagger 3 should exist");

  // Verify: channel entity accumulates correctly.
  const channel = Channel.load(CHANNEL_ADDRESS.toHexString()) as Channel;
  assert(
    channel.taggingRecordsFeeSponsored.equals(GraphBigInt.fromI32(3)),
    `Channel.taggingRecordsFeeSponsored: expected 3, got ${channel.taggingRecordsFeeSponsored.toString()}`,
  );
  assert(
    channel.totalTaggingFeesSponsoredWei.equals(CREATE_FEE.times(GraphBigInt.fromI32(3))),
    "Channel.totalTaggingFeesSponsoredWei should be 3x CREATE_FEE",
  );

  // Verify: platform total matches.
  const platform = ensurePlatform(event);
  assert(
    platform.totalTaggingFeesSponsoredWei.equals(CREATE_FEE.times(GraphBigInt.fromI32(3))),
    "Platform total should be 3x CREATE_FEE",
  );

  clearStore();
});

// ── Test 5: Replay idempotency ───────────────────────────────────────────

test("replay: processing same events twice produces no double-counting", () => {
  clearStore();
  createBaseRecord();

  // Fire APPEND.
  const appendTags: GraphBigInt[] = [
    GraphBigInt.fromI32(101),
    GraphBigInt.fromI32(205),
    GraphBigInt.fromI32(309),
    GraphBigInt.fromI32(412),
  ];
  const appendEvent = buildUpdatedEvent(APPEND_ACTION, appendTags, 10);
  handleTaggingRecordUpdated(changetype<TaggingRecordUpdated>(appendEvent));

  // Snapshot aggregates after first processing.
  const channelAfterFirst = User.load(CHANNEL_ADDRESS.toHexString()) as User;
  const firstFeeSponsored = channelAfterFirst.taggingRecordsFeeSponsored;
  const firstTotalFee = channelAfterFirst.totalTaggingFeesSponsoredWei;

  // Replay: fire CREATE event again (should be skipped by idempotency guard).
  const replayCreateEvent = mockTaggingRecordCreatedEvent();
  handleTaggingRecordCreated(replayCreateEvent);

  // Replay: fire APPEND event again (should be skipped by operation ID check).
  handleTaggingRecordUpdated(changetype<TaggingRecordUpdated>(appendEvent));

  // Aggregates should not have changed.
  const channelAfterReplay = User.load(CHANNEL_ADDRESS.toHexString()) as User;
  assert(
    channelAfterReplay.taggingRecordsFeeSponsored.equals(firstFeeSponsored),
    `Replay should not change taggingRecordsFeeSponsored: expected ${firstFeeSponsored.toString()}, got ${channelAfterReplay.taggingRecordsFeeSponsored.toString()}`,
  );
  assert(
    channelAfterReplay.totalTaggingFeesSponsoredWei.equals(firstTotalFee),
    `Replay should not change totalTaggingFeesSponsoredWei: expected ${firstTotalFee.toString()}, got ${channelAfterReplay.totalTaggingFeesSponsoredWei.toString()}`,
  );

  // Immutable operations not duplicated.
  const createOpId = buildTaggingRecordOperationId(mockTaggingRecordCreatedEvent());
  const appendOpId = buildTaggingRecordOperationId(appendEvent);
  assert(changetype<i32>(TaggingRecordOperation.load(createOpId)) !== 0, "CREATE op should still exist");
  assert(changetype<i32>(TaggingRecordOperation.load(appendOpId)) !== 0, "APPEND op should still exist");

  clearStore();
});

// ── Fee payer resolution: self-funded vs channel balance ─────────────────

/** Sets the transaction-level fields resolveTaggingFeePayer reads. */
function setTransactionFunding(event: ethereum.Event, from: Address, to: Address, value: GraphBigInt): void {
  event.transaction.from = from;
  event.transaction.to = to;
  event.transaction.value = value;
}

function assertNoFeeSponsorship(userId: string): void {
  const user = User.load(userId);
  if (user === null) {
    return;
  }
  assert(
    user.taggingRecordsFeeSponsored.equals(GraphBigInt.zero()),
    `${userId} taggingRecordsFeeSponsored: expected 0, got ${user.taggingRecordsFeeSponsored.toString()}`,
  );
  assert(
    user.totalTaggingFeesSponsoredWei.equals(GraphBigInt.zero()),
    `${userId} totalTaggingFeesSponsoredWei: expected 0, got ${user.totalTaggingFeesSponsoredWei.toString()}`,
  );
}

function assertChannelFeeSponsorship(expectedCount: i32, expectedTotal: GraphBigInt): void {
  const channel = Channel.load(CHANNEL_ADDRESS.toHexString()) as Channel;
  assert(
    channel.taggingRecordsFeeSponsored.equals(GraphBigInt.fromI32(expectedCount)),
    `Channel.taggingRecordsFeeSponsored: expected ${expectedCount}, got ${channel.taggingRecordsFeeSponsored.toString()}`,
  );
  assert(
    channel.totalTaggingFeesSponsoredWei.equals(expectedTotal),
    `Channel.totalTaggingFeesSponsoredWei: expected ${expectedTotal.toString()}, got ${channel.totalTaggingFeesSponsoredWei.toString()}`,
  );
}

test("self-funded create: tagger sends the fee to the channel and is the fee payer", () => {
  clearStore();
  setupGlobalSettings();

  const event = mockTaggingRecordCreatedEvent();
  setTransactionFunding(event, TAGGER_ADDRESS, CHANNEL_ADDRESS, CREATE_FEE);
  setupChannel(event);
  handleTaggingRecordCreated(event);

  const record = TaggingRecord.load(DEFAULT_TAGGING_RECORD_ID.toString()) as TaggingRecord;
  assert(record.feeSponsorUser == TAGGER_ADDRESS.toHexString(), "Self-funded CREATE: feeSponsorUser should be tagger");

  const operation = TaggingRecordOperation.load(buildTaggingRecordOperationId(event)) as TaggingRecordOperation;
  assert(operation.feeSponsorUser == TAGGER_ADDRESS.toHexString(), "Self-funded CREATE op: feeSponsorUser should be tagger");
  assert(operation.taggingFeeWei.equals(CREATE_FEE), "Self-funded CREATE op: taggingFeeWei unchanged");

  // Tagger paid both gas and fee.
  assertUserSponsorFields(
    TAGGER_ADDRESS.toHexString(),
    true,
    GraphBigInt.fromI32(0),
    GraphBigInt.fromI32(1),
    GraphBigInt.fromI32(1),
    CREATE_FEE,
  );
  assertNoFeeSponsorship(CHANNEL_ADDRESS.toHexString());
  assertChannelFeeSponsorship(0, GraphBigInt.zero());

  // Platform total counts every tagging fee, including self-funded ones.
  const platform = ensurePlatform(event);
  assert(
    platform.totalTaggingFeesSponsoredWei.equals(CREATE_FEE),
    `Platform total: expected ${CREATE_FEE.toString()}, got ${platform.totalTaggingFeesSponsoredWei.toString()}`,
  );

  clearStore();
});

test("self-funded update: caller pays the append fee; earlier channel-paid create is untouched", () => {
  clearStore();
  createBaseRecord();

  const appendTags: GraphBigInt[] = [
    GraphBigInt.fromI32(101),
    GraphBigInt.fromI32(205),
    GraphBigInt.fromI32(309),
    GraphBigInt.fromI32(412),
    GraphBigInt.fromI32(513),
  ];
  const appendFee = DEFAULT_TAGGING_FEE.times(GraphBigInt.fromI32(2));
  const appendEvent = buildUpdatedEvent(APPEND_ACTION, appendTags, 10);
  setTransactionFunding(appendEvent, TAGGER_ADDRESS, CHANNEL_ADDRESS, appendFee);
  handleTaggingRecordUpdated(changetype<TaggingRecordUpdated>(appendEvent));

  const record = TaggingRecord.load(DEFAULT_TAGGING_RECORD_ID.toString()) as TaggingRecord;
  assert(record.feeSponsorUser == TAGGER_ADDRESS.toHexString(), "Self-funded APPEND: feeSponsorUser should be tagger");
  assert((record.taggingFeeWei as GraphBigInt).equals(appendFee), "Self-funded APPEND: taggingFeeWei should be the append fee");

  const operation = TaggingRecordOperation.load(buildTaggingRecordOperationId(appendEvent)) as TaggingRecordOperation;
  assert(operation.feeSponsorUser == TAGGER_ADDRESS.toHexString(), "Self-funded APPEND op: feeSponsorUser should be tagger");

  assertUserSponsorFields(
    TAGGER_ADDRESS.toHexString(),
    true,
    GraphBigInt.fromI32(0),
    GraphBigInt.fromI32(1),
    GraphBigInt.fromI32(1),
    appendFee,
  );
  // Channel keeps only the CREATE it paid from its balance.
  assertUserSponsorFields(
    CHANNEL_ADDRESS.toHexString(),
    true,
    GraphBigInt.fromI32(0),
    GraphBigInt.fromI32(0),
    GraphBigInt.fromI32(1),
    CREATE_FEE,
  );
  assertChannelFeeSponsorship(1, CREATE_FEE);

  const platform = ensurePlatform(appendEvent);
  assert(
    platform.totalTaggingFeesSponsoredWei.equals(CREATE_FEE.plus(appendFee)),
    "Platform total should include the channel-paid CREATE and the self-funded APPEND",
  );

  clearStore();
});

test("self-funded zero-fee update keeps a null fee sponsor", () => {
  clearStore();
  createBaseRecord();

  // Same tag set: no genuinely new tags, so no fee even though value was attached.
  const appendEvent = buildUpdatedEvent(APPEND_ACTION, DEFAULT_TAG_IDS, 10);
  setTransactionFunding(appendEvent, TAGGER_ADDRESS, CHANNEL_ADDRESS, DEFAULT_TAGGING_FEE);
  handleTaggingRecordUpdated(changetype<TaggingRecordUpdated>(appendEvent));

  const record = TaggingRecord.load(DEFAULT_TAGGING_RECORD_ID.toString()) as TaggingRecord;
  assert(changetype<i32>(record.feeSponsorUser) === 0, "Zero-fee APPEND: feeSponsorUser should be null");
  const operation = TaggingRecordOperation.load(buildTaggingRecordOperationId(appendEvent)) as TaggingRecordOperation;
  assert(changetype<i32>(operation.feeSponsorUser) === 0, "Zero-fee APPEND op: feeSponsorUser should be null");
  assertNoFeeSponsorship(TAGGER_ADDRESS.toHexString());
  assertChannelFeeSponsorship(1, CREATE_FEE);

  clearStore();
});

test("channel-balance create: no value sent to the channel credits the channel", () => {
  clearStore();
  setupGlobalSettings();

  // Tagger submits directly to the channel without attaching ETH: the channel balance pays.
  const event = mockTaggingRecordCreatedEvent();
  setTransactionFunding(event, TAGGER_ADDRESS, CHANNEL_ADDRESS, GraphBigInt.zero());
  setupChannel(event);
  handleTaggingRecordCreated(event);

  const record = TaggingRecord.load(DEFAULT_TAGGING_RECORD_ID.toString()) as TaggingRecord;
  assert(record.feeSponsorUser == CHANNEL_ADDRESS.toHexString(), "Channel-balance CREATE: feeSponsorUser should be channel");
  const operation = TaggingRecordOperation.load(buildTaggingRecordOperationId(event)) as TaggingRecordOperation;
  assert(operation.feeSponsorUser == CHANNEL_ADDRESS.toHexString(), "Channel-balance CREATE op: feeSponsorUser should be channel");

  assertUserSponsorFields(
    CHANNEL_ADDRESS.toHexString(),
    true,
    GraphBigInt.fromI32(0),
    GraphBigInt.fromI32(0),
    GraphBigInt.fromI32(1),
    CREATE_FEE,
  );
  // Tagger paid gas only.
  assertUserSponsorFields(
    TAGGER_ADDRESS.toHexString(),
    true,
    GraphBigInt.fromI32(0),
    GraphBigInt.fromI32(1),
    GraphBigInt.fromI32(0),
    GraphBigInt.zero(),
  );
  assertChannelFeeSponsorship(1, CREATE_FEE);

  clearStore();
});

test("value sent to a contract other than the channel still credits the channel", () => {
  clearStore();
  setupGlobalSettings();

  // e.g. a smart wallet, ERC-4337 EntryPoint or multicall wrapper: transaction.to is
  // that contract, not the channel, so the transaction-level rule credits the channel.
  const event = mockTaggingRecordCreatedEvent();
  setTransactionFunding(event, RELAYER_ADDRESS, ETS_CONTRACT_ADDRESS, CREATE_FEE);
  setupChannel(event);
  handleTaggingRecordCreated(event);

  const record = TaggingRecord.load(DEFAULT_TAGGING_RECORD_ID.toString()) as TaggingRecord;
  assert(record.feeSponsorUser == CHANNEL_ADDRESS.toHexString(), "feeSponsorUser should be channel");
  assertNoFeeSponsorship(RELAYER_ADDRESS.toHexString());
  assertChannelFeeSponsorship(1, CREATE_FEE);

  clearStore();
});

test("sponsored create: relayer submits a signed request to the channel without value, channel pays", () => {
  clearStore();
  setupGlobalSettings();

  // Sponsored mode: a third-party relayer (not the tagger) calls the channel directly
  // and the fee comes from the channel balance.
  const event = mockTaggingRecordCreatedEvent();
  setTransactionFunding(event, RELAYER_ADDRESS, CHANNEL_ADDRESS, GraphBigInt.zero());
  setupChannel(event);
  handleTaggingRecordCreated(event);

  const record = TaggingRecord.load(DEFAULT_TAGGING_RECORD_ID.toString()) as TaggingRecord;
  assert(record.feeSponsorUser == CHANNEL_ADDRESS.toHexString(), "Sponsored CREATE: feeSponsorUser should be channel");
  assert(record.gasPaidBy == RELAYER_ADDRESS.toHexString(), "Sponsored CREATE: gas paid by relayer");
  const operation = TaggingRecordOperation.load(buildTaggingRecordOperationId(event)) as TaggingRecordOperation;
  assert(operation.feeSponsorUser == CHANNEL_ADDRESS.toHexString(), "Sponsored CREATE op: feeSponsorUser should be channel");

  assertUserSponsorFields(
    CHANNEL_ADDRESS.toHexString(),
    true,
    GraphBigInt.fromI32(0),
    GraphBigInt.fromI32(0),
    GraphBigInt.fromI32(1),
    CREATE_FEE,
  );
  assertNoFeeSponsorship(RELAYER_ADDRESS.toHexString());
  assertNoFeeSponsorship(TAGGER_ADDRESS.toHexString());
  assertChannelFeeSponsorship(1, CREATE_FEE);

  clearStore();
});

test("batch self-funded tx: two records created in one transaction both credit the caller", () => {
  clearStore();
  setupGlobalSettings();

  const secondRecordId = GraphBigInt.fromI32(9002);
  mockETSGetTaggingRecordAttributionMode(secondRecordId, 0);

  // One transaction to the channel carrying both records' fees.
  const firstEvent = mockTaggingRecordCreatedEvent(1);
  setTransactionFunding(firstEvent, TAGGER_ADDRESS, CHANNEL_ADDRESS, CREATE_FEE.times(GraphBigInt.fromI32(2)));
  setupChannel(firstEvent);
  handleTaggingRecordCreated(firstEvent);

  const secondEvent = mockTaggingRecordCreatedEvent(2);
  secondEvent.parameters[0] = new ethereum.EventParam(
    "taggingRecordId",
    ethereum.Value.fromUnsignedBigInt(secondRecordId),
  );
  setTransactionFunding(secondEvent, TAGGER_ADDRESS, CHANNEL_ADDRESS, CREATE_FEE.times(GraphBigInt.fromI32(2)));
  handleTaggingRecordCreated(secondEvent);

  const firstRecord = TaggingRecord.load(DEFAULT_TAGGING_RECORD_ID.toString()) as TaggingRecord;
  const secondRecord = TaggingRecord.load(secondRecordId.toString()) as TaggingRecord;
  assert(firstRecord.feeSponsorUser == TAGGER_ADDRESS.toHexString(), "Batch record 1: feeSponsorUser should be caller");
  assert(secondRecord.feeSponsorUser == TAGGER_ADDRESS.toHexString(), "Batch record 2: feeSponsorUser should be caller");

  const firstOp = TaggingRecordOperation.load(buildTaggingRecordOperationId(firstEvent)) as TaggingRecordOperation;
  const secondOp = TaggingRecordOperation.load(buildTaggingRecordOperationId(secondEvent)) as TaggingRecordOperation;
  assert(firstOp.feeSponsorUser == TAGGER_ADDRESS.toHexString(), "Batch op 1: feeSponsorUser should be caller");
  assert(secondOp.feeSponsorUser == TAGGER_ADDRESS.toHexString(), "Batch op 2: feeSponsorUser should be caller");

  assertUserSponsorFields(
    TAGGER_ADDRESS.toHexString(),
    true,
    GraphBigInt.fromI32(0),
    GraphBigInt.fromI32(2),
    GraphBigInt.fromI32(2),
    CREATE_FEE.times(GraphBigInt.fromI32(2)),
  );
  assertNoFeeSponsorship(CHANNEL_ADDRESS.toHexString());
  assertChannelFeeSponsorship(0, GraphBigInt.zero());

  const platform = ensurePlatform(secondEvent);
  assert(
    platform.totalTaggingFeesSponsoredWei.equals(CREATE_FEE.times(GraphBigInt.fromI32(2))),
    "Platform total should include both self-funded records",
  );

  clearStore();
});
