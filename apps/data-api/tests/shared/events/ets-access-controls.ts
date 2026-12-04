import { Address, Bytes, ethereum } from "@graphprotocol/graph-ts";
import {
  ChannelAdded,
  ChannelLockToggled,
  Initialized,
  PlatformSet,
  ReleaseAddressesEmitted,
  RoleGranted,
  RoleRevoked,
} from "../../../src/generated/ETSAccessControls/ETSAccessControls";
import { buildBaseEvent } from "../event-base";
import {
  ADMIN_ADDRESS,
  CHANNEL_ADDRESS,
  CHANNEL_OWNER_ADDRESS,
  CREATE_TX_HASH,
  DEFAULT_CHANNEL_NAME,
  ETS_ACCESS_CONTROLS_ADDRESS,
  ETS_ADDRESS,
  ETS_TARGET_ADDRESS,
  ETS_TOKEN_ADDRESS,
  UPDATE_TX_HASH,
  WETH_ADDRESS,
} from "../fixtures";

export function mockAccessControlsInitializedEvent(version: i32 = 1, logIndex: i32 = 1): Initialized {
  const event = changetype<Initialized>(
    buildBaseEvent(ETS_ACCESS_CONTROLS_ADDRESS, ADMIN_ADDRESS, CREATE_TX_HASH, logIndex),
  );
  event.parameters = new Array<ethereum.EventParam>();
  event.parameters.push(new ethereum.EventParam("version", ethereum.Value.fromI32(version)));
  return event;
}

export function mockPlatformSetEvent(platform: Address, logIndex: i32 = 1): PlatformSet {
  const event = changetype<PlatformSet>(
    buildBaseEvent(ETS_ACCESS_CONTROLS_ADDRESS, ADMIN_ADDRESS, CREATE_TX_HASH, logIndex),
  );
  event.parameters = new Array<ethereum.EventParam>();
  event.parameters.push(new ethereum.EventParam("newAddress", ethereum.Value.fromAddress(platform)));
  return event;
}

export function mockChannelAddedEvent(
  channel: Address = CHANNEL_ADDRESS,
  name: string = DEFAULT_CHANNEL_NAME,
  owner: Address = CHANNEL_OWNER_ADDRESS,
  creator: Address = ADMIN_ADDRESS,
  logIndex: i32 = 1,
): ChannelAdded {
  const event = changetype<ChannelAdded>(
    buildBaseEvent(ETS_ACCESS_CONTROLS_ADDRESS, ADMIN_ADDRESS, CREATE_TX_HASH, logIndex),
  );
  event.parameters = new Array<ethereum.EventParam>();
  event.parameters.push(new ethereum.EventParam("channel", ethereum.Value.fromAddress(channel)));
  event.parameters.push(new ethereum.EventParam("name", ethereum.Value.fromString(name)));
  event.parameters.push(new ethereum.EventParam("owner", ethereum.Value.fromAddress(owner)));
  event.parameters.push(new ethereum.EventParam("creator", ethereum.Value.fromAddress(creator)));
  return event;
}

export function mockChannelLockToggledEvent(channel: Address = CHANNEL_ADDRESS, logIndex: i32 = 1): ChannelLockToggled {
  const event = changetype<ChannelLockToggled>(
    buildBaseEvent(ETS_ACCESS_CONTROLS_ADDRESS, ADMIN_ADDRESS, UPDATE_TX_HASH, logIndex),
  );
  event.parameters = new Array<ethereum.EventParam>();
  event.parameters.push(new ethereum.EventParam("channel", ethereum.Value.fromAddress(channel)));
  return event;
}

export function mockRoleGrantedEvent(
  role: Bytes,
  account: Address = ADMIN_ADDRESS,
  sender: Address = ADMIN_ADDRESS,
  logIndex: i32 = 1,
): RoleGranted {
  const event = changetype<RoleGranted>(
    buildBaseEvent(ETS_ACCESS_CONTROLS_ADDRESS, ADMIN_ADDRESS, UPDATE_TX_HASH, logIndex),
  );
  event.parameters = new Array<ethereum.EventParam>();
  event.parameters.push(new ethereum.EventParam("role", ethereum.Value.fromFixedBytes(role)));
  event.parameters.push(new ethereum.EventParam("account", ethereum.Value.fromAddress(account)));
  event.parameters.push(new ethereum.EventParam("sender", ethereum.Value.fromAddress(sender)));
  return event;
}

export function mockRoleRevokedEvent(
  role: Bytes,
  account: Address = ADMIN_ADDRESS,
  sender: Address = ADMIN_ADDRESS,
  logIndex: i32 = 1,
): RoleRevoked {
  const event = changetype<RoleRevoked>(
    buildBaseEvent(ETS_ACCESS_CONTROLS_ADDRESS, ADMIN_ADDRESS, UPDATE_TX_HASH, logIndex),
  );
  event.parameters = new Array<ethereum.EventParam>();
  event.parameters.push(new ethereum.EventParam("role", ethereum.Value.fromFixedBytes(role)));
  event.parameters.push(new ethereum.EventParam("account", ethereum.Value.fromAddress(account)));
  event.parameters.push(new ethereum.EventParam("sender", ethereum.Value.fromAddress(sender)));
  return event;
}

export function mockReleaseAddressesEmittedEvent(logIndex: i32 = 1): ReleaseAddressesEmitted {
  const event = changetype<ReleaseAddressesEmitted>(
    buildBaseEvent(ETS_ACCESS_CONTROLS_ADDRESS, ADMIN_ADDRESS, UPDATE_TX_HASH, logIndex),
  );
  event.parameters = new Array<ethereum.EventParam>();
  event.parameters.push(new ethereum.EventParam("ets", ethereum.Value.fromAddress(ETS_ADDRESS)));
  event.parameters.push(
    new ethereum.EventParam("etsAccessControls", ethereum.Value.fromAddress(ETS_ACCESS_CONTROLS_ADDRESS)),
  );
  event.parameters.push(new ethereum.EventParam("etsToken", ethereum.Value.fromAddress(ETS_TOKEN_ADDRESS)));
  event.parameters.push(new ethereum.EventParam("etsTarget", ethereum.Value.fromAddress(ETS_TARGET_ADDRESS)));
  event.parameters.push(new ethereum.EventParam("weth", ethereum.Value.fromAddress(WETH_ADDRESS)));
  return event;
}
