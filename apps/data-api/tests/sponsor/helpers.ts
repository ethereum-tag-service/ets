import { Address, Bytes, BigInt as GraphBigInt, ethereum } from "@graphprotocol/graph-ts";
import { applyChannelFeeSponsorship } from "../../src/entities/Channel";
import { ensurePlatform, recordPlatformTaggingFeeSponsorship } from "../../src/entities/Platform";
import { applyTaggingFeeSponsor, recordTaggingGasSponsor } from "../../src/entities/Sponsor";
import { buildTaggingRecordOperationId, createTaggingRecordOperation } from "../../src/entities/TaggingRecordOperation";
import { ensureUser } from "../../src/entities/User";
import { TaggerSelfModified, TaggingRecordCreated, TaggingRecordUpdated } from "../../src/generated/ETS/ETS";
import { TagCreated } from "../../src/generated/ETSToken/ETSToken";
import { TaggingRecord, TaggingRecordOperation, User } from "../../src/generated/schema";
import { handleTaggingRecordCreated } from "../../src/mappings/ETS";
import {
  mockETSGetTaggingRecordAttributionMode,
  mockETSTaggingFee,
  mockETSTaggingRecordFromId,
  mockETSTargetGetTargetById,
  mockETSTokenGetTagById,
  setupChannelMocks,
} from "../shared/contract-mocks";
import { buildBaseEvent, buildReceipt, setupChannel, setupGlobalSettings as setupSharedGlobalSettings } from "../shared/helpers";

export { setupChannel };
import {
  APPEND_ACTION,
  CHANNEL_ADDRESS,
  CHANNEL_OWNER_ADDRESS,
  CORRECTION_TX_HASH,
  CREATE_TX_HASH,
  CREATOR_ADDRESS,
  DEFAULT_RECORD_TYPE,
  DEFAULT_TAGGING_FEE,
  DEFAULT_TAGGING_RECORD_ID,
  DEFAULT_TAG_CREATED_AT,
  DEFAULT_TAG_DISPLAY,
  DEFAULT_TAG_ID,
  DEFAULT_TAG_IDS,
  DEFAULT_TAG_INPUT,
  DEFAULT_TAG_MACHINE_NAME,
  DEFAULT_TARGET_ID,
  ETS_CONTRACT_ADDRESS,
  ETS_TOKEN_CONTRACT_ADDRESS,
  TAGGER_ADDRESS,
  TAG_CREATE_TX_HASH,
  UPDATED_TAG_IDS,
  UPDATE_TX_HASH,
} from "./fixtures";

function mockTagLookups(tagIds: GraphBigInt[]): void {
  for (let i = 0; i < tagIds.length; i++) {
    mockETSTokenGetTagById(tagIds[i]);
  }
}

function mockSponsorContractLookups(tagIds: GraphBigInt[] = DEFAULT_TAG_IDS, taggingFee: GraphBigInt = DEFAULT_TAGGING_FEE): void {
  setupChannelMocks(CHANNEL_ADDRESS, CHANNEL_OWNER_ADDRESS, CREATOR_ADDRESS);
  mockETSTargetGetTargetById(DEFAULT_TARGET_ID);
  mockTagLookups(tagIds);
  mockETSTaggingFee(taggingFee);
  mockETSTaggingRecordFromId(
    DEFAULT_TAGGING_RECORD_ID,
    tagIds,
    DEFAULT_TARGET_ID,
    DEFAULT_RECORD_TYPE,
    CHANNEL_ADDRESS,
    TAGGER_ADDRESS,
  );
  mockETSGetTaggingRecordAttributionMode(DEFAULT_TAGGING_RECORD_ID, 0);
}

export function setupGlobalSettings(taggingFee: GraphBigInt = DEFAULT_TAGGING_FEE): void {
  setupSharedGlobalSettings(taggingFee);
  mockSponsorContractLookups(DEFAULT_TAG_IDS, taggingFee);
}

export function mockTaggingRecordCreatedEvent(logIndex: i32 = 1): TaggingRecordCreated {
  const event = changetype<TaggingRecordCreated>(
    buildBaseEvent(ETS_CONTRACT_ADDRESS, CHANNEL_OWNER_ADDRESS, CREATE_TX_HASH, logIndex),
  );

  event.parameters = new Array<ethereum.EventParam>();
  event.parameters.push(
    new ethereum.EventParam("taggingRecordId", ethereum.Value.fromUnsignedBigInt(DEFAULT_TAGGING_RECORD_ID)),
  );
  event.parameters.push(new ethereum.EventParam("tagIds", ethereum.Value.fromUnsignedBigIntArray(DEFAULT_TAG_IDS)));
  event.parameters.push(new ethereum.EventParam("targetId", ethereum.Value.fromUnsignedBigInt(DEFAULT_TARGET_ID)));
  event.parameters.push(new ethereum.EventParam("recordType", ethereum.Value.fromString(DEFAULT_RECORD_TYPE)));
  event.parameters.push(new ethereum.EventParam("channel", ethereum.Value.fromAddress(CHANNEL_ADDRESS)));
  event.parameters.push(new ethereum.EventParam("tagger", ethereum.Value.fromAddress(TAGGER_ADDRESS)));

  return event;
}

export function mockTaggingRecordUpdatedEvent(logIndex: i32 = 1): TaggingRecordUpdated {
  const event = changetype<TaggingRecordUpdated>(
    buildBaseEvent(ETS_CONTRACT_ADDRESS, CHANNEL_OWNER_ADDRESS, UPDATE_TX_HASH, logIndex),
  );

  event.parameters = new Array<ethereum.EventParam>();
  event.parameters.push(
    new ethereum.EventParam("taggingRecordId", ethereum.Value.fromUnsignedBigInt(DEFAULT_TAGGING_RECORD_ID)),
  );
  event.parameters.push(new ethereum.EventParam("action", ethereum.Value.fromI32(APPEND_ACTION)));
  event.parameters.push(new ethereum.EventParam("tagIds", ethereum.Value.fromUnsignedBigIntArray(UPDATED_TAG_IDS)));

  return event;
}

export function mockTaggerSelfModifiedEvent(logIndex: i32 = 1): TaggerSelfModified {
  const event = changetype<TaggerSelfModified>(
    buildBaseEvent(ETS_CONTRACT_ADDRESS, TAGGER_ADDRESS, CORRECTION_TX_HASH, logIndex),
  );

  event.parameters = new Array<ethereum.EventParam>();
  event.parameters.push(
    new ethereum.EventParam("taggingRecordId", ethereum.Value.fromUnsignedBigInt(DEFAULT_TAGGING_RECORD_ID)),
  );
  event.parameters.push(new ethereum.EventParam("tagger", ethereum.Value.fromAddress(TAGGER_ADDRESS)));
  event.parameters.push(new ethereum.EventParam("action", ethereum.Value.fromI32(APPEND_ACTION)));

  return event;
}

export function mockTagCreatedEvent(logIndex: i32 = 1): TagCreated {
  const event = changetype<TagCreated>(
    buildBaseEvent(ETS_TOKEN_CONTRACT_ADDRESS, CREATOR_ADDRESS, TAG_CREATE_TX_HASH, logIndex),
  );

  event.parameters = new Array<ethereum.EventParam>();
  event.parameters.push(new ethereum.EventParam("tagId", ethereum.Value.fromUnsignedBigInt(DEFAULT_TAG_ID)));
  event.parameters.push(new ethereum.EventParam("originalInput", ethereum.Value.fromString(DEFAULT_TAG_INPUT)));
  event.parameters.push(new ethereum.EventParam("displayVersion", ethereum.Value.fromString(DEFAULT_TAG_DISPLAY)));
  event.parameters.push(new ethereum.EventParam("machineName", ethereum.Value.fromString(DEFAULT_TAG_MACHINE_NAME)));
  event.parameters.push(new ethereum.EventParam("creator", ethereum.Value.fromAddress(CREATOR_ADDRESS)));
  event.parameters.push(new ethereum.EventParam("channel", ethereum.Value.fromAddress(CHANNEL_ADDRESS)));
  event.parameters.push(
    new ethereum.EventParam("timestamp", ethereum.Value.fromUnsignedBigInt(DEFAULT_TAG_CREATED_AT)),
  );

  return event;
}

export function assertUserSponsorFields(
  userId: string,
  isSponsor: boolean,
  tagCreationsSponsored: GraphBigInt,
  taggingRecordsGasSponsored: GraphBigInt,
  taggingRecordsFeeSponsored: GraphBigInt,
  totalTaggingFeesSponsoredWei: GraphBigInt,
  totalGasSponsoredWei: GraphBigInt | null = null,
  gasSponsoredWeiAccuracy: string = "UNAVAILABLE",
): void {
  const user = User.load(userId);
  assert(changetype<i32>(user) !== 0, `Expected User ${userId} to exist`);

  const loadedUser = user as User;
  assert(
    loadedUser.isSponsor == isSponsor,
    `isSponsor for ${userId}: got ${loadedUser.isSponsor.toString()}, expected ${isSponsor.toString()}`,
  );
  assert(
    loadedUser.tagCreationsSponsored.equals(tagCreationsSponsored),
    `tagCreationsSponsored for ${userId}: got ${loadedUser.tagCreationsSponsored.toString()}, expected ${tagCreationsSponsored.toString()}`,
  );
  assert(
    loadedUser.taggingRecordsGasSponsored.equals(taggingRecordsGasSponsored),
    `taggingRecordsGasSponsored for ${userId}: got ${loadedUser.taggingRecordsGasSponsored.toString()}, expected ${taggingRecordsGasSponsored.toString()}`,
  );
  assert(
    loadedUser.taggingRecordsFeeSponsored.equals(taggingRecordsFeeSponsored),
    `taggingRecordsFeeSponsored for ${userId}: got ${loadedUser.taggingRecordsFeeSponsored.toString()}, expected ${taggingRecordsFeeSponsored.toString()}`,
  );
  assert(
    loadedUser.totalTaggingFeesSponsoredWei.equals(totalTaggingFeesSponsoredWei),
    `totalTaggingFeesSponsoredWei for ${userId}: got ${loadedUser.totalTaggingFeesSponsoredWei.toString()}, expected ${totalTaggingFeesSponsoredWei.toString()}`,
  );
  assert(
    loadedUser.gasSponsoredWeiAccuracy == gasSponsoredWeiAccuracy,
    `gasSponsoredWeiAccuracy for ${userId}: got ${loadedUser.gasSponsoredWeiAccuracy}, expected ${gasSponsoredWeiAccuracy}`,
  );

  if (totalGasSponsoredWei === null) {
    assert(changetype<i32>(loadedUser.totalGasSponsoredWei) === 0, `Expected totalGasSponsoredWei to be null for ${userId}`);
  } else {
    assert(changetype<i32>(loadedUser.totalGasSponsoredWei) !== 0, `Expected totalGasSponsoredWei to be set for ${userId}`);
    assert(
      (loadedUser.totalGasSponsoredWei as GraphBigInt).equals(totalGasSponsoredWei),
      `Unexpected totalGasSponsoredWei for ${userId}`,
    );
  }
}

// ── Shared test helpers (extracted from individual test files) ──────────

/** Creates a TaggingRecord via the full handler pipeline. */
export function createBaseRecord(): void {
  setupGlobalSettings();
  const createdEvent = mockTaggingRecordCreatedEvent();
  setupChannel(createdEvent);
  handleTaggingRecordCreated(createdEvent);
}

/**
 * Creates a TaggingRecord directly (avoiding ensureChannel contract calls)
 * for bulk creation scenarios or when a second record is needed.
 */
export function createRecordDirect(recordId: GraphBigInt, taggerAddress: Address, logIndex: i32): void {
  const event = mockTaggingRecordCreatedEvent(logIndex);
  event.parameters = new Array<ethereum.EventParam>();
  event.parameters.push(new ethereum.EventParam("taggingRecordId", ethereum.Value.fromUnsignedBigInt(recordId)));
  event.parameters.push(new ethereum.EventParam("tagIds", ethereum.Value.fromUnsignedBigIntArray(DEFAULT_TAG_IDS)));
  event.parameters.push(new ethereum.EventParam("targetId", ethereum.Value.fromUnsignedBigInt(DEFAULT_TARGET_ID)));
  event.parameters.push(new ethereum.EventParam("recordType", ethereum.Value.fromString("bookmark")));
  event.parameters.push(new ethereum.EventParam("channel", ethereum.Value.fromAddress(CHANNEL_ADDRESS)));
  event.parameters.push(new ethereum.EventParam("tagger", ethereum.Value.fromAddress(taggerAddress)));

  const tagCount = DEFAULT_TAG_IDS.length;
  const taggingFeeWei = DEFAULT_TAGGING_FEE.times(GraphBigInt.fromI32(tagCount));

  const gasSponsorUser = ensureUser(event.transaction.from, event);
  const feeSponsorUser = ensureUser(CHANNEL_ADDRESS, event);

  const taggingRecord = new TaggingRecord(recordId.toString());
  taggingRecord.txnHash = event.transaction.hash.toHexString();
  taggingRecord.tags = [DEFAULT_TAG_IDS[0].toString(), DEFAULT_TAG_IDS[1].toString(), DEFAULT_TAG_IDS[2].toString()];
  taggingRecord.target = DEFAULT_TARGET_ID.toString();
  taggingRecord.recordType = "bookmark";
  taggingRecord.channel = CHANNEL_ADDRESS.toHexString();
  taggingRecord.tagger = taggerAddress.toHexString();
  taggingRecord.taggerUser = ensureUser(taggerAddress, event).id;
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
    taggerAddress,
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
}

/** Builds a TaggingRecordUpdated event with custom action and tagIds. */
export function buildUpdatedEvent(action: i32, tagIds: GraphBigInt[], logIndex: i32 = 10): ethereum.Event {
  mockTagLookups(tagIds);
  mockETSTaggingRecordFromId(
    DEFAULT_TAGGING_RECORD_ID,
    tagIds,
    DEFAULT_TARGET_ID,
    DEFAULT_RECORD_TYPE,
    CHANNEL_ADDRESS,
    TAGGER_ADDRESS,
  );
  mockETSGetTaggingRecordAttributionMode(DEFAULT_TAGGING_RECORD_ID, 0);
  const event = mockTaggingRecordUpdatedEvent(logIndex);
  event.parameters = new Array<ethereum.EventParam>();
  event.parameters.push(
    new ethereum.EventParam("taggingRecordId", ethereum.Value.fromUnsignedBigInt(DEFAULT_TAGGING_RECORD_ID)),
  );
  event.parameters.push(new ethereum.EventParam("action", ethereum.Value.fromI32(action)));
  event.parameters.push(new ethereum.EventParam("tagIds", ethereum.Value.fromUnsignedBigIntArray(tagIds)));
  return event;
}

/** Builds a TaggerSelfModified event with custom action and logIndex. */
export function buildCorrectionEvent(action: i32, logIndex: i32 = 20): ethereum.Event {
  const event = mockTaggerSelfModifiedEvent(logIndex);
  event.parameters = new Array<ethereum.EventParam>();
  event.parameters.push(
    new ethereum.EventParam("taggingRecordId", ethereum.Value.fromUnsignedBigInt(DEFAULT_TAGGING_RECORD_ID)),
  );
  event.parameters.push(new ethereum.EventParam("tagger", ethereum.Value.fromAddress(TAGGER_ADDRESS)));
  event.parameters.push(new ethereum.EventParam("action", ethereum.Value.fromI32(action)));
  return event;
}

export function assertOperationFields(
  operationId: Bytes,
  taggingRecordId: string,
  action: string,
  taggerUserId: string,
  gasSponsorUserId: string,
  feeSponsorUserId: string | null,
  taggingFeeWei: GraphBigInt,
  newTagCount: GraphBigInt,
  removedTagCount: GraphBigInt,
  attributionSource: string,
  event: ethereum.Event,
  correctsOperationId: Bytes | null = null,
): void {
  const operation = TaggingRecordOperation.load(operationId);
  assert(changetype<i32>(operation) !== 0, `Expected TaggingRecordOperation ${operationId.toHexString()} to exist`);

  const opId = operationId.toHexString();
  const loadedOperation = operation as TaggingRecordOperation;
  assert(
    loadedOperation.taggingRecord == taggingRecordId,
    `${opId} taggingRecord: got ${loadedOperation.taggingRecord}, expected ${taggingRecordId}`,
  );
  assert(loadedOperation.action == action, `${opId} action: got ${loadedOperation.action}, expected ${action}`);
  assert(
    loadedOperation.blockNumber.equals(event.block.number),
    `${opId} blockNumber: got ${loadedOperation.blockNumber.toString()}, expected ${event.block.number.toString()}`,
  );
  assert(
    loadedOperation.timestamp.equals(event.block.timestamp),
    `${opId} timestamp: got ${loadedOperation.timestamp.toString()}, expected ${event.block.timestamp.toString()}`,
  );
  assert(
    loadedOperation.transactionHash.toHexString() == event.transaction.hash.toHexString(),
    `${opId} transactionHash: got ${loadedOperation.transactionHash.toHexString()}, expected ${event.transaction.hash.toHexString()}`,
  );
  assert(
    loadedOperation.taggerUser == taggerUserId,
    `${opId} taggerUser: got ${loadedOperation.taggerUser}, expected ${taggerUserId}`,
  );
  assert(
    loadedOperation.gasSponsorUser == gasSponsorUserId,
    `${opId} gasSponsorUser: got ${loadedOperation.gasSponsorUser}, expected ${gasSponsorUserId}`,
  );
  assert(
    loadedOperation.taggingFeeWei.equals(taggingFeeWei),
    `${opId} taggingFeeWei: got ${loadedOperation.taggingFeeWei.toString()}, expected ${taggingFeeWei.toString()}`,
  );
  assert(
    loadedOperation.newTagCount.equals(newTagCount),
    `${opId} newTagCount: got ${loadedOperation.newTagCount.toString()}, expected ${newTagCount.toString()}`,
  );
  assert(
    loadedOperation.removedTagCount.equals(removedTagCount),
    `${opId} removedTagCount: got ${loadedOperation.removedTagCount.toString()}, expected ${removedTagCount.toString()}`,
  );
  assert(
    loadedOperation.attributionSource == attributionSource,
    `${opId} attributionSource: got ${loadedOperation.attributionSource}, expected ${attributionSource}`,
  );

  if (feeSponsorUserId === null) {
    assert(changetype<i32>(loadedOperation.feeSponsorUser) === 0, `${opId} feeSponsorUser should be null`);
  } else {
    assert(loadedOperation.feeSponsorUser == feeSponsorUserId, `${opId} feeSponsorUser should match expected value`);
  }

  if (correctsOperationId === null) {
    assert(changetype<i32>(loadedOperation.correctsOperationId) === 0, "Expected correctsOperationId to be null");
  } else {
    assert(changetype<i32>(loadedOperation.correctsOperationId) !== 0, "Expected correctsOperationId to be set");
    assert(
      (loadedOperation.correctsOperationId as Bytes).toHexString() == correctsOperationId.toHexString(),
      "Unexpected correctsOperationId",
    );
  }
}
