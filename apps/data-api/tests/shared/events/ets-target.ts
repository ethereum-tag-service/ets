import { Address, Bytes, BigInt as GraphBigInt, ethereum } from "@graphprotocol/graph-ts";
import {
  AccessControlsSet,
  ETSCoreSet,
  Initialized,
  TargetCreated,
  TargetDataObserved,
} from "../../../src/generated/ETSTarget/ETSTarget";
import { buildBaseEvent } from "../event-base";
import {
  ADMIN_ADDRESS,
  CHANNEL_ADDRESS,
  CREATE_TX_HASH,
  CREATOR_ADDRESS,
  DEFAULT_TARGET_DATA,
  DEFAULT_TARGET_DATA_HASH,
  DEFAULT_TARGET_DATA_VERSION,
  DEFAULT_TARGET_ID,
  DEFAULT_TARGET_URI,
  ETS_ACCESS_CONTROLS_ADDRESS,
  ETS_ADDRESS,
  ETS_TARGET_ADDRESS,
  TAGGER_ADDRESS,
  UPDATE_TX_HASH,
} from "../fixtures";

export function mockETSTargetInitializedEvent(version: i32 = 1, logIndex: i32 = 1): Initialized {
  const event = changetype<Initialized>(buildBaseEvent(ETS_TARGET_ADDRESS, ADMIN_ADDRESS, CREATE_TX_HASH, logIndex));
  event.parameters = new Array<ethereum.EventParam>();
  event.parameters.push(new ethereum.EventParam("version", ethereum.Value.fromI32(version)));
  return event;
}

export function mockETSTargetAccessControlsSetEvent(logIndex: i32 = 1): AccessControlsSet {
  const event = changetype<AccessControlsSet>(
    buildBaseEvent(ETS_TARGET_ADDRESS, ADMIN_ADDRESS, UPDATE_TX_HASH, logIndex),
  );
  event.parameters = new Array<ethereum.EventParam>();
  event.parameters.push(
    new ethereum.EventParam("newAccessControls", ethereum.Value.fromAddress(ETS_ACCESS_CONTROLS_ADDRESS)),
  );
  return event;
}

export function mockETSTargetCoreSetEvent(ets: Address = ETS_ADDRESS, logIndex: i32 = 1): ETSCoreSet {
  const event = changetype<ETSCoreSet>(buildBaseEvent(ETS_TARGET_ADDRESS, ADMIN_ADDRESS, UPDATE_TX_HASH, logIndex));
  event.parameters = new Array<ethereum.EventParam>();
  event.parameters.push(new ethereum.EventParam("ets", ethereum.Value.fromAddress(ets)));
  return event;
}

export function mockTargetCreatedEvent(
  logIndex: i32 = 1,
  targetId: GraphBigInt = DEFAULT_TARGET_ID,
  targetURI: string = DEFAULT_TARGET_URI,
  createdBy: Address = CREATOR_ADDRESS,
): TargetCreated {
  const event = changetype<TargetCreated>(buildBaseEvent(ETS_TARGET_ADDRESS, createdBy, CREATE_TX_HASH, logIndex));
  event.parameters = new Array<ethereum.EventParam>();
  event.parameters.push(new ethereum.EventParam("targetId", ethereum.Value.fromUnsignedBigInt(targetId)));
  event.parameters.push(new ethereum.EventParam("targetURI", ethereum.Value.fromString(targetURI)));
  event.parameters.push(new ethereum.EventParam("createdBy", ethereum.Value.fromAddress(createdBy)));
  return event;
}

/**
 * Builds a TargetDataObserved event (spec §5.1). Defaults carry the pinned
 * ADR-002 generic-web fixture bytes with a SELF-resolved attribution.
 */
export function mockTargetDataObservedEvent(
  logIndex: i32 = 1,
  targetId: GraphBigInt = DEFAULT_TARGET_ID,
  tagger: Address = TAGGER_ADDRESS,
  channel: Address = CHANNEL_ADDRESS,
  attributionMode: i32 = 2, // SELF
  targetDataVersion: i32 = DEFAULT_TARGET_DATA_VERSION,
  targetDataHash: Bytes = DEFAULT_TARGET_DATA_HASH,
  targetData: Bytes = DEFAULT_TARGET_DATA,
  txHash: Bytes = UPDATE_TX_HASH,
): TargetDataObserved {
  const event = changetype<TargetDataObserved>(buildBaseEvent(ETS_TARGET_ADDRESS, tagger, txHash, logIndex));
  event.parameters = new Array<ethereum.EventParam>();
  event.parameters.push(new ethereum.EventParam("targetId", ethereum.Value.fromUnsignedBigInt(targetId)));
  event.parameters.push(new ethereum.EventParam("tagger", ethereum.Value.fromAddress(tagger)));
  event.parameters.push(new ethereum.EventParam("channel", ethereum.Value.fromAddress(channel)));
  event.parameters.push(new ethereum.EventParam("attributionMode", ethereum.Value.fromI32(attributionMode)));
  event.parameters.push(new ethereum.EventParam("targetDataVersion", ethereum.Value.fromI32(targetDataVersion)));
  event.parameters.push(new ethereum.EventParam("targetDataHash", ethereum.Value.fromFixedBytes(targetDataHash)));
  event.parameters.push(new ethereum.EventParam("targetData", ethereum.Value.fromBytes(targetData)));
  return event;
}
