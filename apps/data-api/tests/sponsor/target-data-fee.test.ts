import { Address, BigDecimal, Bytes, BigInt as GraphBigInt, ethereum } from "@graphprotocol/graph-ts";
import { assert as matchstickAssert, clearStore, test } from "matchstick-as/assembly/index";
import { ensurePlatform } from "../../src/entities/Platform";
import { buildTaggingRecordOperationId } from "../../src/entities/TaggingRecordOperation";
import { ensureUser } from "../../src/entities/User";
import { TaggerSelfModified, TaggingRecordUpdated, TargetDataFeeAccrued } from "../../src/generated/ETS/ETS";
import { TargetDataObserved } from "../../src/generated/ETSTarget/ETSTarget";
import {
  Channel,
  ChannelApiRequest,
  ChannelApiRequestLookup,
  TaggingRecord,
  TaggingRecordOperation,
  TargetDataObservation,
  User,
} from "../../src/generated/schema";
import {
  handleTaggerSelfModified,
  handleTaggingRecordCreated,
  handleTaggingRecordUpdated,
  handleTargetDataFeeAccrued,
} from "../../src/mappings/ETS";
import { handleTargetDataObserved } from "../../src/mappings/ETSTarget";
import { mockETSGetTaggingRecordAttributionMode } from "../shared/contract-mocks";
import { mockTargetDataFeeAccruedEvent } from "../shared/events/ets";
import { mockTargetDataObservedEvent } from "../shared/events/ets-target";
import {
  DEFAULT_TARGET_DATA,
  DEFAULT_TARGET_DATA_HASH,
  DEFAULT_TARGET_DATA_VERSION,
  ROUTER_PAYER_ADDRESS,
} from "../shared/fixtures";
import {
  APPEND_ACTION,
  CHANNEL_ADDRESS,
  CHANNEL_OWNER_ADDRESS,
  CORRECTION_TX_HASH,
  CREATE_TX_HASH,
  ETS_CONTRACT_ADDRESS,
  RELAYER_ADDRESS,
  DEFAULT_TAGGING_FEE,
  DEFAULT_TAGGING_RECORD_ID,
  DEFAULT_TAG_IDS,
  DEFAULT_TARGET_ID,
  REMOVE_ACTION,
  TAGGER_ADDRESS,
  UPDATED_TAG_IDS,
  UPDATE_TX_HASH,
} from "./fixtures";
import {
  buildCorrectionEvent,
  buildUpdatedEvent,
  createBaseRecord,
  mockTaggingRecordCreatedEvent,
  setupChannel,
  setupGlobalSettings,
} from "./helpers";

// ETS Core emits, per raw input with a non-empty envelope:
//   TargetDataFeeAccrued -> TaggingRecordCreated/Updated (if the record changes) -> TargetDataObserved
// These tests replay that log order through the handlers.

const DATA_FEE = GraphBigInt.fromString("100000000000000"); // 0.0001 ETH, the Base Sepolia targetDataFee
const CREATE_FEE = DEFAULT_TAGGING_FEE.times(GraphBigInt.fromI32(DEFAULT_TAG_IDS.length));
const ZERO = GraphBigInt.zero();

function fund(event: ethereum.Event, txHash: Bytes, from: Address, to: Address, value: GraphBigInt): void {
  event.transaction.hash = txHash;
  event.transaction.from = from;
  event.transaction.to = to;
  event.transaction.value = value;
}

function feeEvent(logIndex: i32, txHash: Bytes, from: Address, value: GraphBigInt): TargetDataFeeAccrued {
  const event = mockTargetDataFeeAccruedEvent(DATA_FEE, logIndex);
  fund(event, txHash, from, CHANNEL_ADDRESS, value);
  return event;
}

function observedEvent(logIndex: i32, txHash: Bytes, from: Address, value: GraphBigInt): TargetDataObserved {
  const event = mockTargetDataObservedEvent(
    logIndex,
    DEFAULT_TARGET_ID,
    TAGGER_ADDRESS,
    CHANNEL_ADDRESS,
    2,
    DEFAULT_TARGET_DATA_VERSION,
    DEFAULT_TARGET_DATA_HASH,
    DEFAULT_TARGET_DATA,
    txHash,
  );
  fund(event, txHash, from, CHANNEL_ADDRESS, value);
  return event;
}

function observeAt(logIndex: i32, txHash: Bytes, from: Address, value: GraphBigInt): TargetDataObservation {
  const event = observedEvent(logIndex, txHash, from, value);
  handleTargetDataObserved(event);
  return TargetDataObservation.load(txHash.concatI32(logIndex)) as TargetDataObservation;
}

function loadOperation(event: ethereum.Event): TaggingRecordOperation {
  return TaggingRecordOperation.load(buildTaggingRecordOperationId(event)) as TaggingRecordOperation;
}

function assertBigInt(actual: GraphBigInt, expected: GraphBigInt, label: string): void {
  assert(actual.equals(expected), `${label}: expected ${expected.toString()}, got ${actual.toString()}`);
}

function assertUserFees(address: Address, taggingWei: GraphBigInt, dataWei: GraphBigInt, ops: i32): void {
  const user = User.load(address.toHexString()) as User;
  const label = address.toHexString();
  assertBigInt(user.totalTaggingFeesSponsoredWei, taggingWei, `${label} totalTaggingFeesSponsoredWei`);
  assertBigInt(user.totalTargetDataFeesSponsoredWei, dataWei, `${label} totalTargetDataFeesSponsoredWei`);
  assertBigInt(user.totalProtocolFeesSponsoredWei, taggingWei.plus(dataWei), `${label} totalProtocolFeesSponsoredWei`);
  assertBigInt(user.taggingRecordsFeeSponsored, GraphBigInt.fromI32(ops), `${label} taggingRecordsFeeSponsored`);
}

function assertChannelFees(taggingWei: GraphBigInt, dataWei: GraphBigInt, ops: i32): void {
  const channel = Channel.load(CHANNEL_ADDRESS.toHexString()) as Channel;
  assertBigInt(channel.totalTaggingFeesSponsoredWei, taggingWei, "Channel totalTaggingFeesSponsoredWei");
  assertBigInt(channel.totalTargetDataFeesSponsoredWei, dataWei, "Channel totalTargetDataFeesSponsoredWei");
  assertBigInt(channel.totalProtocolFeesSponsoredWei, taggingWei.plus(dataWei), "Channel totalProtocolFeesSponsoredWei");
  assertBigInt(channel.taggingRecordsFeeSponsored, GraphBigInt.fromI32(ops), "Channel taggingRecordsFeeSponsored");
}

function assertNoPendingFee(txHash: Bytes): void {
  matchstickAssert.notInStore("PendingTargetDataFee", txHash.toHexString());
}

function updatedEvent(action: i32, tagIds: GraphBigInt[], logIndex: i32, txHash: Bytes, from: Address, value: GraphBigInt): TaggingRecordUpdated {
  const event = changetype<TaggingRecordUpdated>(buildUpdatedEvent(action, tagIds, logIndex));
  fund(event, txHash, from, CHANNEL_ADDRESS, value);
  return event;
}

test("CREATE with target data attributes both fees to the operation and the record (channel-funded)", () => {
  clearStore();
  setupGlobalSettings();

  const fee = feeEvent(1, CREATE_TX_HASH, CHANNEL_OWNER_ADDRESS, ZERO);
  const created = mockTaggingRecordCreatedEvent(2);
  fund(created, CREATE_TX_HASH, CHANNEL_OWNER_ADDRESS, CHANNEL_ADDRESS, ZERO);
  setupChannel(created);

  handleTargetDataFeeAccrued(fee);
  handleTaggingRecordCreated(created);
  const observation = observeAt(3, CREATE_TX_HASH, CHANNEL_OWNER_ADDRESS, ZERO);

  const op = loadOperation(created);
  assertBigInt(op.taggingFeeWei, CREATE_FEE, "op.taggingFeeWei");
  assertBigInt(op.targetDataFeeWei, DATA_FEE, "op.targetDataFeeWei");
  assertBigInt(op.totalFeeWei, CREATE_FEE.plus(DATA_FEE), "op.totalFeeWei");
  assert(op.feeSponsorUser == CHANNEL_ADDRESS.toHexString(), "op fee sponsor should be the channel");

  const record = TaggingRecord.load(DEFAULT_TAGGING_RECORD_ID.toString()) as TaggingRecord;
  assertBigInt(record.taggingFeeWei as GraphBigInt, CREATE_FEE, "record.taggingFeeWei");
  assertBigInt(record.targetDataFeeWei as GraphBigInt, DATA_FEE, "record.targetDataFeeWei");
  assertBigInt(record.totalFeeWei as GraphBigInt, CREATE_FEE.plus(DATA_FEE), "record.totalFeeWei");

  assertBigInt(observation.targetDataFeeWei, DATA_FEE, "observation.targetDataFeeWei");
  assert(observation.feeSponsorUser == CHANNEL_ADDRESS.toHexString(), "observation fee sponsor should be the channel");
  assert(
    (observation.taggingRecordOperation as Bytes).equals(op.id),
    "observation should link the operation that took the fee",
  );

  assertChannelFees(CREATE_FEE, DATA_FEE, 1);
  assertUserFees(CHANNEL_ADDRESS, CREATE_FEE, DATA_FEE, 1);

  const platform = ensurePlatform(created);
  assertBigInt(platform.totalTaggingFeesSponsoredWei, CREATE_FEE, "platform.totalTaggingFeesSponsoredWei (tagging only)");
  assertBigInt(platform.totalTargetDataFeesSponsoredWei, DATA_FEE, "platform.totalTargetDataFeesSponsoredWei");
  assertBigInt(platform.targetDataFeeCount, GraphBigInt.fromI32(1), "platform.targetDataFeeCount");
  assert(
    platform.targetDataFeesRevenueEth.equals(BigDecimal.fromString("0.0001")),
    `platform.targetDataFeesRevenueEth: got ${platform.targetDataFeesRevenueEth.toString()}`,
  );

  assertNoPendingFee(CREATE_TX_HASH);
  clearStore();
});

test("APPEND with target data, self-funded: caller pays both fees", () => {
  clearStore();
  createBaseRecord();

  const value = DEFAULT_TAGGING_FEE.plus(DATA_FEE);
  handleTargetDataFeeAccrued(feeEvent(1, UPDATE_TX_HASH, TAGGER_ADDRESS, value));
  const updated = updatedEvent(APPEND_ACTION, UPDATED_TAG_IDS, 2, UPDATE_TX_HASH, TAGGER_ADDRESS, value);
  handleTaggingRecordUpdated(updated);
  const observation = observeAt(3, UPDATE_TX_HASH, TAGGER_ADDRESS, value);

  const op = loadOperation(updated);
  assert(op.action == "APPEND", "action should be APPEND");
  assertBigInt(op.taggingFeeWei, DEFAULT_TAGGING_FEE, "op.taggingFeeWei (one new tag)");
  assertBigInt(op.targetDataFeeWei, DATA_FEE, "op.targetDataFeeWei");
  assertBigInt(op.totalFeeWei, value, "op.totalFeeWei");
  assert(op.feeSponsorUser == TAGGER_ADDRESS.toHexString(), "self-funded op fee sponsor should be the caller");
  assert(observation.feeSponsorUser == TAGGER_ADDRESS.toHexString(), "self-funded data fee sponsor should be the caller");

  const record = TaggingRecord.load(DEFAULT_TAGGING_RECORD_ID.toString()) as TaggingRecord;
  assertBigInt(record.totalFeeWei as GraphBigInt, value, "record.totalFeeWei");
  assert(record.feeSponsorUser == TAGGER_ADDRESS.toHexString(), "record fee sponsor should be the caller");

  assertUserFees(TAGGER_ADDRESS, DEFAULT_TAGGING_FEE, DATA_FEE, 1);
  // The channel paid only the original create.
  assertChannelFees(CREATE_FEE, ZERO, 1);
  assertNoPendingFee(UPDATE_TX_HASH);
  clearStore();
});

test("REMOVE with target data carries the data fee only (channel-funded)", () => {
  clearStore();
  createBaseRecord();

  // Remove tag 101: the event carries the post-operation tag set.
  const remaining: GraphBigInt[] = [DEFAULT_TAG_IDS[1], DEFAULT_TAG_IDS[2]];
  handleTargetDataFeeAccrued(feeEvent(1, UPDATE_TX_HASH, CHANNEL_OWNER_ADDRESS, ZERO));
  const removed = updatedEvent(REMOVE_ACTION, remaining, 2, UPDATE_TX_HASH, CHANNEL_OWNER_ADDRESS, ZERO);
  handleTaggingRecordUpdated(removed);
  observeAt(3, UPDATE_TX_HASH, CHANNEL_OWNER_ADDRESS, ZERO);

  const op = loadOperation(removed);
  assert(op.action == "REMOVE", "action should be REMOVE");
  assertBigInt(op.taggingFeeWei, ZERO, "op.taggingFeeWei");
  assertBigInt(op.targetDataFeeWei, DATA_FEE, "op.targetDataFeeWei");
  assertBigInt(op.totalFeeWei, DATA_FEE, "op.totalFeeWei");
  assertBigInt(op.removedTagCount, GraphBigInt.fromI32(1), "op.removedTagCount");
  assert(op.feeSponsorUser == CHANNEL_ADDRESS.toHexString(), "REMOVE with data: fee sponsor should be the channel");

  const record = TaggingRecord.load(DEFAULT_TAGGING_RECORD_ID.toString()) as TaggingRecord;
  assert(record.feeSponsorUser == CHANNEL_ADDRESS.toHexString(), "record fee sponsor should be the channel");
  assertBigInt(record.taggingFeeWei as GraphBigInt, ZERO, "record.taggingFeeWei");
  assertBigInt(record.targetDataFeeWei as GraphBigInt, DATA_FEE, "record.targetDataFeeWei");

  // Create + fee-paying REMOVE.
  assertChannelFees(CREATE_FEE, DATA_FEE, 2);
  assertUserFees(CHANNEL_ADDRESS, CREATE_FEE, DATA_FEE, 2);
  assertNoPendingFee(UPDATE_TX_HASH);
  clearStore();
});

test("fee with no record event in its window stays on the observation and the aggregates only", () => {
  clearStore();
  createBaseRecord();

  // A REPLACE whose only change is a removal: ETS emits the REMOVE before the fee.
  const remaining: GraphBigInt[] = [DEFAULT_TAG_IDS[1], DEFAULT_TAG_IDS[2]];
  const leadingRemove = updatedEvent(REMOVE_ACTION, remaining, 1, UPDATE_TX_HASH, CHANNEL_OWNER_ADDRESS, ZERO);
  handleTaggingRecordUpdated(leadingRemove);
  handleTargetDataFeeAccrued(feeEvent(2, UPDATE_TX_HASH, CHANNEL_OWNER_ADDRESS, ZERO));
  const observation = observeAt(3, UPDATE_TX_HASH, CHANNEL_OWNER_ADDRESS, ZERO);

  const op = loadOperation(leadingRemove);
  assertBigInt(op.targetDataFeeWei, ZERO, "leading REMOVE precedes the fee and takes none");
  assert(op.feeSponsorUser === null, "zero-fee REMOVE keeps a null fee sponsor");

  assertBigInt(observation.targetDataFeeWei, DATA_FEE, "observation.targetDataFeeWei");
  assert(observation.taggingRecordOperation === null, "no operation took the fee");
  assert(observation.feeSponsorUser == CHANNEL_ADDRESS.toHexString(), "observation fee sponsor should be the channel");

  // Wei counts once; no fee-sponsored operation is added for the unattached fee.
  assertChannelFees(CREATE_FEE, DATA_FEE, 1);
  const platform = ensurePlatform(leadingRemove);
  assertBigInt(platform.totalTargetDataFeesSponsoredWei, DATA_FEE, "platform.totalTargetDataFeesSponsoredWei");
  assertNoPendingFee(UPDATE_TX_HASH);
  clearStore();
});

test("batch with mixed inputs: each data fee reaches only its own input's operation", () => {
  clearStore();
  setupGlobalSettings();
  const secondRecordId = GraphBigInt.fromI32(9002);
  mockETSGetTaggingRecordAttributionMode(secondRecordId, 0);

  // One self-funded transaction to the channel with three inputs.
  const value = CREATE_FEE.times(GraphBigInt.fromI32(2)).plus(DEFAULT_TAGGING_FEE).plus(DATA_FEE.times(GraphBigInt.fromI32(2)));

  // Input A: create record 1 with target data.
  handleTargetDataFeeAccrued(feeEvent(1, CREATE_TX_HASH, TAGGER_ADDRESS, value));
  const createdA = mockTaggingRecordCreatedEvent(2);
  fund(createdA, CREATE_TX_HASH, TAGGER_ADDRESS, CHANNEL_ADDRESS, value);
  setupChannel(createdA);
  handleTaggingRecordCreated(createdA);
  const observationA = observeAt(3, CREATE_TX_HASH, TAGGER_ADDRESS, value);

  // Input B: create record 2 without target data (no fee, no observation).
  const createdB = mockTaggingRecordCreatedEvent(4);
  createdB.parameters[0] = new ethereum.EventParam("taggingRecordId", ethereum.Value.fromUnsignedBigInt(secondRecordId));
  fund(createdB, CREATE_TX_HASH, TAGGER_ADDRESS, CHANNEL_ADDRESS, value);
  handleTaggingRecordCreated(createdB);

  // Input C: append to record 1 with target data.
  handleTargetDataFeeAccrued(feeEvent(5, CREATE_TX_HASH, TAGGER_ADDRESS, value));
  const appendedC = updatedEvent(APPEND_ACTION, UPDATED_TAG_IDS, 6, CREATE_TX_HASH, TAGGER_ADDRESS, value);
  handleTaggingRecordUpdated(appendedC);
  const observationC = observeAt(7, CREATE_TX_HASH, TAGGER_ADDRESS, value);

  const opA = loadOperation(createdA);
  const opB = loadOperation(createdB);
  const opC = loadOperation(appendedC);
  assertBigInt(opA.targetDataFeeWei, DATA_FEE, "input A data fee");
  assertBigInt(opB.targetDataFeeWei, ZERO, "input B carries no target data");
  assertBigInt(opB.taggingFeeWei, CREATE_FEE, "input B tagging fee");
  assertBigInt(opC.targetDataFeeWei, DATA_FEE, "input C data fee");
  assertBigInt(opC.taggingFeeWei, DEFAULT_TAGGING_FEE, "input C tagging fee");
  assert((observationA.taggingRecordOperation as Bytes).equals(opA.id), "observation A links op A");
  assert((observationC.taggingRecordOperation as Bytes).equals(opC.id), "observation C links op C");

  const taggingTotal = CREATE_FEE.times(GraphBigInt.fromI32(2)).plus(DEFAULT_TAGGING_FEE);
  const dataTotal = DATA_FEE.times(GraphBigInt.fromI32(2));
  assertUserFees(TAGGER_ADDRESS, taggingTotal, dataTotal, 3);
  assertChannelFees(ZERO, ZERO, 0);

  // Platform: tagging-fee total keeps its meaning; target-data counted once per event.
  const platform = ensurePlatform(createdA);
  assertBigInt(platform.totalTaggingFeesSponsoredWei, taggingTotal, "platform.totalTaggingFeesSponsoredWei");
  assertBigInt(platform.totalTargetDataFeesSponsoredWei, dataTotal, "platform.totalTargetDataFeesSponsoredWei");
  assertBigInt(platform.targetDataFeeCount, GraphBigInt.fromI32(2), "platform.targetDataFeeCount");
  assert(
    platform.targetDataFeesRevenueEth.equals(BigDecimal.fromString("0.0002")),
    `platform.targetDataFeesRevenueEth: got ${platform.targetDataFeesRevenueEth.toString()}`,
  );
  assertNoPendingFee(CREATE_TX_HASH);
  clearStore();
});

function seedChannelApiRequest(txHash: Bytes, fundingMode: string, totalFeeWei: GraphBigInt, settlementPayer: Address | null): void {
  const event = mockTaggingRecordCreatedEvent(1);
  const request = new ChannelApiRequest("0x01");
  request.requestHash = Bytes.fromHexString("0x01");
  request.txHash = txHash;
  request.channel = CHANNEL_ADDRESS.toHexString();
  request.fundingMode = fundingMode;
  request.attributionMode = "ASSERTED";
  request.gasSponsor = ensureUser(CHANNEL_OWNER_ADDRESS, event).id;
  request.feeSponsor = ensureUser(CHANNEL_ADDRESS, event).id;
  request.settlementPayer = settlementPayer ? ensureUser(settlementPayer as Address, event).id : null;
  request.totalFeeWei = totalFeeWei;
  request.targetDataFeeWei = ZERO;
  request.recordCount = ZERO;
  request.blockNumber = event.block.number;
  request.finalityStatus = "CONFIRMED";
  request.save();

  const lookup = new ChannelApiRequestLookup(txHash.toHexString());
  lookup.request = request.id;
  lookup.save();
}

function runCreateWithData(): void {
  handleTargetDataFeeAccrued(feeEvent(1, CREATE_TX_HASH, CHANNEL_OWNER_ADDRESS, ZERO));
  const created = mockTaggingRecordCreatedEvent(2);
  fund(created, CREATE_TX_HASH, CHANNEL_OWNER_ADDRESS, CHANNEL_ADDRESS, ZERO);
  handleTaggingRecordCreated(created);
  observeAt(3, CREATE_TX_HASH, CHANNEL_OWNER_ADDRESS, ZERO);
}

test("ChannelApiRequest totals include the target-data fee (sponsored request)", () => {
  clearStore();
  setupGlobalSettings();
  setupChannel(mockTaggingRecordCreatedEvent(1));
  seedChannelApiRequest(CREATE_TX_HASH, "SPONSORED", ZERO, null);

  runCreateWithData();

  const request = ChannelApiRequest.load("0x01") as ChannelApiRequest;
  assertBigInt(request.totalFeeWei, CREATE_FEE.plus(DATA_FEE), "request.totalFeeWei");
  assertBigInt(request.targetDataFeeWei, DATA_FEE, "request.targetDataFeeWei");
  assertBigInt(request.recordCount, GraphBigInt.fromI32(1), "request.recordCount");
  clearStore();
});

test("ChannelApiRequest router totals keep the router quote and still report the data fee", () => {
  clearStore();
  setupGlobalSettings();
  setupChannel(mockTaggingRecordCreatedEvent(1));
  const quote = CREATE_FEE.plus(DATA_FEE);
  seedChannelApiRequest(CREATE_TX_HASH, "ROUTER", quote, ROUTER_PAYER_ADDRESS);

  runCreateWithData();

  const request = ChannelApiRequest.load("0x01") as ChannelApiRequest;
  assertBigInt(request.totalFeeWei, quote, "router request.totalFeeWei mirrors the quote");
  assertBigInt(request.targetDataFeeWei, DATA_FEE, "router request.targetDataFeeWei");
  clearStore();
});

test("REPLACE that removes and appends: the leading REMOVE takes no data fee, the APPEND takes it", () => {
  clearStore();
  createBaseRecord();

  // Replace [101, 205, 309] with [205, 309, 412]. ETS Core's _replaceTagsInRecord emits
  // Updated(REMOVE) before the fee and Updated(APPEND) after it.
  const afterRemove: GraphBigInt[] = [DEFAULT_TAG_IDS[1], DEFAULT_TAG_IDS[2]];
  const afterAppend: GraphBigInt[] = [DEFAULT_TAG_IDS[1], DEFAULT_TAG_IDS[2], GraphBigInt.fromI32(412)];
  const removed = updatedEvent(REMOVE_ACTION, afterRemove, 1, UPDATE_TX_HASH, CHANNEL_OWNER_ADDRESS, ZERO);
  handleTaggingRecordUpdated(removed);
  handleTargetDataFeeAccrued(feeEvent(2, UPDATE_TX_HASH, CHANNEL_OWNER_ADDRESS, ZERO));
  const appended = updatedEvent(APPEND_ACTION, afterAppend, 3, UPDATE_TX_HASH, CHANNEL_OWNER_ADDRESS, ZERO);
  handleTaggingRecordUpdated(appended);
  const observation = observeAt(4, UPDATE_TX_HASH, CHANNEL_OWNER_ADDRESS, ZERO);

  const removeOp = loadOperation(removed);
  const appendOp = loadOperation(appended);
  assertBigInt(removeOp.targetDataFeeWei, ZERO, "REMOVE op.targetDataFeeWei");
  assertBigInt(removeOp.totalFeeWei, ZERO, "REMOVE op.totalFeeWei");
  assertBigInt(appendOp.taggingFeeWei, DEFAULT_TAGGING_FEE, "APPEND op.taggingFeeWei");
  assertBigInt(appendOp.targetDataFeeWei, DATA_FEE, "APPEND op.targetDataFeeWei");
  assert((observation.taggingRecordOperation as Bytes).equals(appendOp.id), "observation links the APPEND op");

  const record = TaggingRecord.load(DEFAULT_TAGGING_RECORD_ID.toString()) as TaggingRecord;
  assertBigInt(record.totalFeeWei as GraphBigInt, DEFAULT_TAGGING_FEE.plus(DATA_FEE), "record.totalFeeWei");

  // Create + APPEND count as fee-sponsored; the zero-fee REMOVE does not.
  assertChannelFees(CREATE_FEE.plus(DEFAULT_TAGGING_FEE), DATA_FEE, 2);
  assertNoPendingFee(UPDATE_TX_HASH);
  clearStore();
});

test("channel or tagger mismatch leaves the fee unattached; aggregates still count it once", () => {
  clearStore();
  setupGlobalSettings();

  // The open fee names a different tagger than the record event and the observation.
  const fee = feeEvent(1, CREATE_TX_HASH, CHANNEL_OWNER_ADDRESS, ZERO);
  fee.parameters[2] = new ethereum.EventParam("tagger", ethereum.Value.fromAddress(RELAYER_ADDRESS));
  const created = mockTaggingRecordCreatedEvent(2);
  fund(created, CREATE_TX_HASH, CHANNEL_OWNER_ADDRESS, CHANNEL_ADDRESS, ZERO);
  setupChannel(created);

  handleTargetDataFeeAccrued(fee);
  handleTaggingRecordCreated(created);
  const observation = observeAt(3, CREATE_TX_HASH, CHANNEL_OWNER_ADDRESS, ZERO);

  const op = loadOperation(created);
  assertBigInt(op.targetDataFeeWei, ZERO, "mismatched fee is not taken by the operation");
  assertBigInt(op.totalFeeWei, CREATE_FEE, "op.totalFeeWei");
  assertBigInt(observation.targetDataFeeWei, ZERO, "mismatched fee is dropped from the observation");
  assert(observation.taggingRecordOperation === null, "observation links no operation");

  // The accrual itself is still counted, once.
  assertChannelFees(CREATE_FEE, DATA_FEE, 1);
  const platform = ensurePlatform(created);
  assertBigInt(platform.totalTargetDataFeesSponsoredWei, DATA_FEE, "platform.totalTargetDataFeesSponsoredWei");
  assertBigInt(platform.targetDataFeeCount, GraphBigInt.fromI32(1), "platform.targetDataFeeCount");
  assertNoPendingFee(CREATE_TX_HASH);
  clearStore();
});

test("escape-hatch correction after a raw-input operation with data re-attributes the tagging fee only", () => {
  clearStore();
  createBaseRecord();

  // Tx 1: channel-funded raw-input APPEND (one new tag) with target data.
  const withData: GraphBigInt[] = [DEFAULT_TAG_IDS[0], DEFAULT_TAG_IDS[1], DEFAULT_TAG_IDS[2], GraphBigInt.fromI32(412)];
  handleTargetDataFeeAccrued(feeEvent(1, UPDATE_TX_HASH, CHANNEL_OWNER_ADDRESS, ZERO));
  const dataAppend = updatedEvent(APPEND_ACTION, withData, 2, UPDATE_TX_HASH, CHANNEL_OWNER_ADDRESS, ZERO);
  handleTaggingRecordUpdated(dataAppend);
  observeAt(3, UPDATE_TX_HASH, CHANNEL_OWNER_ADDRESS, ZERO);

  // Tx 2: the tagger's escape hatch (taggerModifyTags, straight to ETS Core) appends one more tag.
  const escapeTags: GraphBigInt[] = [
    DEFAULT_TAG_IDS[0],
    DEFAULT_TAG_IDS[1],
    DEFAULT_TAG_IDS[2],
    GraphBigInt.fromI32(412),
    GraphBigInt.fromI32(513),
  ];
  const escapeAppend = updatedEvent(APPEND_ACTION, escapeTags, 10, CORRECTION_TX_HASH, TAGGER_ADDRESS, DEFAULT_TAGGING_FEE);
  escapeAppend.transaction.to = ETS_CONTRACT_ADDRESS;
  handleTaggingRecordUpdated(escapeAppend);
  const correction = changetype<TaggerSelfModified>(buildCorrectionEvent(APPEND_ACTION, 20));
  fund(correction, CORRECTION_TX_HASH, TAGGER_ADDRESS, ETS_CONTRACT_ADDRESS, DEFAULT_TAGGING_FEE);
  handleTaggerSelfModified(correction);

  // The earlier raw-input operation keeps its data fee.
  const dataOp = loadOperation(dataAppend);
  assertBigInt(dataOp.targetDataFeeWei, DATA_FEE, "raw-input op keeps its data fee");

  const corrected = loadOperation(correction);
  assert(corrected.attributionSource == "CORRECTED", "corrected op is CORRECTED");
  assertBigInt(corrected.taggingFeeWei, DEFAULT_TAGGING_FEE, "corrected op.taggingFeeWei");
  assertBigInt(corrected.targetDataFeeWei, ZERO, "corrected op.targetDataFeeWei");
  assertBigInt(corrected.totalFeeWei, DEFAULT_TAGGING_FEE, "corrected op.totalFeeWei");

  const record = TaggingRecord.load(DEFAULT_TAGGING_RECORD_ID.toString()) as TaggingRecord;
  assert(record.feeSponsorUser == TAGGER_ADDRESS.toHexString(), "record fee sponsor corrected to the tagger");
  assertBigInt(record.targetDataFeeWei as GraphBigInt, ZERO, "record.targetDataFeeWei after correction");
  assertBigInt(record.totalFeeWei as GraphBigInt, DEFAULT_TAGGING_FEE, "record.totalFeeWei after correction");

  // Channel: create + data append remain; the escape-hatch tagging fee moved to the tagger.
  assertChannelFees(CREATE_FEE.plus(DEFAULT_TAGGING_FEE), DATA_FEE, 2);
  assertUserFees(CHANNEL_ADDRESS, CREATE_FEE.plus(DEFAULT_TAGGING_FEE), DATA_FEE, 2);
  assertUserFees(TAGGER_ADDRESS, DEFAULT_TAGGING_FEE, ZERO, 1);
  clearStore();
});

test("duplicate observation still closes the pending fee", () => {
  clearStore();
  createBaseRecord();

  observeAt(3, UPDATE_TX_HASH, CHANNEL_OWNER_ADDRESS, ZERO);
  // A fee opened before a replayed observation at the same position.
  handleTargetDataFeeAccrued(feeEvent(2, UPDATE_TX_HASH, CHANNEL_OWNER_ADDRESS, ZERO));
  matchstickAssert.fieldEquals("PendingTargetDataFee", UPDATE_TX_HASH.toHexString(), "amount", DATA_FEE.toString());
  observeAt(3, UPDATE_TX_HASH, CHANNEL_OWNER_ADDRESS, ZERO);

  assertNoPendingFee(UPDATE_TX_HASH);
  clearStore();
});
