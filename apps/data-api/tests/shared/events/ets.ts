import { Address, BigInt as GraphBigInt, ethereum } from "@graphprotocol/graph-ts";
import {
  AccessControlsSet,
  FundsWithdrawn,
  Initialized,
  TaggerSelfModified,
  TaggingFeeSet,
  TaggingRecordCreated,
  TaggingRecordUpdated,
  TargetDataFeeAccrued,
  TargetDataFeeSet,
} from "../../../src/generated/ETS/ETS";
import { buildBaseEvent } from "../event-base";
import {
  ADMIN_ADDRESS,
  CHANNEL_ADDRESS,
  CHANNEL_OWNER_ADDRESS,
  CORRECTION_TX_HASH,
  CREATE_TX_HASH,
  DEFAULT_RECORD_TYPE,
  DEFAULT_TAGGING_FEE,
  DEFAULT_TAGGING_RECORD_ID,
  DEFAULT_TAG_IDS,
  DEFAULT_TARGET_ID,
  ETS_ACCESS_CONTROLS_ADDRESS,
  ETS_ADDRESS,
  PLATFORM_ADDRESS,
  TAGGER_ADDRESS,
  UPDATE_TX_HASH,
} from "../fixtures";

export function mockETSInitializedEvent(version: i32 = 1, logIndex: i32 = 1): Initialized {
  const event = changetype<Initialized>(buildBaseEvent(ETS_ADDRESS, ADMIN_ADDRESS, CREATE_TX_HASH, logIndex));
  event.parameters = new Array<ethereum.EventParam>();
  event.parameters.push(new ethereum.EventParam("version", ethereum.Value.fromI32(version)));
  return event;
}

export function mockETSTaggingFeeSetEvent(
  taggingFee: GraphBigInt = DEFAULT_TAGGING_FEE,
  logIndex: i32 = 1,
): TaggingFeeSet {
  const event = changetype<TaggingFeeSet>(buildBaseEvent(ETS_ADDRESS, ADMIN_ADDRESS, UPDATE_TX_HASH, logIndex));
  event.parameters = new Array<ethereum.EventParam>();
  event.parameters.push(new ethereum.EventParam("newTaggingFee", ethereum.Value.fromUnsignedBigInt(taggingFee)));
  return event;
}

export function mockETSTargetDataFeeSetEvent(targetDataFee: GraphBigInt, logIndex: i32 = 1): TargetDataFeeSet {
  const event = changetype<TargetDataFeeSet>(buildBaseEvent(ETS_ADDRESS, ADMIN_ADDRESS, UPDATE_TX_HASH, logIndex));
  event.parameters = new Array<ethereum.EventParam>();
  event.parameters.push(new ethereum.EventParam("newTargetDataFee", ethereum.Value.fromUnsignedBigInt(targetDataFee)));
  return event;
}

export function mockTargetDataFeeAccruedEvent(amount: GraphBigInt, logIndex: i32 = 1): TargetDataFeeAccrued {
  const event = changetype<TargetDataFeeAccrued>(
    buildBaseEvent(ETS_ADDRESS, CHANNEL_OWNER_ADDRESS, UPDATE_TX_HASH, logIndex),
  );
  event.parameters = new Array<ethereum.EventParam>();
  event.parameters.push(new ethereum.EventParam("treasury", ethereum.Value.fromAddress(PLATFORM_ADDRESS)));
  event.parameters.push(new ethereum.EventParam("channel", ethereum.Value.fromAddress(CHANNEL_ADDRESS)));
  event.parameters.push(new ethereum.EventParam("tagger", ethereum.Value.fromAddress(TAGGER_ADDRESS)));
  event.parameters.push(new ethereum.EventParam("amount", ethereum.Value.fromUnsignedBigInt(amount)));
  return event;
}

export function mockTaggingRecordCreatedEvent(
  logIndex: i32 = 1,
  tagIds: GraphBigInt[] = DEFAULT_TAG_IDS,
): TaggingRecordCreated {
  const event = changetype<TaggingRecordCreated>(
    buildBaseEvent(ETS_ADDRESS, CHANNEL_OWNER_ADDRESS, CREATE_TX_HASH, logIndex),
  );
  event.parameters = new Array<ethereum.EventParam>();
  event.parameters.push(
    new ethereum.EventParam("taggingRecordId", ethereum.Value.fromUnsignedBigInt(DEFAULT_TAGGING_RECORD_ID)),
  );
  event.parameters.push(new ethereum.EventParam("tagIds", ethereum.Value.fromUnsignedBigIntArray(tagIds)));
  event.parameters.push(new ethereum.EventParam("targetId", ethereum.Value.fromUnsignedBigInt(DEFAULT_TARGET_ID)));
  event.parameters.push(new ethereum.EventParam("recordType", ethereum.Value.fromString(DEFAULT_RECORD_TYPE)));
  event.parameters.push(new ethereum.EventParam("channel", ethereum.Value.fromAddress(CHANNEL_ADDRESS)));
  event.parameters.push(new ethereum.EventParam("tagger", ethereum.Value.fromAddress(TAGGER_ADDRESS)));
  return event;
}

export function mockTaggingRecordUpdatedEvent(logIndex: i32 = 1): TaggingRecordUpdated {
  const event = changetype<TaggingRecordUpdated>(
    buildBaseEvent(ETS_ADDRESS, CHANNEL_OWNER_ADDRESS, UPDATE_TX_HASH, logIndex),
  );
  event.parameters = new Array<ethereum.EventParam>();
  event.parameters.push(
    new ethereum.EventParam("taggingRecordId", ethereum.Value.fromUnsignedBigInt(DEFAULT_TAGGING_RECORD_ID)),
  );
  event.parameters.push(new ethereum.EventParam("action", ethereum.Value.fromI32(0)));
  event.parameters.push(new ethereum.EventParam("tagIds", ethereum.Value.fromUnsignedBigIntArray(DEFAULT_TAG_IDS)));
  return event;
}

export function mockTaggerSelfModifiedEvent(logIndex: i32 = 1): TaggerSelfModified {
  const event = changetype<TaggerSelfModified>(
    buildBaseEvent(ETS_ADDRESS, TAGGER_ADDRESS, CORRECTION_TX_HASH, logIndex),
  );
  event.parameters = new Array<ethereum.EventParam>();
  event.parameters.push(
    new ethereum.EventParam("taggingRecordId", ethereum.Value.fromUnsignedBigInt(DEFAULT_TAGGING_RECORD_ID)),
  );
  event.parameters.push(new ethereum.EventParam("tagger", ethereum.Value.fromAddress(TAGGER_ADDRESS)));
  event.parameters.push(new ethereum.EventParam("action", ethereum.Value.fromI32(0)));
  return event;
}

export function mockFundsWithdrawnEvent(
  to: Address = PLATFORM_ADDRESS,
  amount: GraphBigInt = DEFAULT_TAGGING_FEE,
  logIndex: i32 = 1,
): FundsWithdrawn {
  const event = changetype<FundsWithdrawn>(buildBaseEvent(ETS_ADDRESS, PLATFORM_ADDRESS, UPDATE_TX_HASH, logIndex));
  event.parameters = new Array<ethereum.EventParam>();
  event.parameters.push(new ethereum.EventParam("to", ethereum.Value.fromAddress(to)));
  event.parameters.push(new ethereum.EventParam("amount", ethereum.Value.fromUnsignedBigInt(amount)));
  return event;
}

export function mockETSAccessControlsSetEvent(logIndex: i32 = 1): AccessControlsSet {
  const event = changetype<AccessControlsSet>(buildBaseEvent(ETS_ADDRESS, ADMIN_ADDRESS, UPDATE_TX_HASH, logIndex));
  event.parameters = new Array<ethereum.EventParam>();
  event.parameters.push(
    new ethereum.EventParam("newAccessControls", ethereum.Value.fromAddress(ETS_ACCESS_CONTROLS_ADDRESS)),
  );
  return event;
}
