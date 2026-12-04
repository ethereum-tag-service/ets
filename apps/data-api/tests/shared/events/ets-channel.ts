import { Address, ethereum } from "@graphprotocol/graph-ts";
import {
  ChannelOwnerChanged,
  ChannelPauseToggledByOwner,
  ChannelProfileSet,
  OwnershipTransferred,
  Paused,
  Unpaused,
} from "../../../src/generated/templates/ETSChannel/ETSChannel";
import { buildBaseEvent } from "../event-base";
import { CHANNEL_ADDRESS, CHANNEL_OWNER_ADDRESS, RELAYER_ADDRESS, UPDATE_TX_HASH } from "../fixtures";

export function mockETSChannelOwnerChangedEvent(
  channelAddress: Address = CHANNEL_ADDRESS,
  logIndex: i32 = 1,
): ChannelOwnerChanged {
  const event = changetype<ChannelOwnerChanged>(
    buildBaseEvent(channelAddress, CHANNEL_OWNER_ADDRESS, UPDATE_TX_HASH, logIndex),
  );
  event.parameters = new Array<ethereum.EventParam>();
  event.parameters.push(new ethereum.EventParam("channelAddress", ethereum.Value.fromAddress(channelAddress)));
  return event;
}

export function mockETSChannelPauseToggledByOwnerEvent(
  channelAddress: Address = CHANNEL_ADDRESS,
  logIndex: i32 = 1,
): ChannelPauseToggledByOwner {
  const event = changetype<ChannelPauseToggledByOwner>(
    buildBaseEvent(channelAddress, CHANNEL_OWNER_ADDRESS, UPDATE_TX_HASH, logIndex),
  );
  event.parameters = new Array<ethereum.EventParam>();
  event.parameters.push(new ethereum.EventParam("channelAddress", ethereum.Value.fromAddress(channelAddress)));
  return event;
}

export function mockETSChannelProfileSetEvent(
  channelUrl: string,
  channelDescription: string,
  channelAddress: Address = CHANNEL_ADDRESS,
  logIndex: i32 = 1,
): ChannelProfileSet {
  const event = changetype<ChannelProfileSet>(
    buildBaseEvent(channelAddress, CHANNEL_OWNER_ADDRESS, UPDATE_TX_HASH, logIndex),
  );
  event.parameters = new Array<ethereum.EventParam>();
  event.parameters.push(new ethereum.EventParam("channelUrl", ethereum.Value.fromString(channelUrl)));
  event.parameters.push(new ethereum.EventParam("channelDescription", ethereum.Value.fromString(channelDescription)));
  return event;
}

export function mockETSOwnershipTransferredEvent(
  previousOwner: Address = CHANNEL_OWNER_ADDRESS,
  newOwner: Address = RELAYER_ADDRESS,
  logIndex: i32 = 1,
  channelAddress: Address = CHANNEL_ADDRESS,
): OwnershipTransferred {
  const event = changetype<OwnershipTransferred>(
    buildBaseEvent(channelAddress, previousOwner, UPDATE_TX_HASH, logIndex),
  );
  event.parameters = new Array<ethereum.EventParam>();
  event.parameters.push(new ethereum.EventParam("previousOwner", ethereum.Value.fromAddress(previousOwner)));
  event.parameters.push(new ethereum.EventParam("newOwner", ethereum.Value.fromAddress(newOwner)));
  return event;
}

export function mockETSPausedEvent(
  account: Address = CHANNEL_OWNER_ADDRESS,
  logIndex: i32 = 1,
  channelAddress: Address = CHANNEL_ADDRESS,
): Paused {
  const event = changetype<Paused>(buildBaseEvent(channelAddress, account, UPDATE_TX_HASH, logIndex));
  event.parameters = new Array<ethereum.EventParam>();
  event.parameters.push(new ethereum.EventParam("account", ethereum.Value.fromAddress(account)));
  return event;
}

export function mockETSUnpausedEvent(
  account: Address = CHANNEL_OWNER_ADDRESS,
  logIndex: i32 = 1,
  channelAddress: Address = CHANNEL_ADDRESS,
): Unpaused {
  const event = changetype<Unpaused>(buildBaseEvent(channelAddress, account, UPDATE_TX_HASH, logIndex));
  event.parameters = new Array<ethereum.EventParam>();
  event.parameters.push(new ethereum.EventParam("account", ethereum.Value.fromAddress(account)));
  return event;
}
