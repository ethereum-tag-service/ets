import {Address,BigInt as GraphBigInt, ethereum } from "@graphprotocol/graph-ts";
import { createMockedFunction } from "matchstick-as/assembly/index";
import {
  CHANNEL_API_POLICY_ADDRESS,
  CHANNEL_ADDRESS,
  CHANNEL_OWNER_ADDRESS,
  CREATOR_ADDRESS,
  DEFAULT_CHANNEL_NAME,
  DEFAULT_RECORD_TYPE,
  DEFAULT_TAGGING_FEE,
  DEFAULT_TAGGING_RECORD_ID,
  DEFAULT_TAG_CREATED_AT,
  DEFAULT_TAG_DISPLAY,
  DEFAULT_TAG_ID,
  DEFAULT_TAG_IDS,
  DEFAULT_TAG_INPUT,
  DEFAULT_TAG_MACHINE_NAME,
  DEFAULT_TAG_MAX_LENGTH,
  DEFAULT_TAG_MIN_LENGTH,
  DEFAULT_TARGET_ID,
  DEFAULT_TARGET_URI,
  ETS_ACCESS_CONTROLS_ADDRESS,
  ETS_ADDRESS,
  ETS_TARGET_ADDRESS,
  ETS_TOKEN_ADDRESS,
  TAGGER_ADDRESS,
  TAG_COIN_ADDRESS,
} from "./fixtures";

function uint8Value(value: i32): ethereum.Value {
  return ethereum.Value.fromUnsignedBigInt(GraphBigInt.fromI32(value));
}

export function mockETSAccessControlsChannelName(
  channel: Address = CHANNEL_ADDRESS,
  name: string = DEFAULT_CHANNEL_NAME,
  reverts: bool = false,
): void {
  const mock = createMockedFunction(
    ETS_ACCESS_CONTROLS_ADDRESS,
    "channelContractToName",
    "channelContractToName(address):(string)",
  ).withArgs([ethereum.Value.fromAddress(channel)]);

  if (reverts) {
    mock.reverts();
    return;
  }

  mock.returns([ethereum.Value.fromString(name)]);
}

export function mockETSAccessControlsChannelAddressFromName(
  name: string = DEFAULT_CHANNEL_NAME,
  channel: Address = CHANNEL_ADDRESS,
  reverts: bool = false,
): void {
  const mock = createMockedFunction(
    ETS_ACCESS_CONTROLS_ADDRESS,
    "getChannelAddressFromName",
    "getChannelAddressFromName(string):(address)",
  ).withArgs([ethereum.Value.fromString(name)]);

  if (reverts) {
    mock.reverts();
    return;
  }

  mock.returns([ethereum.Value.fromAddress(channel)]);
}

export function mockETSAccessControlsChannelLocked(
  channel: Address = CHANNEL_ADDRESS,
  locked: bool = false,
  reverts: bool = false,
): void {
  const mock = createMockedFunction(
    ETS_ACCESS_CONTROLS_ADDRESS,
    "isChannelLocked",
    "isChannelLocked(address):(bool)",
  ).withArgs([ethereum.Value.fromAddress(channel)]);

  if (reverts) {
    mock.reverts();
    return;
  }

  mock.returns([ethereum.Value.fromBoolean(locked)]);
}

export function mockETSChannelOwner(
  channel: Address = CHANNEL_ADDRESS,
  owner: Address = CHANNEL_OWNER_ADDRESS,
  reverts: bool = false,
): void {
  const mock = createMockedFunction(channel, "getOwner", "getOwner():(address)");

  if (reverts) {
    mock.reverts();
    return;
  }

  mock.returns([ethereum.Value.fromAddress(owner)]);
}

export function mockETSChannelCreator(
  channel: Address = CHANNEL_ADDRESS,
  creator: Address = CREATOR_ADDRESS,
  reverts: bool = false,
): void {
  const mock = createMockedFunction(channel, "getCreator", "getCreator():(address)");

  if (reverts) {
    mock.reverts();
    return;
  }

  mock.returns([ethereum.Value.fromAddress(creator)]);
}

export function mockETSChannelPaused(
  channel: Address = CHANNEL_ADDRESS,
  paused: bool = false,
  reverts: bool = false,
): void {
  const mock = createMockedFunction(channel, "isPaused", "isPaused():(bool)");
  mockETSChannelApiPolicy(channel, Address.zero());

  if (reverts) {
    mock.reverts();
    return;
  }

  mock.returns([ethereum.Value.fromBoolean(paused)]);
}

export function mockETSChannelApiPolicy(
  channel: Address = CHANNEL_ADDRESS,
  policyAddress: Address = Address.zero(),
  reverts: bool = false,
): void {
  const mock = createMockedFunction(channel, "channelApiPolicy", "channelApiPolicy():(address)");

  if (reverts) {
    mock.reverts();
    return;
  }

  mock.returns([ethereum.Value.fromAddress(policyAddress)]);
}

/** Composite: mock all channel-related contract calls (name, locked, owner, creator, paused) */
export function setupChannelMocks(
  channel: Address = CHANNEL_ADDRESS,
  owner: Address = CHANNEL_OWNER_ADDRESS,
  creator: Address = CREATOR_ADDRESS,
): void {
  mockETSAccessControlsChannelName(channel);
  mockETSAccessControlsChannelLocked(channel);
  mockETSChannelOwner(channel, owner);
  mockETSChannelCreator(channel, creator);
  mockETSChannelPaused(channel);
  mockETSChannelApiPolicy(channel);
}

export function mockETSTaggingFee(fee: GraphBigInt = DEFAULT_TAGGING_FEE, reverts: bool = false): void {
  const mock = createMockedFunction(ETS_ADDRESS, "taggingFee", "taggingFee():(uint256)");

  if (reverts) {
    mock.reverts();
    return;
  }

  mock.returns([ethereum.Value.fromUnsignedBigInt(fee)]);
}

export function mockETSTaggingRecordFromId(
  taggingRecordId: GraphBigInt = DEFAULT_TAGGING_RECORD_ID,
  tagIds: GraphBigInt[] = DEFAULT_TAG_IDS,
  targetId: GraphBigInt = DEFAULT_TARGET_ID,
  recordType: string = DEFAULT_RECORD_TYPE,
  channel: Address = CHANNEL_ADDRESS,
  tagger: Address = TAGGER_ADDRESS,
  reverts: bool = false,
): void {
  const mock = createMockedFunction(
    ETS_ADDRESS,
    "getTaggingRecordFromId",
    "getTaggingRecordFromId(uint256):(uint256[],uint256,string,address,address)",
  ).withArgs([ethereum.Value.fromUnsignedBigInt(taggingRecordId)]);

  if (reverts) {
    mock.reverts();
    return;
  }

  mock.returns([
    ethereum.Value.fromUnsignedBigIntArray(tagIds),
    ethereum.Value.fromUnsignedBigInt(targetId),
    ethereum.Value.fromString(recordType),
    ethereum.Value.fromAddress(channel),
    ethereum.Value.fromAddress(tagger),
  ]);
}

export function mockETSGetTaggingRecordAttributionMode(
  taggingRecordId: GraphBigInt = DEFAULT_TAGGING_RECORD_ID,
  attributionMode: i32 = 0,
  reverts: bool = false,
): void {
  const mock = createMockedFunction(
    ETS_ADDRESS,
    "getTaggingRecordAttributionMode",
    "getTaggingRecordAttributionMode(uint256):(uint8)",
  ).withArgs([ethereum.Value.fromUnsignedBigInt(taggingRecordId)]);

  if (reverts) {
    mock.reverts();
    return;
  }

  mock.returns([uint8Value(attributionMode)]);
}

export function mockChannelApiPolicyState(
  channel: Address = CHANNEL_ADDRESS,
  policyAddress: Address = CHANNEL_API_POLICY_ADDRESS,
  apiEnabled: bool = false,
  routerEnabled: bool = false,
  sponsoredEnabled: bool = false,
  assertedAccepted: bool = false,
  delegatedAccepted: bool = false,
  selfAccepted: bool = false,
  policyRevision: GraphBigInt = GraphBigInt.fromI32(0),
  maxFeePerRequestWei: GraphBigInt = GraphBigInt.fromI32(0),
  spendCapPerWindowWei: GraphBigInt = GraphBigInt.fromI32(0),
  spendCapWindowSec: GraphBigInt = GraphBigInt.fromI32(0),
  maxRecordsPerRequest: GraphBigInt = GraphBigInt.fromI32(0),
  maxTagsPerRecord: GraphBigInt = GraphBigInt.fromI32(0),
  maxTagsPerRequest: GraphBigInt = GraphBigInt.fromI32(0),
): void {
  createMockedFunction(policyAddress, "apiEnabled", "apiEnabled(address):(bool)")
    .withArgs([ethereum.Value.fromAddress(channel)])
    .returns([ethereum.Value.fromBoolean(apiEnabled)]);

  createMockedFunction(policyAddress, "isFundingModeEnabled", "isFundingModeEnabled(address,uint8):(bool)")
    .withArgs([ethereum.Value.fromAddress(channel), uint8Value(1)])
    .returns([ethereum.Value.fromBoolean(routerEnabled)]);

  createMockedFunction(policyAddress, "isFundingModeEnabled", "isFundingModeEnabled(address,uint8):(bool)")
    .withArgs([ethereum.Value.fromAddress(channel), uint8Value(2)])
    .returns([ethereum.Value.fromBoolean(sponsoredEnabled)]);

  createMockedFunction(policyAddress, "isAttributionModeAccepted", "isAttributionModeAccepted(address,uint8):(bool)")
    .withArgs([ethereum.Value.fromAddress(channel), uint8Value(0)])
    .returns([ethereum.Value.fromBoolean(assertedAccepted)]);

  createMockedFunction(policyAddress, "isAttributionModeAccepted", "isAttributionModeAccepted(address,uint8):(bool)")
    .withArgs([ethereum.Value.fromAddress(channel), uint8Value(1)])
    .returns([ethereum.Value.fromBoolean(delegatedAccepted)]);

  createMockedFunction(policyAddress, "isAttributionModeAccepted", "isAttributionModeAccepted(address,uint8):(bool)")
    .withArgs([ethereum.Value.fromAddress(channel), uint8Value(2)])
    .returns([ethereum.Value.fromBoolean(selfAccepted)]);

  createMockedFunction(policyAddress, "policyRevision", "policyRevision(address):(uint64)")
    .withArgs([ethereum.Value.fromAddress(channel)])
    .returns([ethereum.Value.fromUnsignedBigInt(policyRevision)]);

  createMockedFunction(policyAddress, "maxFeePerRequestWei", "maxFeePerRequestWei(address):(uint256)")
    .withArgs([ethereum.Value.fromAddress(channel)])
    .returns([ethereum.Value.fromUnsignedBigInt(maxFeePerRequestWei)]);

  createMockedFunction(policyAddress, "spendCapPerWindowWei", "spendCapPerWindowWei(address):(uint256,uint256)")
    .withArgs([ethereum.Value.fromAddress(channel)])
    .returns([
      ethereum.Value.fromUnsignedBigInt(spendCapPerWindowWei),
      ethereum.Value.fromUnsignedBigInt(spendCapWindowSec),
    ]);

  createMockedFunction(policyAddress, "maxRecordsPerRequest", "maxRecordsPerRequest(address):(uint32)")
    .withArgs([ethereum.Value.fromAddress(channel)])
    .returns([ethereum.Value.fromUnsignedBigInt(maxRecordsPerRequest)]);

  createMockedFunction(policyAddress, "maxTagsPerRecord", "maxTagsPerRecord(address):(uint32)")
    .withArgs([ethereum.Value.fromAddress(channel)])
    .returns([ethereum.Value.fromUnsignedBigInt(maxTagsPerRecord)]);

  createMockedFunction(policyAddress, "maxTagsPerRequest", "maxTagsPerRequest(address):(uint32)")
    .withArgs([ethereum.Value.fromAddress(channel)])
    .returns([ethereum.Value.fromUnsignedBigInt(maxTagsPerRequest)]);
}

export function mockETSTokenMinLength(length: GraphBigInt = DEFAULT_TAG_MIN_LENGTH, reverts: bool = false): void {
  const mock = createMockedFunction(ETS_TOKEN_ADDRESS, "tagMinStringLength", "tagMinStringLength():(uint256)");

  if (reverts) {
    mock.reverts();
    return;
  }

  mock.returns([ethereum.Value.fromUnsignedBigInt(length)]);
}

export function mockETSTokenMaxLength(length: GraphBigInt = DEFAULT_TAG_MAX_LENGTH, reverts: bool = false): void {
  const mock = createMockedFunction(ETS_TOKEN_ADDRESS, "tagMaxStringLength", "tagMaxStringLength():(uint256)");

  if (reverts) {
    mock.reverts();
    return;
  }

  mock.returns([ethereum.Value.fromUnsignedBigInt(length)]);
}

export function mockETSTokenGetTagById(
  tagId: GraphBigInt = DEFAULT_TAG_ID,
  originalInput: string = DEFAULT_TAG_INPUT,
  displayVersion: string = DEFAULT_TAG_DISPLAY,
  machineName: string = DEFAULT_TAG_MACHINE_NAME,
  coinAddress: Address = TAG_COIN_ADDRESS,
  creator: Address = CREATOR_ADDRESS,
  channel: Address = CHANNEL_ADDRESS,
  timestamp: GraphBigInt = DEFAULT_TAG_CREATED_AT,
  reverts: bool = false,
): void {
  const mock = createMockedFunction(
    ETS_TOKEN_ADDRESS,
    "getTagById",
    "getTagById(uint256):((uint256,string,string,string,address,address,address,uint256))",
  ).withArgs([ethereum.Value.fromUnsignedBigInt(tagId)]);

  if (reverts) {
    mock.reverts();
    return;
  }

  const tuple = new ethereum.Tuple();
  tuple.push(ethereum.Value.fromUnsignedBigInt(tagId));
  tuple.push(ethereum.Value.fromString(originalInput));
  tuple.push(ethereum.Value.fromString(displayVersion));
  tuple.push(ethereum.Value.fromString(machineName));
  tuple.push(ethereum.Value.fromAddress(coinAddress));
  tuple.push(ethereum.Value.fromAddress(creator));
  tuple.push(ethereum.Value.fromAddress(channel));
  tuple.push(ethereum.Value.fromUnsignedBigInt(timestamp));

  mock.returns([ethereum.Value.fromTuple(tuple)]);
}

export function mockETSTargetGetTargetById(
  targetId: GraphBigInt = DEFAULT_TARGET_ID,
  targetURI: string = DEFAULT_TARGET_URI,
  createdBy: Address = CREATOR_ADDRESS,
  reverts: bool = false,
): void {
  const mock = createMockedFunction(
    ETS_TARGET_ADDRESS,
    "getTargetById",
    "getTargetById(uint256):((string,address))",
  ).withArgs([ethereum.Value.fromUnsignedBigInt(targetId)]);

  if (reverts) {
    mock.reverts();
    return;
  }

  const tuple = new ethereum.Tuple();
  tuple.push(ethereum.Value.fromString(targetURI));
  tuple.push(ethereum.Value.fromAddress(createdBy));

  mock.returns([ethereum.Value.fromTuple(tuple)]);
}
