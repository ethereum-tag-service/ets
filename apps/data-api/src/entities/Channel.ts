import { Address, BigDecimal, BigInt as GraphBigInt, ethereum, log } from "@graphprotocol/graph-ts";
import { ensureGlobalSettings } from "../entities/GlobalSettings";
import { ensureRelease } from "../entities/Release";
import { ensureTag } from "../entities/Tag";
import { ensureUser, updateUserChannelOwnership } from "../entities/User";
import { ETSAccessControls } from "../generated/ETSAccessControls/ETSAccessControls";
import { TagCreated } from "../generated/ETSToken/ETSToken";
import { Channel, Release, Tag, User } from "../generated/schema";
import { ETSChannel as ETSChannelTemplate } from "../generated/templates";
import { ETSChannel as ETSChannelContract } from "../generated/templates/ETSChannel/ETSChannel";
import { arrayDiff } from "../utils/arrayDiff";
import { APPEND, CHANNEL, CREATE, REMOVE, ZERO, ZERO_ADDRESS } from "../utils/constants";
import { getTaggingFee } from "../utils/getTaggingFee";
import { logCritical } from "../utils/logCritical";
import { ensureChannelApiPolicyForChannel } from "./ChannelApi";

function initializeChannelApiPolicy(
  channelAddress: Address,
  channelContract: ETSChannelContract,
  event: ethereum.Event,
): void {
  const policyCall = channelContract.try_channelApiPolicy();
  if (policyCall.reverted) {
    logCritical("channelApiPolicy reverted for {} - leaving Channel API policy unconfigured", [
      channelAddress.toString(),
    ]);
    return;
  }

  if (policyCall.value.equals(Address.zero())) {
    return;
  }

  ensureChannelApiPolicyForChannel(channelAddress, policyCall.value, event);
}

export function ensureChannel(channelAddress: Address, event: ethereum.Event): Channel {
  let channel = Channel.load(channelAddress.toHex());
  const release = ensureRelease();

  log.info("*********[ensureChannel] Called for channel: {}", [channelAddress.toHexString()]);
  log.info("[ensureChannel] Release etsAccessControls value: '{}'", [release.etsAccessControls]);

  if (channel === null && release && event) {
    // Create the ETSChannel template for event tracking
    ETSChannelTemplate.create(channelAddress);
    log.info("[ensureChannel] About to bind ETSAccessControls to address: '{}'", [release.etsAccessControls]);
    const contract = ETSAccessControls.bind(Address.fromString(release.etsAccessControls));

    // Try to get channel name with fallback
    const contractToNameCall = contract.try_channelContractToName(channelAddress);
    let channelName = "Unknown Channel"; // fallback
    if (contractToNameCall.reverted) {
      logCritical("channelContractToName reverted for {} - using fallback name", [channelAddress.toString()]);
    } else {
      channelName = contractToNameCall.value;
    }

    // Try to get locked status with fallback
    const isChannelLocked = contract.try_isChannelLocked(channelAddress);
    let lockedByProtocol = false; // fallback to not locked
    if (isChannelLocked.reverted) {
      logCritical("isChannelLocked reverted for {} - using fallback false", [channelAddress.toString()]);
    } else {
      lockedByProtocol = isChannelLocked.value;
    }

    let ownerAddress = Address.zero();
    let creatorAddress = Address.zero();
    let isPausedByOwner = false;

    // This is a ChannelFactory contract. Let's fetch some onchain values.
    const channelContract = ETSChannelContract.bind(channelAddress);
    const getOwnerCall = channelContract.try_getOwner();
    if (getOwnerCall.reverted) {
      logCritical("getOwnerCall reverted for {}", [channelAddress.toString()]);
      ownerAddress = Address.zero();
    } else {
      const fetchedOwner = getOwnerCall.value;
      // Only use if not zero address
      if (!fetchedOwner.equals(Address.zero())) {
        ownerAddress = fetchedOwner;
      } else {
        ownerAddress = Address.zero();
      }
    }

    const getCreatorCall = channelContract.try_getCreator();
    if (getCreatorCall.reverted) {
      logCritical("getCreatorCall reverted for {}", [channelAddress.toString()]);
      creatorAddress = Address.zero();
    } else {
      const fetchedCreator = getCreatorCall.value;
      // Only use if not zero address
      if (!fetchedCreator.equals(Address.zero())) {
        creatorAddress = fetchedCreator;
      } else {
        creatorAddress = Address.zero();
      }
    }
    const isPausedByOwnerCall = channelContract.try_isPaused();
    if (isPausedByOwnerCall.reverted) {
      logCritical("isPausedByOwnerCall reverted for {}", [channelAddress.toString()]);
      isPausedByOwner = false;
    } else {
      isPausedByOwner = isPausedByOwnerCall.value;
    }

    log.info("**************[ensureChannel] Fetched owner: {}, creator: {}, paused: {}", [
      ownerAddress.toHexString(),
      creatorAddress.toHexString(),
      isPausedByOwner ? "true" : "false",
    ]);

    channel = new Channel(channelAddress.toHex());
    channel.name = channelName;
    channel.lockedByProtocol = lockedByProtocol;
    channel.owner = ownerAddress.toHexString();
    channel.creator = creatorAddress.toHexString();
    channel.pausedByOwner = isPausedByOwner;
    channel.firstSeen = event.block.timestamp;
    channel.tagsPublished = ZERO;
    channel.tagsApplied = ZERO;
    channel.tagsRemoved = ZERO;
    channel.taggingRecordsPublished = ZERO;
    channel.taggingRecordTxns = ZERO;
    channel.publishedTagsAddedToTaggingRecords = ZERO;
    channel.publishedTagsRemovedFromTaggingRecords = ZERO;
    channel.publishedTagsTaggingFeeRevenue = ZERO;
    channel.channelEarningsEth = BigDecimal.zero();
    channel.taggingRecordsFeeSponsored = ZERO;
    channel.totalTaggingFeesSponsoredWei = ZERO;
    channel.totalTargetDataFeesSponsoredWei = ZERO;
    channel.totalProtocolFeesSponsoredWei = ZERO;
    channel.acceptedAttributionModes = [];
    channel.provenanceTier = "UNCONFIGURED";

    // Ensure User entities exist for owner and creator
    const ownerUser = ensureUser(ownerAddress, event);
    channel.ownerUser = ownerUser.id; // Reference to User entity

    const creatorUser = ensureUser(creatorAddress, event);
    channel.creatorUser = creatorUser.id; // Reference to User entity

    // Update User channel ownership statistics
    updateUserChannelOwnership(ownerAddress, creatorAddress, event);

    channel.save();
    initializeChannelApiPolicy(channelAddress, channelContract, event);
  }

  // If channel is still null, something went wrong (likely Release.load failed)
  if (channel === null) {
    logCritical("Failed to create channel {} - Release or event was null", [channelAddress.toString()]);
    throw new Error(`Failed to create channel ${channelAddress.toHex()} - Release or event was null`);
  }

  return channel as Channel;
}

export function updateChannelTagStats(channelAddress: Address, event: TagCreated): void {
  const channel = ensureChannel(channelAddress, event);

  if (channel) {
    channel.tagsPublished = channel.tagsPublished.plus(GraphBigInt.fromI32(1));
    channel.save();
  }
}

function updateChannelRevenue(channel: Channel, tag: Tag, channelFee: GraphBigInt): void {
  channel.taggingRecordTxns = channel.taggingRecordTxns.plus(GraphBigInt.fromI32(1));

  const channelBytes = Address.fromString(channel.id);
  const tagChannelBytes = Address.fromString(tag.channel);

  if (channelBytes.equals(tagChannelBytes)) {
    channel.publishedTagsAddedToTaggingRecords = channel.publishedTagsAddedToTaggingRecords.plus(
      GraphBigInt.fromI32(1),
    );
    channel.publishedTagsTaggingFeeRevenue = channel.publishedTagsTaggingFeeRevenue.plus(channelFee);
  }
  channel.save();
}

export function updateChannelTaggingRecordStats(
  channelAddress: Address,
  newTagIds: string[] | null,
  previousTagIds: string[] | null,
  action: GraphBigInt,
  event: ethereum.Event,
): void {
  if (!newTagIds || !previousTagIds) return;

  const channel = ensureChannel(channelAddress, event);
  const channelFee = getTaggingFee(CHANNEL);

  if (action === CREATE) {
    channel.taggingRecordsPublished = channel.taggingRecordsPublished.plus(GraphBigInt.fromI32(1));
    channel.tagsApplied = channel.tagsApplied.plus(GraphBigInt.fromI32(newTagIds.length));

    for (let i = 0; i < newTagIds.length; i++) {
      const tag = ensureTag(newTagIds[i], event);
      updateChannelRevenue(channel, tag, channelFee);
    }
  }

  if (action === APPEND) {
    const appendedTagIds = arrayDiff(newTagIds, previousTagIds);
    channel.tagsApplied = channel.tagsApplied.plus(GraphBigInt.fromI32(appendedTagIds.length));

    for (let i = 0; i < appendedTagIds.length; i++) {
      const tag = ensureTag(appendedTagIds[i], event);
      updateChannelRevenue(channel, tag, channelFee);
    }
  }

  if (action === REMOVE) {
    const removedTagIds = arrayDiff(previousTagIds, newTagIds);
    channel.tagsRemoved = channel.tagsRemoved.plus(GraphBigInt.fromI32(removedTagIds.length));

    for (let i = 0; i < removedTagIds.length; i++) {
      const tag = ensureTag(removedTagIds[i], event);
      if (tag.channel === channel.id) {
        channel.publishedTagsRemovedFromTaggingRecords = channel.publishedTagsRemovedFromTaggingRecords.plus(
          GraphBigInt.fromI32(1),
        );
      }
    }
    channel.save();
  }
}

/**
 * Operation-level channel fee sponsorship: counts one fee-sponsored operation
 * when the operation's protocol fee (tagging + target-data) is non-zero and
 * adds its tagging fee. Target-data wei is added once per TargetDataFeeAccrued
 * by applyChannelTargetDataFeeSponsorship, so it is not added here.
 */
export function applyChannelFeeSponsorship(
  channelAddress: Address,
  taggingFeeWei: GraphBigInt,
  targetDataFeeWei: GraphBigInt,
  event: ethereum.Event,
): void {
  if (taggingFeeWei.equals(ZERO) && targetDataFeeWei.equals(ZERO)) {
    return;
  }

  const channel = ensureChannel(channelAddress, event);
  channel.taggingRecordsFeeSponsored = channel.taggingRecordsFeeSponsored.plus(GraphBigInt.fromI32(1));
  channel.totalTaggingFeesSponsoredWei = channel.totalTaggingFeesSponsoredWei.plus(taggingFeeWei);
  channel.totalProtocolFeesSponsoredWei = channel.totalProtocolFeesSponsoredWei.plus(taggingFeeWei);
  channel.save();
}

/** Adds one TargetDataFeeAccrued amount paid from the channel balance. */
export function applyChannelTargetDataFeeSponsorship(
  channelAddress: Address,
  targetDataFeeWei: GraphBigInt,
  event: ethereum.Event,
): void {
  if (targetDataFeeWei.equals(ZERO)) {
    return;
  }

  const channel = ensureChannel(channelAddress, event);
  channel.totalTargetDataFeesSponsoredWei = channel.totalTargetDataFeesSponsoredWei.plus(targetDataFeeWei);
  channel.totalProtocolFeesSponsoredWei = channel.totalProtocolFeesSponsoredWei.plus(targetDataFeeWei);
  channel.save();
}

/**
 * Surgical metadata refresh for an existing Channel entity.
 *
 * Use case: when a redeploy leaves channels with empty/placeholder names (e.g., because
 * ensureChannel's eth_calls resolved against a stale Release entity), this function
 * re-reads metadata from the correct contract state and patches ONLY the metadata
 * fields. Counters, firstSeen, and User ownership stats are intentionally untouched
 * to avoid corrupting accrued state.
 *
 * Called from handleReleaseAddressesEmitted to piggyback on the admin-run emit script.
 *
 * If the channel doesn't exist yet, this is a no-op — creation happens via
 * handleChannelAdded or ensureChannel fallbacks.
 *
 * Each try_ call is independent: one revert doesn't abort the rest.
 */
export function repairChannelMetadata(channelAddress: Address, event: ethereum.Event): void {
  const channel = Channel.load(channelAddress.toHex());
  if (channel === null) {
    log.info("[repairChannelMetadata] Channel {} not found — skipping", [channelAddress.toHexString()]);
    return;
  }

  const release = ensureRelease();
  if (release.etsAccessControls.length === 0) {
    // This is the exact state the function exists to fix — if we hit it here,
    // the emit-release-addresses upstream ordering is broken. Escalate.
    log.error(
      "[repairChannelMetadata] Release.etsAccessControls is empty for channel {} at block {} — bootstrap ordering broken",
      [channelAddress.toHexString(), event.block.number.toString()],
    );
    return;
  }

  const addr = channelAddress.toHexString();
  const accessControls = ETSAccessControls.bind(Address.fromString(release.etsAccessControls));
  const channelContract = ETSChannelContract.bind(channelAddress);

  const nameCall = accessControls.try_channelContractToName(channelAddress);
  if (nameCall.reverted) {
    log.warning("[repairChannelMetadata] channelContractToName reverted for {}", [addr]);
  } else if (nameCall.value.length > 0) {
    channel.name = nameCall.value;
  }

  const lockedCall = accessControls.try_isChannelLocked(channelAddress);
  if (lockedCall.reverted) {
    log.warning("[repairChannelMetadata] isChannelLocked reverted for {}", [addr]);
  } else {
    channel.lockedByProtocol = lockedCall.value;
  }

  // Owner / creator: update pointer only; User.channelsOwned/channelsCreated counters
  // are deliberately untouched (they belong to handleChannelAdded's create path).
  const ownerCall = channelContract.try_getOwner();
  if (ownerCall.reverted) {
    log.warning("[repairChannelMetadata] getOwner reverted for {}", [addr]);
  } else if (!ownerCall.value.equals(Address.zero())) {
    channel.owner = ownerCall.value.toHexString();
    const ownerUser = ensureUser(ownerCall.value, event);
    channel.ownerUser = ownerUser.id;
  }

  const creatorCall = channelContract.try_getCreator();
  if (creatorCall.reverted) {
    log.warning("[repairChannelMetadata] getCreator reverted for {}", [addr]);
  } else if (!creatorCall.value.equals(Address.zero())) {
    channel.creator = creatorCall.value.toHexString();
    const creatorUser = ensureUser(creatorCall.value, event);
    channel.creatorUser = creatorUser.id;
  }

  const pausedCall = channelContract.try_isPaused();
  if (pausedCall.reverted) {
    log.warning("[repairChannelMetadata] isPaused reverted for {}", [addr]);
  } else {
    channel.pausedByOwner = pausedCall.value;
  }

  channel.save();
  log.info("[repairChannelMetadata] Repaired {} (name={})", [channel.id, channel.name]);
}

export function reverseChannelFeeSponsorship(
  channelAddress: Address,
  taggingFeeWei: GraphBigInt,
  event: ethereum.Event,
): void {
  if (taggingFeeWei.equals(ZERO)) {
    return;
  }

  const channel = ensureChannel(channelAddress, event);

  if (channel.taggingRecordsFeeSponsored.lt(GraphBigInt.fromI32(1))) {
    log.warning("[reverseChannelFeeSponsorship] Underflow prevented: taggingRecordsFeeSponsored is {} for {}", [
      channel.taggingRecordsFeeSponsored.toString(),
      channelAddress.toHexString(),
    ]);
    return;
  }
  if (channel.totalTaggingFeesSponsoredWei.lt(taggingFeeWei)) {
    log.warning("[reverseChannelFeeSponsorship] Underflow prevented: totalTaggingFeesSponsoredWei {} < {} for {}", [
      channel.totalTaggingFeesSponsoredWei.toString(),
      taggingFeeWei.toString(),
      channelAddress.toHexString(),
    ]);
    return;
  }

  channel.taggingRecordsFeeSponsored = channel.taggingRecordsFeeSponsored.minus(GraphBigInt.fromI32(1));
  channel.totalTaggingFeesSponsoredWei = channel.totalTaggingFeesSponsoredWei.minus(taggingFeeWei);
  channel.totalProtocolFeesSponsoredWei = channel.totalProtocolFeesSponsoredWei.minus(taggingFeeWei);
  channel.save();
}
