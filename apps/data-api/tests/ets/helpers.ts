import {BigInt as GraphBigInt, ethereum } from "@graphprotocol/graph-ts";
import {
  mockETSGetTaggingRecordAttributionMode,
  mockETSTargetGetTargetById,
  mockETSTokenGetTagById,
  setupChannelMocks,
} from "../shared/contract-mocks";
import { mockTaggerSelfModifiedEvent, mockTaggingRecordUpdatedEvent } from "../shared/events/ets";
import { DEFAULT_TAGGING_RECORD_ID, DEFAULT_TAG_IDS, TAGGER_ADDRESS } from "../shared/fixtures";
import { setupGlobalSettings } from "../shared/helpers";

export { setupGlobalSettings };

export const mockChannelContracts = setupChannelMocks;

export function mockTagContracts(tagIds: GraphBigInt[] = DEFAULT_TAG_IDS): void {
  for (let i = 0; i < tagIds.length; i++) {
    mockETSTokenGetTagById(tagIds[i]);
  }

  mockETSTargetGetTargetById();
  mockETSGetTaggingRecordAttributionMode(DEFAULT_TAGGING_RECORD_ID, 0);
}

export function buildUpdatedEvent(action: i32, tagIds: GraphBigInt[], logIndex: i32 = 10): ethereum.Event {
  const event = mockTaggingRecordUpdatedEvent(logIndex);
  event.parameters = new Array<ethereum.EventParam>();
  event.parameters.push(
    new ethereum.EventParam("taggingRecordId", ethereum.Value.fromUnsignedBigInt(DEFAULT_TAGGING_RECORD_ID)),
  );
  event.parameters.push(new ethereum.EventParam("action", ethereum.Value.fromI32(action)));
  event.parameters.push(new ethereum.EventParam("tagIds", ethereum.Value.fromUnsignedBigIntArray(tagIds)));
  return event;
}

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
