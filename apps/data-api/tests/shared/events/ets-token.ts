import { Address, BigInt as GraphBigInt, ethereum } from "@graphprotocol/graph-ts";
import {
  AccessControlsSet,
  ETSCoreSet,
  Initialized,
  TagCoinDeployed,
  TagCoinMinted,
  TagCreated,
  TagMaxStringLengthSet,
  TagMinStringLengthSet,
  Upgraded,
} from "../../../src/generated/ETSToken/ETSToken";
import { buildBaseEvent } from "../event-base";
import {
  ADMIN_ADDRESS,
  CHANNEL_ADDRESS,
  CREATE_TX_HASH,
  CREATOR_ADDRESS,
  DEFAULT_TAG_CREATED_AT,
  DEFAULT_TAG_DISPLAY,
  DEFAULT_TAG_ID,
  DEFAULT_TAG_INPUT,
  DEFAULT_TAG_MACHINE_NAME,
  ETS_ACCESS_CONTROLS_ADDRESS,
  ETS_ADDRESS,
  ETS_TOKEN_ADDRESS,
  RELAYER_ADDRESS,
  TAG_COIN_ADDRESS,
  TAG_COIN_DEPLOY_TX_HASH,
  TAG_COIN_MINT_TX_HASH,
  TAG_CREATE_TX_HASH,
  UPDATE_TX_HASH,
} from "../fixtures";

export function mockETSTokenInitializedEvent(version: i32 = 1, logIndex: i32 = 1): Initialized {
  const event = changetype<Initialized>(buildBaseEvent(ETS_TOKEN_ADDRESS, ADMIN_ADDRESS, CREATE_TX_HASH, logIndex));
  event.parameters = new Array<ethereum.EventParam>();
  event.parameters.push(new ethereum.EventParam("version", ethereum.Value.fromI32(version)));
  return event;
}

export function mockTagMaxStringLengthSetEvent(length: GraphBigInt, logIndex: i32 = 1): TagMaxStringLengthSet {
  const event = changetype<TagMaxStringLengthSet>(
    buildBaseEvent(ETS_TOKEN_ADDRESS, ADMIN_ADDRESS, UPDATE_TX_HASH, logIndex),
  );
  event.parameters = new Array<ethereum.EventParam>();
  event.parameters.push(new ethereum.EventParam("maxStringLength", ethereum.Value.fromUnsignedBigInt(length)));
  return event;
}

export function mockTagMinStringLengthSetEvent(length: GraphBigInt, logIndex: i32 = 1): TagMinStringLengthSet {
  const event = changetype<TagMinStringLengthSet>(
    buildBaseEvent(ETS_TOKEN_ADDRESS, ADMIN_ADDRESS, UPDATE_TX_HASH, logIndex),
  );
  event.parameters = new Array<ethereum.EventParam>();
  event.parameters.push(new ethereum.EventParam("minStringLength", ethereum.Value.fromUnsignedBigInt(length)));
  return event;
}

export function mockETSCoreSetEvent(logIndex: i32 = 1): ETSCoreSet {
  const event = changetype<ETSCoreSet>(buildBaseEvent(ETS_TOKEN_ADDRESS, ADMIN_ADDRESS, UPDATE_TX_HASH, logIndex));
  event.parameters = new Array<ethereum.EventParam>();
  event.parameters.push(new ethereum.EventParam("newETSCore", ethereum.Value.fromAddress(ETS_ADDRESS)));
  return event;
}

export function mockETSTokenAccessControlsSetEvent(logIndex: i32 = 1): AccessControlsSet {
  const event = changetype<AccessControlsSet>(
    buildBaseEvent(ETS_TOKEN_ADDRESS, ADMIN_ADDRESS, UPDATE_TX_HASH, logIndex),
  );
  event.parameters = new Array<ethereum.EventParam>();
  event.parameters.push(
    new ethereum.EventParam("newAccessControls", ethereum.Value.fromAddress(ETS_ACCESS_CONTROLS_ADDRESS)),
  );
  return event;
}

export function mockETSTokenUpgradedEvent(logIndex: i32 = 1, implementation: Address = ETS_TOKEN_ADDRESS): Upgraded {
  const event = changetype<Upgraded>(buildBaseEvent(ETS_TOKEN_ADDRESS, ADMIN_ADDRESS, UPDATE_TX_HASH, logIndex));
  event.parameters = new Array<ethereum.EventParam>();
  event.parameters.push(new ethereum.EventParam("implementation", ethereum.Value.fromAddress(implementation)));
  return event;
}

export function mockTagCreatedEvent(
  logIndex: i32 = 1,
  tagId: GraphBigInt = DEFAULT_TAG_ID,
  creator: Address = CREATOR_ADDRESS,
  channel: Address = CHANNEL_ADDRESS,
): TagCreated {
  const event = changetype<TagCreated>(buildBaseEvent(ETS_TOKEN_ADDRESS, creator, TAG_CREATE_TX_HASH, logIndex));
  event.parameters = new Array<ethereum.EventParam>();
  event.parameters.push(new ethereum.EventParam("tagId", ethereum.Value.fromUnsignedBigInt(tagId)));
  event.parameters.push(new ethereum.EventParam("originalInput", ethereum.Value.fromString(DEFAULT_TAG_INPUT)));
  event.parameters.push(new ethereum.EventParam("displayVersion", ethereum.Value.fromString(DEFAULT_TAG_DISPLAY)));
  event.parameters.push(new ethereum.EventParam("machineName", ethereum.Value.fromString(DEFAULT_TAG_MACHINE_NAME)));
  event.parameters.push(new ethereum.EventParam("creator", ethereum.Value.fromAddress(creator)));
  event.parameters.push(new ethereum.EventParam("channel", ethereum.Value.fromAddress(channel)));
  event.parameters.push(
    new ethereum.EventParam("timestamp", ethereum.Value.fromUnsignedBigInt(DEFAULT_TAG_CREATED_AT)),
  );
  return event;
}

export function mockTagCoinDeployedEvent(
  logIndex: i32 = 1,
  tagId: GraphBigInt = DEFAULT_TAG_ID,
  coinAddress: Address = TAG_COIN_ADDRESS,
): TagCoinDeployed {
  const event = changetype<TagCoinDeployed>(
    buildBaseEvent(ETS_TOKEN_ADDRESS, CREATOR_ADDRESS, TAG_COIN_DEPLOY_TX_HASH, logIndex),
  );
  event.parameters = new Array<ethereum.EventParam>();
  event.parameters.push(new ethereum.EventParam("tagId", ethereum.Value.fromUnsignedBigInt(tagId)));
  event.parameters.push(new ethereum.EventParam("coinAddress", ethereum.Value.fromAddress(coinAddress)));
  return event;
}

export function mockTagCoinMintedEvent(
  logIndex: i32 = 1,
  tagId: GraphBigInt = DEFAULT_TAG_ID,
  coinAddress: Address = TAG_COIN_ADDRESS,
  minter: Address = RELAYER_ADDRESS,
  creator: Address = CREATOR_ADDRESS,
  mintChannel: Address = CHANNEL_ADDRESS,
): TagCoinMinted {
  const event = changetype<TagCoinMinted>(
    buildBaseEvent(ETS_TOKEN_ADDRESS, minter, TAG_COIN_MINT_TX_HASH, logIndex),
  );
  event.parameters = new Array<ethereum.EventParam>();
  event.parameters.push(new ethereum.EventParam("tagId", ethereum.Value.fromUnsignedBigInt(tagId)));
  event.parameters.push(new ethereum.EventParam("coinAddress", ethereum.Value.fromAddress(coinAddress)));
  event.parameters.push(new ethereum.EventParam("minter", ethereum.Value.fromAddress(minter)));
  event.parameters.push(new ethereum.EventParam("creator", ethereum.Value.fromAddress(creator)));
  event.parameters.push(new ethereum.EventParam("mintChannel", ethereum.Value.fromAddress(mintChannel)));
  return event;
}
