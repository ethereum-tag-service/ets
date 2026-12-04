import { Address, BigInt as GraphBigInt, ethereum } from "@graphprotocol/graph-ts";
import { clearStore, assert as matchstickAssert, test } from "matchstick-as/assembly/index";
import { Upgraded } from "../../src/generated/ETSTarget/ETSTarget";
import { ETSTargetCoreChange, Platform, Release, Target } from "../../src/generated/schema";
import {
  handleAccessControlsSet,
  handleETSCoreSet,
  handleInitialized,
  handleTargetCreated,
  handleUpgraded,
} from "../../src/mappings/ETSTarget";
import { buildBaseEvent } from "../shared/event-base";
import {
  mockETSTargetAccessControlsSetEvent,
  mockETSTargetCoreSetEvent,
  mockETSTargetInitializedEvent,
  mockTargetCreatedEvent,
} from "../shared/events/ets-target";
import {
  CREATOR_ADDRESS,
  DEFAULT_BLOCK_TIMESTAMP,
  DEFAULT_TARGET_ID,
  DEFAULT_TARGET_URI,
  ETS_ADDRESS,
  ETS_TARGET_ADDRESS,
  RELAYER_ADDRESS,
  UPDATE_TX_HASH,
} from "../shared/fixtures";

function mockUpgradedEvent(logIndex: i32 = 1): Upgraded {
  const event = changetype<Upgraded>(buildBaseEvent(ETS_TARGET_ADDRESS, RELAYER_ADDRESS, UPDATE_TX_HASH, logIndex));
  event.parameters = new Array<ethereum.EventParam>();
  return event;
}

// Test 1: handleInitialized updates Release metadata

test("ETSTarget Initialized updates release metadata", () => {
  clearStore();

  const event = mockETSTargetInitializedEvent(7);
  handleInitialized(event);

  matchstickAssert.fieldEquals("Release", "ETSRelease", "etsTarget", ETS_TARGET_ADDRESS.toHexString());
  matchstickAssert.fieldEquals("Release", "ETSRelease", "etsTargetVersion", "7");
  matchstickAssert.fieldEquals("Release", "ETSRelease", "etsTargetVersionDate", DEFAULT_BLOCK_TIMESTAMP.toString());

  clearStore();
});

// Test 2: handleTargetCreated uses fat event data and is idempotent

test("TargetCreated populates target fields, classifications, and platform counts", () => {
  clearStore();

  const event = mockTargetCreatedEvent();
  handleTargetCreated(event);

  matchstickAssert.fieldEquals("Target", DEFAULT_TARGET_ID.toString(), "targetURI", DEFAULT_TARGET_URI);
  matchstickAssert.fieldEquals("Target", DEFAULT_TARGET_ID.toString(), "createdBy", CREATOR_ADDRESS.toHexString());
  matchstickAssert.fieldEquals("Target", DEFAULT_TARGET_ID.toString(), "created", DEFAULT_BLOCK_TIMESTAMP.toString());
  matchstickAssert.fieldEquals("Target", DEFAULT_TARGET_ID.toString(), "targetType", "UNKNOWN");
  matchstickAssert.fieldEquals("Target", DEFAULT_TARGET_ID.toString(), "targetDataObservationCount", "0");

  const target = Target.load(DEFAULT_TARGET_ID.toString());
  assert(changetype<i32>(target) !== 0, "Target should be created from fat event data");
  const createdTarget = target as Target;
  assert(changetype<i32>(createdTarget.targetTypeKeywords) !== 0, "targetTypeKeywords should be set");
  const targetTypeKeywords = createdTarget.targetTypeKeywords as string[];
  assert(targetTypeKeywords.length == 1, "targetTypeKeywords should have 1 entry");
  assert(targetTypeKeywords[0] == "UNKNOWN", "targetTypeKeywords should contain UNKNOWN");

  const platform = Platform.load("ETSPlatform");
  assert(changetype<i32>(platform) !== 0, "Platform should be created when target count updates");
  const createdPlatform = platform as Platform;
  assert(createdPlatform.targetCount.equals(GraphBigInt.fromI32(1)), "targetCount should be 1 after first create");

  // Duplicate event is idempotent.
  handleTargetCreated(event);
  const platformAfter = Platform.load("ETSPlatform");
  assert(changetype<i32>(platformAfter) !== 0, "Platform should exist after duplicate create");
  const platformSnapshot = platformAfter as Platform;
  assert(platformSnapshot.targetCount.equals(GraphBigInt.fromI32(1)), "targetCount should remain 1 after duplicate");

  clearStore();
});

// Test 3: ETSCoreSet records each emitter change as immutable history

test("ETSCoreSet records an ETSTargetCoreChange per emitter change", () => {
  clearStore();

  const replacementCore = Address.fromString("0xE000000000000000000000000000000000000001");
  const first = mockETSTargetCoreSetEvent(ETS_ADDRESS, 1);
  const second = mockETSTargetCoreSetEvent(replacementCore, 2);
  handleETSCoreSet(first);
  handleETSCoreSet(second);

  const firstId = UPDATE_TX_HASH.concatI32(1).toHexString();
  const secondId = UPDATE_TX_HASH.concatI32(2).toHexString();
  matchstickAssert.entityCount("ETSTargetCoreChange", 2);
  matchstickAssert.fieldEquals("ETSTargetCoreChange", firstId, "ets", ETS_ADDRESS.toHexString());
  matchstickAssert.fieldEquals("ETSTargetCoreChange", secondId, "ets", replacementCore.toHexString());
  matchstickAssert.fieldEquals("ETSTargetCoreChange", secondId, "transactionHash", UPDATE_TX_HASH.toHexString());
  matchstickAssert.fieldEquals("ETSTargetCoreChange", secondId, "logIndex", "2");
  matchstickAssert.fieldEquals("ETSTargetCoreChange", secondId, "timestamp", DEFAULT_BLOCK_TIMESTAMP.toString());

  const change = ETSTargetCoreChange.load(UPDATE_TX_HASH.concatI32(1));
  assert(changetype<i32>(change) !== 0, "ETSTargetCoreChange should be keyed by txHash + logIndex");

  clearStore();
});

// Test 4: no-op handlers do not mutate store

test("AccessControlsSet and Upgraded handlers are no-ops", () => {
  clearStore();

  handleAccessControlsSet(mockETSTargetAccessControlsSetEvent());
  handleUpgraded(mockUpgradedEvent());

  const release = Release.load("ETSRelease");
  const target = Target.load(DEFAULT_TARGET_ID.toString());

  assert(changetype<i32>(release) === 0, "Release should not be created by no-op handlers");
  assert(changetype<i32>(target) === 0, "Target should not be created by no-op handlers");

  clearStore();
});
