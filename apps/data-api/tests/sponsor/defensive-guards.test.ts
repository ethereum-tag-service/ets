import { Address, BigInt as GraphBigInt } from "@graphprotocol/graph-ts";
import { clearStore, test } from "matchstick-as/assembly/index";
import { reverseChannelFeeSponsorship } from "../../src/entities/Channel";
import { ensurePlatform } from "../../src/entities/Platform";
import { applyTaggingFeeSponsor, reverseTaggingFeeSponsor } from "../../src/entities/Sponsor";
import { buildTaggingRecordOperationId } from "../../src/entities/TaggingRecordOperation";
import { ensureUser } from "../../src/entities/User";
import { TaggerSelfModified } from "../../src/generated/ETS/ETS";
import { Channel, TaggingRecordOperation } from "../../src/generated/schema";
import { handleTaggerSelfModified } from "../../src/mappings/ETS";
import { CHANNEL_ADDRESS, DEFAULT_TAGGING_FEE, TAGGER_ADDRESS } from "./fixtures";
import {
  assertUserSponsorFields,
  buildCorrectionEvent,
  mockTaggingRecordCreatedEvent,
  setupChannel,
  setupGlobalSettings,
} from "./helpers";

const APPEND_ACTION = 0;

// ── Test 1: reverseTaggingFeeSponsor underflow guard ─────────────────────

test("reverseTaggingFeeSponsor on zero-sponsorship user prevents underflow", () => {
  clearStore();
  setupGlobalSettings();
  const event = mockTaggingRecordCreatedEvent();
  setupChannel(event);

  // Ensure user exists with zero sponsor fields.
  ensureUser(TAGGER_ADDRESS, event);

  // Attempt to reverse a fee sponsorship that was never applied.
  reverseTaggingFeeSponsor(TAGGER_ADDRESS, DEFAULT_TAGGING_FEE, event);

  // All aggregates must remain at zero — no underflow.
  assertUserSponsorFields(
    TAGGER_ADDRESS.toHexString(),
    false,
    GraphBigInt.fromI32(0),
    GraphBigInt.fromI32(0),
    GraphBigInt.fromI32(0),
    GraphBigInt.fromI32(0),
  );

  clearStore();
});

// ── Test 2: reverseChannelFeeSponsorship underflow guard ─────────────────

test("reverseChannelFeeSponsorship on zero-sponsorship channel prevents underflow", () => {
  clearStore();
  setupGlobalSettings();
  const event = mockTaggingRecordCreatedEvent();
  setupChannel(event);

  // Channel was created by setupChannel with zero sponsorship aggregates.
  // Attempt to reverse a fee sponsorship that was never applied.
  reverseChannelFeeSponsorship(CHANNEL_ADDRESS, DEFAULT_TAGGING_FEE, event);

  // Load channel and verify aggregates remain at zero.
  const channel = Channel.load(CHANNEL_ADDRESS.toHexString());
  assert(changetype<i32>(channel) !== 0, "Channel should still exist after reversal attempt");

  const loadedChannel = channel as Channel;
  assert(
    loadedChannel.taggingRecordsFeeSponsored.equals(GraphBigInt.fromI32(0)),
    "taggingRecordsFeeSponsored should remain 0 after underflow guard",
  );
  assert(
    loadedChannel.totalTaggingFeesSponsoredWei.equals(GraphBigInt.fromI32(0)),
    "totalTaggingFeesSponsoredWei should remain 0 after underflow guard",
  );

  clearStore();
});

// ── Test 3: applyTaggingFeeSponsor with zero fee ─────────────────────────

test("applyTaggingFeeSponsor with zero fee triggers early return — no increment", () => {
  clearStore();
  setupGlobalSettings();
  const event = mockTaggingRecordCreatedEvent();
  setupChannel(event);

  ensureUser(TAGGER_ADDRESS, event);

  // Apply with zero fee — should early-return without incrementing anything.
  applyTaggingFeeSponsor(TAGGER_ADDRESS, GraphBigInt.fromI32(0), GraphBigInt.fromI32(0), event);

  assertUserSponsorFields(
    TAGGER_ADDRESS.toHexString(),
    false,
    GraphBigInt.fromI32(0),
    GraphBigInt.fromI32(0),
    GraphBigInt.fromI32(0),
    GraphBigInt.fromI32(0),
  );

  clearStore();
});

// ── Test 4: syncSponsorRole decrement (sponsor → non-sponsor) ────────────

test("reversing only fee sponsorship transitions isSponsor back to false and decrements sponsorCount", () => {
  clearStore();
  setupGlobalSettings();
  const event = mockTaggingRecordCreatedEvent();
  setupChannel(event);

  // Apply one fee sponsorship — user becomes a sponsor.
  applyTaggingFeeSponsor(TAGGER_ADDRESS, DEFAULT_TAGGING_FEE, GraphBigInt.fromI32(0), event);

  assertUserSponsorFields(
    TAGGER_ADDRESS.toHexString(),
    true,
    GraphBigInt.fromI32(0),
    GraphBigInt.fromI32(0),
    GraphBigInt.fromI32(1),
    DEFAULT_TAGGING_FEE,
  );

  const platformBefore = ensurePlatform(event);
  assert(platformBefore.sponsorCount.equals(GraphBigInt.fromI32(1)), "sponsorCount should be 1 after apply");

  // Reverse that sponsorship — user should no longer be a sponsor.
  reverseTaggingFeeSponsor(TAGGER_ADDRESS, DEFAULT_TAGGING_FEE, event);

  assertUserSponsorFields(
    TAGGER_ADDRESS.toHexString(),
    false,
    GraphBigInt.fromI32(0),
    GraphBigInt.fromI32(0),
    GraphBigInt.fromI32(0),
    GraphBigInt.fromI32(0),
  );

  const platformAfter = ensurePlatform(event);
  assert(
    platformAfter.sponsorCount.equals(GraphBigInt.fromI32(0)),
    "sponsorCount should decrement to 0 after reversal",
  );

  clearStore();
});

// ── Test 5: handleTaggerSelfModified with non-existent tagging record ────

test("handleTaggerSelfModified with non-existent tagging record is a no-op", () => {
  clearStore();
  setupGlobalSettings();
  const event = mockTaggingRecordCreatedEvent();
  setupChannel(event);

  // Fire a TaggerSelfModified event without creating any tagging record.
  // The handler should early-return with a log warning, no crash.
  const correctionEvent = changetype<TaggerSelfModified>(buildCorrectionEvent(APPEND_ACTION, 30));

  handleTaggerSelfModified(correctionEvent);

  // Verify no operation was created for this event.
  const operationId = buildTaggingRecordOperationId(correctionEvent);
  const operation = TaggingRecordOperation.load(operationId);
  assert(changetype<i32>(operation) === 0, "No operation should be created for a non-existent tagging record");

  clearStore();
});
