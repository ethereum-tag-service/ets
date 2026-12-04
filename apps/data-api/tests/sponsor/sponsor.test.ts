import { BigInt as GraphBigInt } from "@graphprotocol/graph-ts";
import { clearStore, assert as matchstickAssert, test } from "matchstick-as/assembly/index";
import { applyTaggingFeeSponsor, recordTaggingGasSponsor } from "../../src/entities/Sponsor";
import { buildTaggingRecordOperationId, createTaggingRecordOperation } from "../../src/entities/TaggingRecordOperation";
import {
  CHANNEL_ADDRESS,
  CHANNEL_OWNER_ADDRESS,
  CREATOR_ADDRESS,
  DEFAULT_TAGGING_FEE,
  DEFAULT_TAGGING_RECORD_ID,
  DEFAULT_TAG_IDS,
  TAGGER_ADDRESS,
} from "./fixtures";
import {
  assertOperationFields,
  assertUserSponsorFields,
  mockTagCreatedEvent,
  mockTaggerSelfModifiedEvent,
  mockTaggingRecordCreatedEvent,
  mockTaggingRecordUpdatedEvent,
  setupChannel,
  setupGlobalSettings,
} from "./helpers";

test("sponsor test helpers build reusable fixtures", () => {
  clearStore();

  const createdEvent = mockTaggingRecordCreatedEvent();
  const updatedEvent = mockTaggingRecordUpdatedEvent();
  const correctedEvent = mockTaggerSelfModifiedEvent();
  const tagCreatedEvent = mockTagCreatedEvent();

  setupGlobalSettings();
  setupChannel(createdEvent);

  matchstickAssert.fieldEquals(
    "Channel",
    CHANNEL_ADDRESS.toHexString(),
    "ownerUser",
    CHANNEL_OWNER_ADDRESS.toHexString(),
  );
  assert(createdEvent.params.recordType == "bookmark", "Expected recordType fixture to be bookmark");
  assert(updatedEvent.params.action == 0, "Expected update helper to use APPEND action");
  assert(
    correctedEvent.params.tagger.toHexString() == TAGGER_ADDRESS.toHexString(),
    "Expected correction helper to use tagger fixture",
  );
  assert(
    tagCreatedEvent.params.creator.toHexString() == CREATOR_ADDRESS.toHexString(),
    "Expected tag creation helper to use creator fixture",
  );

  recordTaggingGasSponsor(CHANNEL_OWNER_ADDRESS, createdEvent);

  const totalTaggingFee = DEFAULT_TAGGING_FEE.times(GraphBigInt.fromI32(DEFAULT_TAG_IDS.length));
  applyTaggingFeeSponsor(CHANNEL_ADDRESS, totalTaggingFee, GraphBigInt.fromI32(0), createdEvent);

  const operationId = buildTaggingRecordOperationId(createdEvent);
  createTaggingRecordOperation(
    operationId,
    DEFAULT_TAGGING_RECORD_ID.toString(),
    "CREATE",
    TAGGER_ADDRESS,
    CHANNEL_OWNER_ADDRESS,
    CHANNEL_ADDRESS,
    null,
    totalTaggingFee,
    GraphBigInt.fromI32(0),
    GraphBigInt.fromI32(DEFAULT_TAG_IDS.length),
    GraphBigInt.fromI32(0),
    "ASSERTED",
    "OBSERVED",
    null,
    null,
    createdEvent,
  );

  assertUserSponsorFields(
    CHANNEL_OWNER_ADDRESS.toHexString(),
    true,
    GraphBigInt.fromI32(0),
    GraphBigInt.fromI32(1),
    GraphBigInt.fromI32(0),
    GraphBigInt.fromI32(0),
  );
  assertUserSponsorFields(
    CHANNEL_ADDRESS.toHexString(),
    true,
    GraphBigInt.fromI32(0),
    GraphBigInt.fromI32(0),
    GraphBigInt.fromI32(1),
    totalTaggingFee,
  );
  assertOperationFields(
    operationId,
    DEFAULT_TAGGING_RECORD_ID.toString(),
    "CREATE",
    TAGGER_ADDRESS.toHexString(),
    CHANNEL_OWNER_ADDRESS.toHexString(),
    CHANNEL_ADDRESS.toHexString(),
    totalTaggingFee,
    GraphBigInt.fromI32(DEFAULT_TAG_IDS.length),
    GraphBigInt.fromI32(0),
    "OBSERVED",
    createdEvent,
  );

  clearStore();
});
