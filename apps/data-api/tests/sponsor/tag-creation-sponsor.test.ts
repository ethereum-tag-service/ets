import { BigInt as GraphBigInt } from "@graphprotocol/graph-ts";
import { assert, clearStore, test } from "matchstick-as/assembly/index";
import { ensurePlatform } from "../../src/entities/Platform";
import { recordTagCreationSponsor } from "../../src/entities/Sponsor";
import { ensureUser } from "../../src/entities/User";
import { CHANNEL_OWNER_ADDRESS, CREATOR_ADDRESS, TAGGER_ADDRESS } from "./fixtures";
import { mockTagCreatedEvent, setupGlobalSettings } from "./helpers";

// Test 1: Basic TAG creation — creator == tx sender
test("TAG creation sponsor attribution when creator is tx sender", () => {
  clearStore();
  setupGlobalSettings();

  const event = mockTagCreatedEvent();
  // In the default mock, transaction.from == CREATOR_ADDRESS
  recordTagCreationSponsor(event.transaction.from, event);

  const sponsor = ensureUser(CREATOR_ADDRESS, event);
  assert.assertTrue(sponsor.isSponsor == true, "Creator should be marked as sponsor");
  assert.assertTrue(sponsor.tagCreationsSponsored.equals(GraphBigInt.fromI32(1)), "tagCreationsSponsored should be 1");

  clearStore();
});

// Test 2: TAG creation — creator != tx sender (relay pattern)
test("TAG creation sponsor attribution under relay pattern", () => {
  clearStore();
  setupGlobalSettings();

  // Build event where transaction.from (relayer) differs from creator param
  const event = mockTagCreatedEvent();
  // Override transaction.from to simulate a relayer sending on behalf of creator
  event.transaction.from = CHANNEL_OWNER_ADDRESS;

  // The gas payer (relayer) is the sponsor, not the creator
  recordTagCreationSponsor(event.transaction.from, event);

  const relayer = ensureUser(CHANNEL_OWNER_ADDRESS, event);
  assert.assertTrue(relayer.isSponsor == true, "Relayer should be marked as sponsor");
  assert.assertTrue(relayer.tagCreationsSponsored.equals(GraphBigInt.fromI32(1)), "Relayer tagCreationsSponsored should be 1");

  // Creator should NOT have sponsor flags from this operation
  const creator = ensureUser(CREATOR_ADDRESS, event);
  assert.assertTrue(
    creator.tagCreationsSponsored.equals(GraphBigInt.fromI32(0)),
    "Creator tagCreationsSponsored should be 0 (they didn't pay gas)",
  );

  clearStore();
});

// Test 3: Multiple TAG creations by same sponsor
test("multiple TAG creations by same sponsor accumulate", () => {
  clearStore();
  setupGlobalSettings();

  const event1 = mockTagCreatedEvent();
  const event2 = mockTagCreatedEvent();
  const event3 = mockTagCreatedEvent();

  recordTagCreationSponsor(CREATOR_ADDRESS, event1);
  recordTagCreationSponsor(CREATOR_ADDRESS, event2);
  recordTagCreationSponsor(CREATOR_ADDRESS, event3);

  const sponsor = ensureUser(CREATOR_ADDRESS, event1);
  assert.assertTrue(
    sponsor.tagCreationsSponsored.equals(GraphBigInt.fromI32(3)),
    "tagCreationsSponsored should be 3 after three creations",
  );

  clearStore();
});

// Test 4: Platform.sponsorCount incremented once per new sponsor
test("Platform sponsorCount increments once per unique sponsor", () => {
  clearStore();
  setupGlobalSettings();

  const event1 = mockTagCreatedEvent();
  const event2 = mockTagCreatedEvent();
  const event3 = mockTagCreatedEvent();

  // First sponsor
  recordTagCreationSponsor(CREATOR_ADDRESS, event1);
  let platform = ensurePlatform(event1);
  assert.assertTrue(platform.sponsorCount.equals(GraphBigInt.fromI32(1)), "sponsorCount should be 1 after first sponsor");

  // Same sponsor again — count should stay 1
  recordTagCreationSponsor(CREATOR_ADDRESS, event2);
  platform = ensurePlatform(event2);
  assert.assertTrue(platform.sponsorCount.equals(GraphBigInt.fromI32(1)), "sponsorCount should stay 1 for repeat sponsor");

  // Different sponsor — count should go to 2
  recordTagCreationSponsor(TAGGER_ADDRESS, event3);
  platform = ensurePlatform(event3);
  assert.assertTrue(platform.sponsorCount.equals(GraphBigInt.fromI32(2)), "sponsorCount should be 2 after second unique sponsor");

  clearStore();
});

// Test 5: Gas fields with null receipt
test("sponsor attribution succeeds even without receipt", () => {
  clearStore();
  setupGlobalSettings();

  const event = mockTagCreatedEvent();
  // Null out the receipt to simulate missing gas data
  event.receipt = null;

  recordTagCreationSponsor(event.transaction.from, event);

  const sponsor = ensureUser(CREATOR_ADDRESS, event);
  assert.assertTrue(sponsor.isSponsor == true, "Sponsor flag should be set even without receipt");
  assert.assertTrue(
    sponsor.tagCreationsSponsored.equals(GraphBigInt.fromI32(1)),
    "tagCreationsSponsored should be 1 even without receipt",
  );

  clearStore();
});
