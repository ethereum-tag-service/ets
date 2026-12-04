import { Address, BigInt as GraphBigInt, ethereum } from "@graphprotocol/graph-ts";
import { clearStore, test } from "matchstick-as/assembly/index";
import {
  mockChannelApiPolicyState,
  mockETSGetTaggingRecordAttributionMode,
  mockETSTargetGetTargetById,
  mockETSTokenGetTagById,
} from "../shared/contract-mocks";
import { buildBaseEvent, setupChannel, setupGlobalSettings } from "../shared/helpers";
import {
  CHANNEL_ADDRESS,
  CHANNEL_API_POLICY_ADDRESS,
  CHANNEL_API_REQUEST_HASH,
  CHANNEL_API_SETTLEMENT_ROUTER_ADDRESS,
  DEFAULT_RECORD_TYPE,
  DEFAULT_TAGGING_FEE,
  DEFAULT_TAGGING_RECORD_ID,
  DEFAULT_TAG_IDS,
  DEFAULT_TARGET_ID,
  ETS_ADDRESS,
  RELAYER_ADDRESS,
  ROUTER_PAYER_ADDRESS,
  ROUTER_REQUEST_TX_HASH,
  SECONDARY_TAGGING_RECORD_ID,
  SECONDARY_TARGET_ID,
  TAGGER_ADDRESS,
} from "../shared/fixtures";
import { handleTaggerSelfModified, handleTaggingRecordCreated, handleTaggingRecordUpdated } from "../../src/mappings/ETS";
import {
  handleRequestAuthorized,
  handleRouterExecutionIntentConsumed,
} from "../../src/mappings/channel-api";
import { TaggingRecordCreated, TaggingRecordUpdated, TaggerSelfModified } from "../../src/generated/ETS/ETS";
import { RequestAuthorized } from "../../src/generated/templates/ChannelApiPolicyPlugin/ChannelApiPolicyPlugin";
import { RouterExecutionIntentConsumed } from "../../src/generated/templates/ChannelApiSettlementRouter/ChannelApiSettlementRouter";
import {
  Channel,
  ChannelApiPolicy,
  ChannelApiRequest,
  TaggingRecord,
  TaggingRecordOperation,
  User,
} from "../../src/generated/schema";

const ATTRIBUTION_MODE_ASSERTED: i32 = 0;
const ATTRIBUTION_MODE_DELEGATED: i32 = 1;
const ATTRIBUTION_MODE_SELF: i32 = 2;
const UNKNOWN_ENUM_VALUE: i32 = 99;
const FUNDING_MODE_DIRECT: i32 = 0;
const FUNDING_MODE_ROUTER: i32 = 1;
const FUNDING_MODE_SPONSORED: i32 = 2;

function mockTagLookups(tagIds: GraphBigInt[]): void {
  for (let i = 0; i < tagIds.length; i++) {
    mockETSTokenGetTagById(tagIds[i]);
  }
}

function setupChannelApiState(routerEnabled: bool = true, sponsoredEnabled: bool = false): void {
  setupGlobalSettings();
  const bootstrapEvent = buildBaseEvent(ETS_ADDRESS, RELAYER_ADDRESS, ROUTER_REQUEST_TX_HASH, 1);
  setupChannel(bootstrapEvent);
  mockChannelApiPolicyState(
    CHANNEL_ADDRESS,
    CHANNEL_API_POLICY_ADDRESS,
    true,
    routerEnabled,
    sponsoredEnabled,
    false,
    false,
    true,
    GraphBigInt.fromI32(7),
    DEFAULT_TAGGING_FEE.times(GraphBigInt.fromI32(12)),
    DEFAULT_TAGGING_FEE.times(GraphBigInt.fromI32(20)),
    GraphBigInt.fromI32(3600),
    GraphBigInt.fromI32(5),
    GraphBigInt.fromI32(5),
    GraphBigInt.fromI32(10),
  );
  mockTagLookups(DEFAULT_TAG_IDS);
  mockETSTargetGetTargetById(DEFAULT_TARGET_ID);
  mockETSTargetGetTargetById(SECONDARY_TARGET_ID);
}

function buildRouterExecutionIntentConsumedEvent(
  totalFeeWei: GraphBigInt,
  logIndex: i32 = 1,
): RouterExecutionIntentConsumed {
  const event = changetype<RouterExecutionIntentConsumed>(
    buildBaseEvent(CHANNEL_API_SETTLEMENT_ROUTER_ADDRESS, RELAYER_ADDRESS, ROUTER_REQUEST_TX_HASH, logIndex),
  );

  event.parameters = new Array<ethereum.EventParam>();
  event.parameters.push(new ethereum.EventParam("payer", ethereum.Value.fromAddress(ROUTER_PAYER_ADDRESS)));
  event.parameters.push(new ethereum.EventParam("channel", ethereum.Value.fromAddress(CHANNEL_ADDRESS)));
  event.parameters.push(new ethereum.EventParam("requestHash", ethereum.Value.fromFixedBytes(CHANNEL_API_REQUEST_HASH)));
  event.parameters.push(new ethereum.EventParam("nonce", ethereum.Value.fromUnsignedBigInt(GraphBigInt.fromI32(1))));
  event.parameters.push(new ethereum.EventParam("quotedTotalFeeWei", ethereum.Value.fromUnsignedBigInt(totalFeeWei)));

  return event;
}

function buildRequestAuthorizedEvent(
  fundingMode: i32 = FUNDING_MODE_ROUTER,
  attributionMode: i32 = ATTRIBUTION_MODE_SELF,
  logIndex: i32 = 2,
): RequestAuthorized {
  const event = changetype<RequestAuthorized>(
    buildBaseEvent(CHANNEL_API_POLICY_ADDRESS, RELAYER_ADDRESS, ROUTER_REQUEST_TX_HASH, logIndex),
  );

  event.parameters = new Array<ethereum.EventParam>();
  event.parameters.push(new ethereum.EventParam("channel", ethereum.Value.fromAddress(CHANNEL_ADDRESS)));
  event.parameters.push(new ethereum.EventParam("requestHash", ethereum.Value.fromFixedBytes(CHANNEL_API_REQUEST_HASH)));
  event.parameters.push(new ethereum.EventParam("attributionMode", ethereum.Value.fromI32(attributionMode)));
  event.parameters.push(new ethereum.EventParam("fundingMode", ethereum.Value.fromI32(fundingMode)));

  return event;
}

function buildTaggingRecordCreatedEvent(
  recordId: GraphBigInt,
  targetId: GraphBigInt,
  logIndex: i32,
): TaggingRecordCreated {
  const event = changetype<TaggingRecordCreated>(buildBaseEvent(ETS_ADDRESS, RELAYER_ADDRESS, ROUTER_REQUEST_TX_HASH, logIndex));

  event.parameters = new Array<ethereum.EventParam>();
  event.parameters.push(new ethereum.EventParam("taggingRecordId", ethereum.Value.fromUnsignedBigInt(recordId)));
  event.parameters.push(new ethereum.EventParam("tagIds", ethereum.Value.fromUnsignedBigIntArray(DEFAULT_TAG_IDS)));
  event.parameters.push(new ethereum.EventParam("targetId", ethereum.Value.fromUnsignedBigInt(targetId)));
  event.parameters.push(new ethereum.EventParam("recordType", ethereum.Value.fromString(DEFAULT_RECORD_TYPE)));
  event.parameters.push(new ethereum.EventParam("channel", ethereum.Value.fromAddress(CHANNEL_ADDRESS)));
  event.parameters.push(new ethereum.EventParam("tagger", ethereum.Value.fromAddress(TAGGER_ADDRESS)));

  return event;
}

function buildTaggingRecordUpdatedEventWithTags(
  action: i32,
  tagIds: GraphBigInt[],
  logIndex: i32 = 10,
): TaggingRecordUpdated {
  const event = changetype<TaggingRecordUpdated>(buildBaseEvent(ETS_ADDRESS, TAGGER_ADDRESS, ROUTER_REQUEST_TX_HASH, logIndex));

  event.parameters = new Array<ethereum.EventParam>();
  event.parameters.push(
    new ethereum.EventParam("taggingRecordId", ethereum.Value.fromUnsignedBigInt(DEFAULT_TAGGING_RECORD_ID)),
  );
  event.parameters.push(new ethereum.EventParam("action", ethereum.Value.fromI32(action)));
  event.parameters.push(new ethereum.EventParam("tagIds", ethereum.Value.fromUnsignedBigIntArray(tagIds)));

  return event;
}

function buildTaggingRecordUpdatedEvent(action: i32, logIndex: i32 = 10): TaggingRecordUpdated {
  return buildTaggingRecordUpdatedEventWithTags(action, DEFAULT_TAG_IDS, logIndex);
}

function buildTaggerSelfModifiedEvent(action: i32, logIndex: i32 = 11): TaggerSelfModified {
  const event = changetype<TaggerSelfModified>(buildBaseEvent(ETS_ADDRESS, TAGGER_ADDRESS, ROUTER_REQUEST_TX_HASH, logIndex));

  event.parameters = new Array<ethereum.EventParam>();
  event.parameters.push(
    new ethereum.EventParam("taggingRecordId", ethereum.Value.fromUnsignedBigInt(DEFAULT_TAGGING_RECORD_ID)),
  );
  event.parameters.push(new ethereum.EventParam("tagger", ethereum.Value.fromAddress(TAGGER_ADDRESS)));
  event.parameters.push(new ethereum.EventParam("action", ethereum.Value.fromI32(action)));

  return event;
}

function assertNoUserFeeSponsorship(address: Address): void {
  const user = User.load(address.toHexString());
  if (user === null) {
    return;
  }
  assert(
    user.taggingRecordsFeeSponsored.equals(GraphBigInt.zero()),
    `${address.toHexString()} taggingRecordsFeeSponsored should be 0, got ${user.taggingRecordsFeeSponsored.toString()}`,
  );
  assert(
    user.totalTaggingFeesSponsoredWei.equals(GraphBigInt.zero()),
    `${address.toHexString()} totalTaggingFeesSponsoredWei should be 0, got ${user.totalTaggingFeesSponsoredWei.toString()}`,
  );
}

function defaultRecordFee(): GraphBigInt {
  return DEFAULT_TAGGING_FEE.times(GraphBigInt.fromI32(DEFAULT_TAG_IDS.length));
}

function appendExtraTag(extraTagId: GraphBigInt): GraphBigInt[] {
  const tagIds: GraphBigInt[] = [];
  for (let i = 0; i < DEFAULT_TAG_IDS.length; i++) {
    tagIds.push(DEFAULT_TAG_IDS[i]);
  }
  tagIds.push(extraTagId);

  return tagIds;
}

function assertNonRouterRequest(
  fundingMode: i32,
  fundingModeLabel: string,
  sponsoredEnabled: bool,
  recordCount: i32,
): void {
  clearStore();
  setupChannelApiState(true, sponsoredEnabled);

  handleRequestAuthorized(buildRequestAuthorizedEvent(fundingMode));

  const feePerRecord = defaultRecordFee();
  const expectedTotalFeeWei = feePerRecord.times(GraphBigInt.fromI32(recordCount));

  mockETSGetTaggingRecordAttributionMode(DEFAULT_TAGGING_RECORD_ID, ATTRIBUTION_MODE_SELF);
  handleTaggingRecordCreated(buildTaggingRecordCreatedEvent(DEFAULT_TAGGING_RECORD_ID, DEFAULT_TARGET_ID, 3));

  if (recordCount > 1) {
    mockETSGetTaggingRecordAttributionMode(SECONDARY_TAGGING_RECORD_ID, ATTRIBUTION_MODE_SELF);
    handleTaggingRecordCreated(buildTaggingRecordCreatedEvent(SECONDARY_TAGGING_RECORD_ID, SECONDARY_TARGET_ID, 4));
  }

  const request = ChannelApiRequest.load(CHANNEL_API_REQUEST_HASH.toHexString()) as ChannelApiRequest;
  assert(request.channel == CHANNEL_ADDRESS.toHexString(), "Request should point at the channel");
  assert(request.fundingMode == fundingModeLabel, "Request fundingMode should match the authorized mode");
  assert(request.attributionMode == "SELF", "Request attributionMode should be SELF");
  assert(request.settlementPayer === null, "Non-router request should not have settlementPayer");
  assert(request.recordCount.equals(GraphBigInt.fromI32(recordCount)), "Request should count indexed records");
  assert(
    request.totalFeeWei.equals(expectedTotalFeeWei),
    "Non-router request totalFeeWei should accumulate per-record tagging fees",
  );

  const firstOperation = TaggingRecordOperation.load(ROUTER_REQUEST_TX_HASH.concatI32(3)) as TaggingRecordOperation;
  assert(firstOperation !== null, "First operation should exist");
  assert(firstOperation.attributionMode == "SELF", "First operation should copy request attributionMode");
  assert(firstOperation.settlementPayer === null, "First operation should not have settlementPayer");
  assert(firstOperation.channelApiRequest == request.id, "First operation should point at the canonical request");

  if (recordCount > 1) {
    const secondOperation = TaggingRecordOperation.load(ROUTER_REQUEST_TX_HASH.concatI32(4)) as TaggingRecordOperation;
    assert(secondOperation !== null, "Second operation should exist");
    assert(secondOperation.attributionMode == "SELF", "Second operation should copy request attributionMode");
    assert(secondOperation.settlementPayer === null, "Second operation should not have settlementPayer");
    assert(secondOperation.channelApiRequest == request.id, "Second operation should point at the canonical request");
  }
}

test("router-funded single-record requests preserve router quote and settlementPayer", () => {
  clearStore();
  setupChannelApiState();

  const feePerRecord = defaultRecordFee();
  const quotedTotalFeeWei = feePerRecord.times(GraphBigInt.fromI32(9));

  handleRouterExecutionIntentConsumed(buildRouterExecutionIntentConsumedEvent(quotedTotalFeeWei));
  handleRequestAuthorized(buildRequestAuthorizedEvent(FUNDING_MODE_ROUTER));

  mockETSGetTaggingRecordAttributionMode(DEFAULT_TAGGING_RECORD_ID, ATTRIBUTION_MODE_SELF);
  handleTaggingRecordCreated(buildTaggingRecordCreatedEvent(DEFAULT_TAGGING_RECORD_ID, DEFAULT_TARGET_ID, 3));

  const request = ChannelApiRequest.load(CHANNEL_API_REQUEST_HASH.toHexString()) as ChannelApiRequest;
  assert(request.channel == CHANNEL_ADDRESS.toHexString(), "Request should point at the channel");
  assert(request.fundingMode == "ROUTER", "Request fundingMode should be ROUTER");
  assert(request.attributionMode == "SELF", "Request attributionMode should be SELF");
  assert(
    request.settlementPayer == ROUTER_PAYER_ADDRESS.toHexString(),
    "Request settlementPayer should come from RouterExecutionIntentConsumed",
  );
  assert(request.recordCount.equals(GraphBigInt.fromI32(1)), "Request should count the created record");
  assert(request.totalFeeWei.equals(quotedTotalFeeWei), "Request totalFeeWei should preserve the router quote");

  const operation = TaggingRecordOperation.load(ROUTER_REQUEST_TX_HASH.concatI32(3)) as TaggingRecordOperation;
  assert(operation !== null, "Operation should exist");
  assert(operation.attributionMode == "SELF", "Operation should copy request attributionMode");
  assert(
    operation.settlementPayer == ROUTER_PAYER_ADDRESS.toHexString(),
    "Operation should copy settlementPayer directly",
  );
  assert(operation.channelApiRequest == request.id, "Operation should point at the canonical request");
});

test("router-funded requests keep the channel as fee payer even when the transaction carries value", () => {
  clearStore();
  setupChannelApiState();

  const feePerRecord = defaultRecordFee();
  handleRouterExecutionIntentConsumed(buildRouterExecutionIntentConsumedEvent(feePerRecord));
  handleRequestAuthorized(buildRequestAuthorizedEvent(FUNDING_MODE_ROUTER));

  // The submitter calls the router (which deposits into the channel in its own
  // call), so transaction.to is the router, not the channel.
  const createdEvent = buildTaggingRecordCreatedEvent(DEFAULT_TAGGING_RECORD_ID, DEFAULT_TARGET_ID, 3);
  createdEvent.transaction.to = CHANNEL_API_SETTLEMENT_ROUTER_ADDRESS;
  createdEvent.transaction.value = feePerRecord;
  mockETSGetTaggingRecordAttributionMode(DEFAULT_TAGGING_RECORD_ID, ATTRIBUTION_MODE_SELF);
  handleTaggingRecordCreated(createdEvent);

  const record = TaggingRecord.load(DEFAULT_TAGGING_RECORD_ID.toString()) as TaggingRecord;
  assert(record.feeSponsorUser == CHANNEL_ADDRESS.toHexString(), "Router-funded record fee sponsor should be the channel");

  const operation = TaggingRecordOperation.load(ROUTER_REQUEST_TX_HASH.concatI32(3)) as TaggingRecordOperation;
  assert(operation.feeSponsorUser == CHANNEL_ADDRESS.toHexString(), "Router-funded operation fee sponsor should be the channel");
  assert(
    operation.settlementPayer == ROUTER_PAYER_ADDRESS.toHexString(),
    "Router-funded operation should keep the end payer in settlementPayer",
  );

  const channel = Channel.load(CHANNEL_ADDRESS.toHexString()) as Channel;
  assert(channel.taggingRecordsFeeSponsored.equals(GraphBigInt.fromI32(1)), "Channel should be credited with the fee");
  assert(channel.totalTaggingFeesSponsoredWei.equals(feePerRecord), "Channel fee total should equal the record fee");

  // The channel's User sponsor stats carry the fee; the settlement payer and the
  // transaction sender get no fee sponsorship.
  const channelUser = User.load(CHANNEL_ADDRESS.toHexString()) as User;
  assert(channelUser.taggingRecordsFeeSponsored.equals(GraphBigInt.fromI32(1)), "Channel User should sponsor one record");
  assert(channelUser.totalTaggingFeesSponsoredWei.equals(feePerRecord), "Channel User fee total should equal the record fee");
  assertNoUserFeeSponsorship(ROUTER_PAYER_ADDRESS);
  assertNoUserFeeSponsorship(createdEvent.transaction.from);
});

test("router-funded multi-record requests propagate attributionMode and settlementPayer onto every operation", () => {
  clearStore();
  setupChannelApiState();

  const feePerRecord = defaultRecordFee();
  const totalFeeWei = feePerRecord.times(GraphBigInt.fromI32(2));

  handleRouterExecutionIntentConsumed(buildRouterExecutionIntentConsumedEvent(totalFeeWei));
  handleRequestAuthorized(buildRequestAuthorizedEvent(FUNDING_MODE_ROUTER));

  mockETSGetTaggingRecordAttributionMode(DEFAULT_TAGGING_RECORD_ID, ATTRIBUTION_MODE_SELF);
  mockETSGetTaggingRecordAttributionMode(SECONDARY_TAGGING_RECORD_ID, ATTRIBUTION_MODE_SELF);
  handleTaggingRecordCreated(buildTaggingRecordCreatedEvent(DEFAULT_TAGGING_RECORD_ID, DEFAULT_TARGET_ID, 3));
  handleTaggingRecordCreated(buildTaggingRecordCreatedEvent(SECONDARY_TAGGING_RECORD_ID, SECONDARY_TARGET_ID, 4));

  const request = ChannelApiRequest.load(CHANNEL_API_REQUEST_HASH.toHexString()) as ChannelApiRequest;
  assert(request.channel == CHANNEL_ADDRESS.toHexString(), "Request should point at the channel");
  assert(request.fundingMode == "ROUTER", "Request fundingMode should be ROUTER");
  assert(request.attributionMode == "SELF", "Request attributionMode should be SELF");
  assert(
    request.settlementPayer == ROUTER_PAYER_ADDRESS.toHexString(),
    "Request settlementPayer should come from RouterExecutionIntentConsumed",
  );
  assert(request.recordCount.equals(GraphBigInt.fromI32(2)), "Request should count both created records");
  assert(request.totalFeeWei.equals(totalFeeWei), "Request totalFeeWei should preserve the router quote");
  assert(request.txHash.toHexString() == ROUTER_REQUEST_TX_HASH.toHexString(), "Request txHash should be the request tx");

  const firstRecord = TaggingRecord.load(DEFAULT_TAGGING_RECORD_ID.toString()) as TaggingRecord;
  assert(firstRecord.attributionMode == "SELF", "First record should store SELF attributionMode");

  const secondRecord = TaggingRecord.load(SECONDARY_TAGGING_RECORD_ID.toString()) as TaggingRecord;
  assert(secondRecord.attributionMode == "SELF", "Second record should store SELF attributionMode");

  const firstOperation = TaggingRecordOperation.load(
    buildTaggingRecordCreatedEvent(DEFAULT_TAGGING_RECORD_ID, DEFAULT_TARGET_ID, 3).transaction.hash.concatI32(3),
  ) as TaggingRecordOperation;
  assert(firstOperation !== null, "First operation should exist");
  assert(firstOperation.attributionMode == "SELF", "First operation should copy request attributionMode");
  assert(
    firstOperation.settlementPayer == ROUTER_PAYER_ADDRESS.toHexString(),
    "First operation should copy settlementPayer directly",
  );
  assert(
    firstOperation.channelApiRequest == request.id,
    "First operation should point at the canonical request for txHash joins",
  );

  const secondOperation = TaggingRecordOperation.load(
    buildTaggingRecordCreatedEvent(SECONDARY_TAGGING_RECORD_ID, SECONDARY_TARGET_ID, 4).transaction.hash.concatI32(4),
  ) as TaggingRecordOperation;
  assert(secondOperation !== null, "Second operation should exist");
  assert(secondOperation.attributionMode == "SELF", "Second operation should copy request attributionMode");
  assert(
    secondOperation.settlementPayer == ROUTER_PAYER_ADDRESS.toHexString(),
    "Second operation should copy settlementPayer directly",
  );
  assert(
    secondOperation.channelApiRequest == request.id,
    "Second operation should point at the same canonical request",
  );

  const channel = Channel.load(CHANNEL_ADDRESS.toHexString()) as Channel;
  assert(channel.provenanceTier == "SELF_ONLY", "Channel provenance tier should reflect self-only policy");

  const policy = ChannelApiPolicy.load(CHANNEL_ADDRESS.toHexString()) as ChannelApiPolicy;
  assert(policy !== null, "Policy snapshot should exist");
  assert(policy.lifetimeRequests.equals(GraphBigInt.fromI32(1)), "Policy should count the request once");
  assert(policy.routerSubmitterCount.equals(GraphBigInt.fromI32(0)), "No router submitter events were indexed here");
});

test("direct-funded single-record requests leave settlementPayer empty and accumulate totalFeeWei", () => {
  assertNonRouterRequest(FUNDING_MODE_DIRECT, "DIRECT", false, 1);
});

test("direct-funded multi-record requests accumulate feePerRecord times recordCount", () => {
  assertNonRouterRequest(FUNDING_MODE_DIRECT, "DIRECT", false, 2);
});

test("sponsored-funded single-record requests leave settlementPayer empty and accumulate totalFeeWei", () => {
  assertNonRouterRequest(FUNDING_MODE_SPONSORED, "SPONSORED", true, 1);
});

test("sponsored-funded multi-record requests leave settlementPayer empty and accumulate totalFeeWei", () => {
  assertNonRouterRequest(FUNDING_MODE_SPONSORED, "SPONSORED", true, 2);
});

test("unknown tagging record attribution mode defaults to IMPLICIT_SELF", () => {
  clearStore();
  setupChannelApiState();

  mockETSGetTaggingRecordAttributionMode(DEFAULT_TAGGING_RECORD_ID, UNKNOWN_ENUM_VALUE);
  handleTaggingRecordCreated(buildTaggingRecordCreatedEvent(DEFAULT_TAGGING_RECORD_ID, DEFAULT_TARGET_ID, 3));

  const record = TaggingRecord.load(DEFAULT_TAGGING_RECORD_ID.toString()) as TaggingRecord;
  assert(record !== null, "TaggingRecord should exist");
  // Expected to emit a [CRITICAL] log; matchstick-as 0.6 does not expose structured log assertions.
  assert(record.attributionMode == "IMPLICIT_SELF", "Unknown attribution mode should use the documented fallback");
});

test("unknown request funding mode defaults to DIRECT", () => {
  clearStore();
  setupChannelApiState();

  handleRequestAuthorized(buildRequestAuthorizedEvent(UNKNOWN_ENUM_VALUE));

  const request = ChannelApiRequest.load(CHANNEL_API_REQUEST_HASH.toHexString()) as ChannelApiRequest;
  assert(request !== null, "ChannelApiRequest should exist");
  // Expected to emit a [CRITICAL] log after the R2.1 logging upgrade.
  assert(request.fundingMode == "DIRECT", "Unknown funding mode should use the documented fallback");
});

test("taggerModifyTags keeps stored attributionMode and leaves settlementPayer empty", () => {
  clearStore();
  setupChannelApiState();

  mockETSGetTaggingRecordAttributionMode(DEFAULT_TAGGING_RECORD_ID, ATTRIBUTION_MODE_DELEGATED);
  handleTaggingRecordCreated(buildTaggingRecordCreatedEvent(DEFAULT_TAGGING_RECORD_ID, DEFAULT_TARGET_ID, 3));

  const extraTagId = GraphBigInt.fromI32(410);
  mockETSTokenGetTagById(extraTagId);
  handleTaggingRecordUpdated(buildTaggingRecordUpdatedEventWithTags(0, appendExtraTag(extraTagId), 10));
  mockETSGetTaggingRecordAttributionMode(DEFAULT_TAGGING_RECORD_ID, ATTRIBUTION_MODE_ASSERTED);
  handleTaggerSelfModified(buildTaggerSelfModifiedEvent(0, 11));

  const updatedOperationId = ROUTER_REQUEST_TX_HASH.concatI32(10);
  const correctedOperationId = ROUTER_REQUEST_TX_HASH.concatI32(11);

  const observedOperation = TaggingRecordOperation.load(updatedOperationId) as TaggingRecordOperation;
  assert(observedOperation !== null, "Observed operation should exist");
  assert(observedOperation.attributionMode == "DELEGATED", "Observed operation should preserve stored mode");
  assert(changetype<i32>(observedOperation.settlementPayer) == 0, "Observed operation should not have settlementPayer");

  const correctedOperation = TaggingRecordOperation.load(correctedOperationId) as TaggingRecordOperation;
  assert(correctedOperation !== null, "Corrected operation should exist");
  assert(correctedOperation.attributionMode == "DELEGATED", "Corrected operation should preserve observed mode");
  assert(changetype<i32>(correctedOperation.settlementPayer) == 0, "Corrected operation should not have settlementPayer");
});
