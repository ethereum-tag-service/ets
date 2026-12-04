import { BigInt as GraphBigInt, ethereum } from "@graphprotocol/graph-ts";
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
  REMOVE_ACTION,
  TAGGER_ADDRESS,
} from "./fixtures";
import {
  assertUserSponsorFields,
  buildCorrectionEvent,
  buildUpdatedEvent,
  mockTaggerSelfModifiedEvent,
  mockTaggingRecordCreatedEvent,
  mockTaggingRecordUpdatedEvent,
  setupChannel,
  setupGlobalSettings,
} from "./helpers";

// ── Shared helpers ──────────────────────────────────────────────────────

const CREATE_FEE = DEFAULT_TAGGING_FEE.times(GraphBigInt.fromI32(DEFAULT_TAG_IDS.length));

/** Aggregate snapshot for comparison. */
class AggregateSnapshot {
  channelFeeSponsored: GraphBigInt;
  channelTotalFee: GraphBigInt;
  channelUserFeeSponsored: GraphBigInt;
  channelUserTotalFee: GraphBigInt;
  gasUserGasSponsored: GraphBigInt;
  taggerFeeSponsored: GraphBigInt;
  taggerTotalFee: GraphBigInt;
  platformTotalFee: GraphBigInt;
  platformSponsorCount: GraphBigInt;

  constructor() {
    this.channelFeeSponsored = GraphBigInt.fromI32(0);
    this.channelTotalFee = GraphBigInt.fromI32(0);
    this.channelUserFeeSponsored = GraphBigInt.fromI32(0);
    this.channelUserTotalFee = GraphBigInt.fromI32(0);
    this.gasUserGasSponsored = GraphBigInt.fromI32(0);
    this.taggerFeeSponsored = GraphBigInt.fromI32(0);
    this.taggerTotalFee = GraphBigInt.fromI32(0);
    this.platformTotalFee = GraphBigInt.fromI32(0);
    this.platformSponsorCount = GraphBigInt.fromI32(0);
  }
}

function captureSnapshot(event: ethereum.Event): AggregateSnapshot {
  const snapshot = new AggregateSnapshot();

  const channel = Channel.load(CHANNEL_ADDRESS.toHexString());
  if (channel) {
    snapshot.channelFeeSponsored = channel.taggingRecordsFeeSponsored;
    snapshot.channelTotalFee = channel.totalTaggingFeesSponsoredWei;
  }

  const channelUser = User.load(CHANNEL_ADDRESS.toHexString());
  if (channelUser) {
    snapshot.channelUserFeeSponsored = channelUser.taggingRecordsFeeSponsored;
    snapshot.channelUserTotalFee = channelUser.totalTaggingFeesSponsoredWei;
  }

  const gasUser = User.load(CHANNEL_OWNER_ADDRESS.toHexString());
  if (gasUser) {
    snapshot.gasUserGasSponsored = gasUser.taggingRecordsGasSponsored;
  }

  const taggerUser = User.load(TAGGER_ADDRESS.toHexString());
  if (taggerUser) {
    snapshot.taggerFeeSponsored = taggerUser.taggingRecordsFeeSponsored;
    snapshot.taggerTotalFee = taggerUser.totalTaggingFeesSponsoredWei;
  }

  const platform = ensurePlatform(event);
  snapshot.platformTotalFee = platform.totalTaggingFeesSponsoredWei;
  snapshot.platformSponsorCount = platform.sponsorCount;

  return snapshot;
}

function assertSnapshotsEqual(a: AggregateSnapshot, b: AggregateSnapshot, label: string): void {
  assert(
    a.channelFeeSponsored.equals(b.channelFeeSponsored),
    `${label}: Channel.taggingRecordsFeeSponsored mismatch: ${a.channelFeeSponsored.toString()} vs ${b.channelFeeSponsored.toString()}`,
  );
  assert(
    a.channelTotalFee.equals(b.channelTotalFee),
    `${label}: Channel.totalTaggingFeesSponsoredWei mismatch: ${a.channelTotalFee.toString()} vs ${b.channelTotalFee.toString()}`,
  );
  assert(
    a.channelUserFeeSponsored.equals(b.channelUserFeeSponsored),
    `${label}: ChannelUser.taggingRecordsFeeSponsored mismatch: ${a.channelUserFeeSponsored.toString()} vs ${b.channelUserFeeSponsored.toString()}`,
  );
  assert(
    a.channelUserTotalFee.equals(b.channelUserTotalFee),
    `${label}: ChannelUser.totalTaggingFeesSponsoredWei mismatch: ${a.channelUserTotalFee.toString()} vs ${b.channelUserTotalFee.toString()}`,
  );
  assert(
    a.gasUserGasSponsored.equals(b.gasUserGasSponsored),
    `${label}: GasUser.taggingRecordsGasSponsored mismatch: ${a.gasUserGasSponsored.toString()} vs ${b.gasUserGasSponsored.toString()}`,
  );
  assert(
    a.taggerFeeSponsored.equals(b.taggerFeeSponsored),
    `${label}: Tagger.taggingRecordsFeeSponsored mismatch: ${a.taggerFeeSponsored.toString()} vs ${b.taggerFeeSponsored.toString()}`,
  );
  assert(
    a.taggerTotalFee.equals(b.taggerTotalFee),
    `${label}: Tagger.totalTaggingFeesSponsoredWei mismatch: ${a.taggerTotalFee.toString()} vs ${b.taggerTotalFee.toString()}`,
  );
  assert(
    a.platformTotalFee.equals(b.platformTotalFee),
    `${label}: Platform.totalTaggingFeesSponsoredWei mismatch: ${a.platformTotalFee.toString()} vs ${b.platformTotalFee.toString()}`,
  );
  assert(
    a.platformSponsorCount.equals(b.platformSponsorCount),
    `${label}: Platform.sponsorCount mismatch: ${a.platformSponsorCount.toString()} vs ${b.platformSponsorCount.toString()}`,
  );
}

/**
 * Runs the standard multi-step event sequence:
 * CREATE → APPEND(1 new tag) → TaggerSelfModified correction → REMOVE
 */
function runEventSequence(): ethereum.Event {
  setupGlobalSettings();
  const createdEvent = mockTaggingRecordCreatedEvent();
  setupChannel(createdEvent);
  handleTaggingRecordCreated(createdEvent);

  // APPEND with 1 genuinely new tag.
  const appendTags: GraphBigInt[] = [
    GraphBigInt.fromI32(101),
    GraphBigInt.fromI32(205),
    GraphBigInt.fromI32(309),
    GraphBigInt.fromI32(412),
  ];
  const appendEvent = buildUpdatedEvent(APPEND_ACTION, appendTags, 10);
  handleTaggingRecordUpdated(changetype<TaggingRecordUpdated>(appendEvent));

  // TaggerSelfModified correction for the APPEND.
  const correctionEvent = buildCorrectionEvent(APPEND_ACTION, 11);
  handleTaggerSelfModified(changetype<TaggerSelfModified>(correctionEvent));

  // REMOVE all tags.
  const removeEvent = buildUpdatedEvent(REMOVE_ACTION, [], 20);
  handleTaggingRecordUpdated(changetype<TaggingRecordUpdated>(removeEvent));

  return createdEvent;
}

// ── Test 1-3: Replay produces identical state ────────────────────────────

test("backfill replay produces identical aggregates (zero drift)", () => {
  clearStore();

  // First pass: process events and capture snapshot.
  const firstPassEvent = runEventSequence();
  const firstSnapshot = captureSnapshot(firstPassEvent);

  // Clear all entities.
  clearStore();

  // Second pass: replay same events.
  const secondPassEvent = runEventSequence();
  const secondSnapshot = captureSnapshot(secondPassEvent);

  // Assert: snapshots match exactly.
  assertSnapshotsEqual(firstSnapshot, secondSnapshot, "Replay vs original");

  clearStore();
});

// ── Test 4: Correction pattern resilient to processing boundaries ────────

test("correction pattern is resilient to simulated indexer restart", () => {
  clearStore();

  // Phase 1: CREATE + APPEND (but NOT the TaggerSelfModified).
  setupGlobalSettings();
  const createdEvent = mockTaggingRecordCreatedEvent();
  setupChannel(createdEvent);
  handleTaggingRecordCreated(createdEvent);

  const appendTags: GraphBigInt[] = [
    GraphBigInt.fromI32(101),
    GraphBigInt.fromI32(205),
    GraphBigInt.fromI32(309),
    GraphBigInt.fromI32(412),
  ];
  const appendEvent = buildUpdatedEvent(APPEND_ACTION, appendTags, 10);
  handleTaggingRecordUpdated(changetype<TaggingRecordUpdated>(appendEvent));

  const appendFee = DEFAULT_TAGGING_FEE.times(GraphBigInt.fromI32(1));

  // At this point, channel has CREATE + APPEND fee sponsorship (not yet corrected).
  assertUserSponsorFields(
    CHANNEL_ADDRESS.toHexString(),
    true,
    GraphBigInt.fromI32(0),
    GraphBigInt.fromI32(0),
    GraphBigInt.fromI32(2), // CREATE + APPEND
    CREATE_FEE.plus(appendFee),
  );

  // Phase 2: "Restart" — process TaggerSelfModified correction.
  // In practice graph-node processes per-block atomically, but verify resilience.
  const correctionEvent = buildCorrectionEvent(APPEND_ACTION, 11);
  handleTaggerSelfModified(changetype<TaggerSelfModified>(correctionEvent));

  // After correction: channel loses APPEND sponsorship, tagger gains it.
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

// ── Test 5: Sum of operation fees == Platform total ───────────────────────

test("sum of authoritative operation fees equals Platform.totalTaggingFeesSponsoredWei", () => {
  clearStore();

  const lastEvent = runEventSequence();

  const appendFee = DEFAULT_TAGGING_FEE.times(GraphBigInt.fromI32(1));

  // Enumerate all operations and sum their fees.
  // Operations created: CREATE (logIndex 1), APPEND observed (logIndex 10),
  // APPEND corrected (logIndex 11), REMOVE (logIndex 20).
  const createOpId = buildTaggingRecordOperationId(mockTaggingRecordCreatedEvent());
  const appendObservedOpId = buildTaggingRecordOperationId(buildUpdatedEvent(APPEND_ACTION, [], 10));
  const appendCorrectedOpId = buildTaggingRecordOperationId(buildCorrectionEvent(APPEND_ACTION, 11));
  const removeOpId = buildTaggingRecordOperationId(buildUpdatedEvent(REMOVE_ACTION, [], 20));

  const createOp = TaggingRecordOperation.load(createOpId) as TaggingRecordOperation;
  const appendObservedOp = TaggingRecordOperation.load(appendObservedOpId) as TaggingRecordOperation;
  const appendCorrectedOp = TaggingRecordOperation.load(appendCorrectedOpId) as TaggingRecordOperation;
  const removeOp = TaggingRecordOperation.load(removeOpId) as TaggingRecordOperation;

  // For platform total, we only count OBSERVED operations' fees (corrections don't add to platform).
  // Platform recorded: CREATE_FEE (from CREATE) + appendFee (from APPEND OBSERVED).
  // REMOVE has zero fee. CORRECTED doesn't call recordPlatformTaggingFeeSponsorship.
  const expectedPlatformTotal = CREATE_FEE.plus(appendFee);

  // Verify each operation fee.
  assert(
    createOp.taggingFeeWei.equals(CREATE_FEE),
    `CREATE op fee: expected ${CREATE_FEE.toString()}, got ${createOp.taggingFeeWei.toString()}`,
  );
  assert(
    appendObservedOp.taggingFeeWei.equals(appendFee),
    `APPEND OBSERVED op fee: expected ${appendFee.toString()}, got ${appendObservedOp.taggingFeeWei.toString()}`,
  );
  assert(
    appendCorrectedOp.taggingFeeWei.equals(appendFee),
    `APPEND CORRECTED op fee: expected ${appendFee.toString()}, got ${appendCorrectedOp.taggingFeeWei.toString()}`,
  );
  assert(
    removeOp.taggingFeeWei.equals(GraphBigInt.fromI32(0)),
    `REMOVE op fee: expected 0, got ${removeOp.taggingFeeWei.toString()}`,
  );

  // Sum of OBSERVED fees == Platform total.
  const observedFeeSum = createOp.taggingFeeWei.plus(appendObservedOp.taggingFeeWei).plus(removeOp.taggingFeeWei);

  const platform = ensurePlatform(lastEvent);
  assert(
    platform.totalTaggingFeesSponsoredWei.equals(expectedPlatformTotal),
    `Platform total: expected ${expectedPlatformTotal.toString()}, got ${platform.totalTaggingFeesSponsoredWei.toString()}`,
  );
  assert(
    observedFeeSum.equals(expectedPlatformTotal),
    `Sum of OBSERVED fees: expected ${expectedPlatformTotal.toString()}, got ${observedFeeSum.toString()}`,
  );

  clearStore();
});
