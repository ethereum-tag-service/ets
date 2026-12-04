import { Address, BigDecimal, BigInt as GraphBigInt, ethereum, log } from "@graphprotocol/graph-ts";
import { assert, clearStore, test } from "matchstick-as/assembly/index";
import { ensurePlatform } from "../../src/entities/Platform";
import { ensureTagCoinMetrics } from "../../src/entities/TagCoinMetrics";
import { buildTaggingRecordOperationId } from "../../src/entities/TaggingRecordOperation";
import { TaggingRecordUpdated } from "../../src/generated/ETS/ETS";
import { Channel, TaggingRecordOperation, User } from "../../src/generated/schema";
import { handleTaggingRecordCreated, handleTaggingRecordUpdated } from "../../src/mappings/ETS";
import { handleTagCoinDeployed, handleTagCreated } from "../../src/mappings/ETSToken";
import { handleTransfer } from "../../src/mappings/TagCoin";
import { assertWithDiagnostics } from "../shared/diagnostics";
import { mockTagCoinDeployedEvent, mockTagCreatedEvent } from "../shared/events/ets-token";
import { mockTagCoinTransferEvent } from "../shared/events/tag-coin";
import { DEFAULT_TRANSFER_VALUE, TAG_COIN_ADDRESS } from "../shared/fixtures";
import { APPEND_ACTION, CHANNEL_ADDRESS, DEFAULT_TAGGING_FEE, DEFAULT_TAG_IDS } from "../sponsor/fixtures";
import {
  buildUpdatedEvent,
  mockTaggingRecordCreatedEvent,
  setupChannel,
  setupGlobalSettings,
} from "../sponsor/helpers";

// Performance budgets (CI guardrails). Update only with baseline evidence.
const HIGH_CHURN_UPDATES = 120;
const FANOUT_HOLDERS = 24;

const CREATE_FEE = DEFAULT_TAGGING_FEE.times(GraphBigInt.fromI32(DEFAULT_TAG_IDS.length));

const FANOUT_ADDRESSES: Address[] = [
  Address.fromString("0x10000000000000000000000000000000000000a1"),
  Address.fromString("0x10000000000000000000000000000000000000a2"),
  Address.fromString("0x10000000000000000000000000000000000000a3"),
  Address.fromString("0x10000000000000000000000000000000000000a4"),
  Address.fromString("0x10000000000000000000000000000000000000a5"),
  Address.fromString("0x10000000000000000000000000000000000000a6"),
  Address.fromString("0x10000000000000000000000000000000000000a7"),
  Address.fromString("0x10000000000000000000000000000000000000a8"),
  Address.fromString("0x10000000000000000000000000000000000000a9"),
  Address.fromString("0x10000000000000000000000000000000000000aa"),
  Address.fromString("0x10000000000000000000000000000000000000ab"),
  Address.fromString("0x10000000000000000000000000000000000000ac"),
  Address.fromString("0x10000000000000000000000000000000000000ad"),
  Address.fromString("0x10000000000000000000000000000000000000ae"),
  Address.fromString("0x10000000000000000000000000000000000000af"),
  Address.fromString("0x10000000000000000000000000000000000000b0"),
  Address.fromString("0x10000000000000000000000000000000000000b1"),
  Address.fromString("0x10000000000000000000000000000000000000b2"),
  Address.fromString("0x10000000000000000000000000000000000000b3"),
  Address.fromString("0x10000000000000000000000000000000000000b4"),
  Address.fromString("0x10000000000000000000000000000000000000b5"),
  Address.fromString("0x10000000000000000000000000000000000000b6"),
  Address.fromString("0x10000000000000000000000000000000000000b7"),
  Address.fromString("0x10000000000000000000000000000000000000b8"),
];

function logBudgets(label: string): void {
  log.info("[perf] {0} budgets: churnUpdates={1}, fanoutHolders={2}", [
    label,
    HIGH_CHURN_UPDATES.toString(),
    FANOUT_HOLDERS.toString(),
  ]);
}

class AggregateSnapshot {
  channelFeeSponsored: GraphBigInt;
  channelTotalFee: GraphBigInt;
  platformTotalFee: GraphBigInt;
  platformSponsorCount: GraphBigInt;

  constructor() {
    this.channelFeeSponsored = GraphBigInt.fromI32(0);
    this.channelTotalFee = GraphBigInt.fromI32(0);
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

  const platform = ensurePlatform(event);
  snapshot.platformTotalFee = platform.totalTaggingFeesSponsoredWei;
  snapshot.platformSponsorCount = platform.sponsorCount;

  return snapshot;
}

function assertSnapshotsEqual(a: AggregateSnapshot, b: AggregateSnapshot, label: string, event: ethereum.Event): void {
  assertWithDiagnostics(
    a.channelFeeSponsored.equals(b.channelFeeSponsored),
    label,
    event,
    `channelFeeSponsored mismatch ${a.channelFeeSponsored.toString()} vs ${b.channelFeeSponsored.toString()}`,
  );
  assertWithDiagnostics(
    a.channelTotalFee.equals(b.channelTotalFee),
    label,
    event,
    `channelTotalFee mismatch ${a.channelTotalFee.toString()} vs ${b.channelTotalFee.toString()}`,
  );
  assertWithDiagnostics(
    a.platformTotalFee.equals(b.platformTotalFee),
    label,
    event,
    `platformTotalFee mismatch ${a.platformTotalFee.toString()} vs ${b.platformTotalFee.toString()}`,
  );
  assertWithDiagnostics(
    a.platformSponsorCount.equals(b.platformSponsorCount),
    label,
    event,
    `platformSponsorCount mismatch ${a.platformSponsorCount.toString()} vs ${b.platformSponsorCount.toString()}`,
  );
}

function runHighChurnSequence(updateCount: i32): ethereum.Event {
  setupGlobalSettings();
  const createdEvent = mockTaggingRecordCreatedEvent();
  setupChannel(createdEvent);
  handleTaggingRecordCreated(createdEvent);

  const currentTags = DEFAULT_TAG_IDS.slice(0);
  let lastEvent = createdEvent as ethereum.Event;

  for (let i = 0; i < updateCount; i++) {
    const newTag = GraphBigInt.fromI32(1000 + i);
    currentTags.push(newTag);
    const updateEvent = buildUpdatedEvent(APPEND_ACTION, currentTags, 10 + i);
    handleTaggingRecordUpdated(changetype<TaggingRecordUpdated>(updateEvent));
    lastEvent = updateEvent;
  }

  return lastEvent;
}

// ── Test 1: High churn updates with guardrails ──────────────────────────

test("perf: high churn tagging record updates stay within guardrails", () => {
  clearStore();
  logBudgets("high-churn");

  const lastEvent = runHighChurnSequence(HIGH_CHURN_UPDATES);

  const expectedOperations = GraphBigInt.fromI32(1 + HIGH_CHURN_UPDATES);
  const expectedFee = CREATE_FEE.plus(DEFAULT_TAGGING_FEE.times(GraphBigInt.fromI32(HIGH_CHURN_UPDATES)));

  const channelUser = User.load(CHANNEL_ADDRESS.toHexString());
  assertWithDiagnostics(channelUser !== null, "channel user exists", lastEvent, "missing channel user");
  const loadedUser = channelUser as User;

  assertWithDiagnostics(
    loadedUser.taggingRecordsFeeSponsored.equals(expectedOperations),
    "channel fee sponsored count",
    lastEvent,
    `expected ${expectedOperations.toString()} got ${loadedUser.taggingRecordsFeeSponsored.toString()}`,
  );
  assertWithDiagnostics(
    loadedUser.totalTaggingFeesSponsoredWei.equals(expectedFee),
    "channel fee total",
    lastEvent,
    `expected ${expectedFee.toString()} got ${loadedUser.totalTaggingFeesSponsoredWei.toString()}`,
  );

  const channel = Channel.load(CHANNEL_ADDRESS.toHexString());
  assertWithDiagnostics(channel !== null, "channel exists", lastEvent, "missing channel");
  const loadedChannel = channel as Channel;

  assertWithDiagnostics(
    loadedChannel.taggingRecordsFeeSponsored.equals(expectedOperations),
    "channel entity fee count",
    lastEvent,
    `expected ${expectedOperations.toString()} got ${loadedChannel.taggingRecordsFeeSponsored.toString()}`,
  );
  assertWithDiagnostics(
    loadedChannel.totalTaggingFeesSponsoredWei.equals(expectedFee),
    "channel entity fee total",
    lastEvent,
    `expected ${expectedFee.toString()} got ${loadedChannel.totalTaggingFeesSponsoredWei.toString()}`,
  );

  const createOpId = buildTaggingRecordOperationId(mockTaggingRecordCreatedEvent());
  assertWithDiagnostics(
    TaggingRecordOperation.load(createOpId) !== null,
    "create operation exists",
    lastEvent,
    "missing CREATE operation",
  );

  for (let i = 0; i < HIGH_CHURN_UPDATES; i++) {
    const updateEvent = buildUpdatedEvent(APPEND_ACTION, [], 10 + i);
    const updateOpId = buildTaggingRecordOperationId(updateEvent);
    assertWithDiagnostics(
      TaggingRecordOperation.load(updateOpId) !== null,
      "update operation exists",
      lastEvent,
      `missing update operation ${i.toString()}`,
    );
  }

  const snapshotBeforeReplay = captureSnapshot(lastEvent);
  for (let i = 0; i < HIGH_CHURN_UPDATES; i++) {
    const updateEvent = buildUpdatedEvent(APPEND_ACTION, [], 10 + i);
    handleTaggingRecordUpdated(changetype<TaggingRecordUpdated>(updateEvent));
  }
  const snapshotAfterReplay = captureSnapshot(lastEvent);
  assertSnapshotsEqual(snapshotBeforeReplay, snapshotAfterReplay, "duplicate replay snapshot", lastEvent);

  clearStore();
});

// ── Test 2: Replay of churn sequence yields identical aggregates ─────────

test("perf: replayed churn sequence yields identical aggregates", () => {
  clearStore();
  logBudgets("replay");

  const firstLastEvent = runHighChurnSequence(HIGH_CHURN_UPDATES);
  const firstSnapshot = captureSnapshot(firstLastEvent);

  clearStore();

  const secondLastEvent = runHighChurnSequence(HIGH_CHURN_UPDATES);
  const secondSnapshot = captureSnapshot(secondLastEvent);

  assertSnapshotsEqual(firstSnapshot, secondSnapshot, "replay snapshot", secondLastEvent);

  clearStore();
});

// ── Test 3: Template fan-out for TagCoin handlers ────────────────────────

test("perf: template fan-out maintains holder counts and sponsor neutrality", () => {
  clearStore();
  logBudgets("fanout");

  setupGlobalSettings();
  const channelEvent = mockTaggingRecordCreatedEvent();
  setupChannel(channelEvent);

  handleTagCreated(mockTagCreatedEvent());
  handleTagCoinDeployed(mockTagCoinDeployedEvent());

  const sponsorCountBefore = ensurePlatform(channelEvent).sponsorCount;

  const seedEvent = mockTagCoinTransferEvent(Address.zero(), FANOUT_ADDRESSES[0], DEFAULT_TRANSFER_VALUE, 1);
  const metrics = ensureTagCoinMetrics(TAG_COIN_ADDRESS, seedEvent);
  metrics.currentPriceEth = BigDecimal.fromString("1");
  metrics.save();

  for (let i = 0; i < FANOUT_HOLDERS; i++) {
    const holder = FANOUT_ADDRESSES[i];
    const mintEvent = mockTagCoinTransferEvent(Address.zero(), holder, DEFAULT_TRANSFER_VALUE, 10 + i);
    handleTransfer(mintEvent);
  }

  const expectedSupply = BigDecimal.fromString(FANOUT_HOLDERS.toString());

  assert.fieldEquals("TagCoinMetrics", TAG_COIN_ADDRESS.toHexString(), "totalSupply", expectedSupply.toString());
  assert.fieldEquals("TagCoinMetrics", TAG_COIN_ADDRESS.toHexString(), "holderCount", FANOUT_HOLDERS.toString());
  assert.fieldEquals("TagCoinMetrics", TAG_COIN_ADDRESS.toHexString(), "marketCapEth", expectedSupply.toString());

  const sponsorCountAfter = ensurePlatform(channelEvent).sponsorCount;

  assertWithDiagnostics(
    sponsorCountAfter.equals(sponsorCountBefore),
    "sponsor count unchanged after relays",
    channelEvent,
    `expected ${sponsorCountBefore.toString()} got ${sponsorCountAfter.toString()}`,
  );

  const channel = Channel.load(CHANNEL_ADDRESS.toHexString());
  assertWithDiagnostics(channel !== null, "channel exists", channelEvent, "missing channel");
  const loadedChannel = channel as Channel;
  assertWithDiagnostics(
    loadedChannel.taggingRecordsFeeSponsored.equals(GraphBigInt.fromI32(0)),
    "channel fee sponsored remains zero",
    channelEvent,
    `got ${loadedChannel.taggingRecordsFeeSponsored.toString()}`,
  );

  const sampleUser = User.load(FANOUT_ADDRESSES[0].toHexString());
  assertWithDiagnostics(
    sampleUser === null,
    "fanout holder transfer does not create a User",
    channelEvent,
    "unexpected User entity for tag coin holder",
  );

  clearStore();
});
