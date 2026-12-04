import { Address, BigDecimal, Bytes, BigInt as GraphBigInt, log, store } from "@graphprotocol/graph-ts";
import { ensureAdministrator } from "../entities/Administrator";
import { ensureChannel, repairChannelMetadata } from "../entities/Channel";
import { ensureChannelAdmin } from "../entities/ChannelAdmin";
import { ensureChannelApiPolicyForChannel } from "../entities/ChannelApi";
import { ensurePlatform, updateChannelCount } from "../entities/Platform";
import { ensureRelease } from "../entities/Release";
import { ensureUser, updateUserChannelOwnership } from "../entities/User";
import {
  ChannelAdded,
  ChannelLockToggled,
  ETSAccessControls,
  Initialized,
  PlatformSet,
  ReleaseAddressesEmitted,
  RoleGranted,
  RoleRevoked,
  Upgraded,
} from "../generated/ETSAccessControls/ETSAccessControls";
import { Channel } from "../generated/schema";
import { ETSChannel as ETSChannelTemplate } from "../generated/templates";
import { ETSChannel as ETSChannelContract } from "../generated/templates/ETSChannel/ETSChannel";

import { ADDED, PAUSED, UNPAUSED, ZERO } from "../utils/constants";
import { logCritical } from "../utils/logCritical";

const DEFAULT_ADMIN_ROLE = Bytes.fromHexString("0x0000000000000000000000000000000000000000000000000000000000000000");
const CHANNEL_ROLE_ADMIN = Bytes.fromHexString("0xceef0c25ed6578df50c5ed05e86b9a2fbef843ddc8e477a6712c47ac29939361");

export function handleInitialized(event: Initialized): void {
  const settings = ensureRelease();
  settings.etsAccessControls = event.address.toHexString();
  settings.etsAccessControlsVersion = GraphBigInt.fromI32(event.params.version);
  settings.etsAccessControlsVersionDate = event.block.timestamp;
  settings.save();
}

export function handleUpgraded(_event: Upgraded): void {}

export function handlePlatformSet(event: PlatformSet): void {
  const platform = ensurePlatform(event);
  if (platform) {
    platform.address = event.params.newAddress.toHexString();
    platform.save();
  }
}

export function handleChannelAdded(event: ChannelAdded): void {
  const channelAddress = event.params.channel;

  // Check if channel already exists
  let channel = Channel.load(channelAddress.toHex());
  if (channel !== null) {
    log.warning("[handleChannelAdded] Channel {} already exists - duplicate event detected", [
      channelAddress.toHexString(),
    ]);
    updateChannelCount(ADDED, event);
    return;
  }

  // FAT EVENT: Use event params for name/owner/creator (eliminates 3 eth_calls)
  // Note: isPaused and isChannelLocked still need eth_calls (have their own dedicated events)
  log.info("[handleChannelAdded] Creating channel {} from fat event data", [channelAddress.toHexString()]);

  // Create the ETSChannel template for event tracking
  ETSChannelTemplate.create(channelAddress);

  // Get name, owner, creator from fat event
  const channelName = event.params.name;
  const ownerAddress = event.params.owner;
  const creatorAddress = event.params.creator;

  // Still need eth_calls for lockedByProtocol and isPaused (they have their own events)
  const release = ensureRelease();
  const contract = ETSAccessControls.bind(Address.fromString(release.etsAccessControls));

  // Try to get locked status with fallback
  // WARNING: If this reverts, channel may show as unlocked when it's actually locked
  const isChannelLocked = contract.try_isChannelLocked(channelAddress);
  let lockedByProtocol = false;
  if (isChannelLocked.reverted) {
    logCritical("isChannelLocked reverted for {} - defaulting to unlocked (may be incorrect)", [
      channelAddress.toHexString(),
    ]);
  } else {
    lockedByProtocol = isChannelLocked.value;
  }

  // Get paused status from channel contract
  // WARNING: If this reverts, channel may show as unpaused when it's actually paused
  const channelContract = ETSChannelContract.bind(channelAddress);
  const isPausedByOwnerCall = channelContract.try_isPaused();
  let isPausedByOwner = false;
  if (isPausedByOwnerCall.reverted) {
    logCritical("isPausedByOwnerCall reverted for {} - defaulting to unpaused (may be incorrect)", [
      channelAddress.toHexString(),
    ]);
  } else {
    isPausedByOwner = isPausedByOwnerCall.value;
  }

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
  channel.ownerUser = ownerUser.id;

  const creatorUser = ensureUser(creatorAddress, event);
  channel.creatorUser = creatorUser.id;

  // Update User channel ownership statistics
  updateUserChannelOwnership(ownerAddress, creatorAddress, event);

  channel.save();

  const policyCall = channelContract.try_channelApiPolicy();
  if (policyCall.reverted) {
    logCritical("[handleChannelAdded] channelApiPolicy reverted for {} - leaving Channel API policy unconfigured", [
      channelAddress.toHexString(),
    ]);
  } else if (!policyCall.value.equals(Address.zero())) {
    ensureChannelApiPolicyForChannel(channelAddress, policyCall.value, event);
  }

  updateChannelCount(ADDED, event);
}

export function handleChannelToggled(event: ChannelLockToggled): void {
  const channel = ensureChannel(event.params.channel, event);
  if (channel) {
    channel.lockedByProtocol = !channel.lockedByProtocol;
    channel.save();

    const action = channel.lockedByProtocol === true ? PAUSED : UNPAUSED;
    updateChannelCount(action, event);
  }
}

export function handleRoleGranted(event: RoleGranted): void {
  if (event.params.role.equals(DEFAULT_ADMIN_ROLE)) {
    ensureAdministrator(event.params.account, event);
  }

  if (event.params.role.equals(CHANNEL_ROLE_ADMIN)) {
    ensureChannelAdmin(event.params.account, event);
  }
}

export function handleRoleRevoked(event: RoleRevoked): void {
  if (event.params.role.equals(DEFAULT_ADMIN_ROLE)) {
    const administrator = ensureAdministrator(event.params.account, event);
    if (administrator) {
      store.remove("Administrator", administrator.id);
    }
  }
  if (event.params.role.equals(CHANNEL_ROLE_ADMIN)) {
    const channelAdmin = ensureChannelAdmin(event.params.account, event);
    if (channelAdmin) {
      store.remove("ChannelAdmin", channelAdmin.id);
    }
  }
}

export function handleReleaseAddressesEmitted(event: ReleaseAddressesEmitted): void {
  const release = ensureRelease();

  // Update all address fields from the event
  // Note: ClankerAddressHelper was removed in Issue #557 (Sequential Tag ID Architecture)
  release.ets = event.params.ets.toHexString();
  release.etsAccessControls = event.params.etsAccessControls.toHexString();
  release.etsToken = event.params.etsToken.toHexString();
  release.etsTarget = event.params.etsTarget.toHexString();
  release.weth = event.params.weth.toHexString();

  // Update version timestamps to event block
  release.etsVersionDate = event.block.timestamp;
  release.etsAccessControlsVersionDate = event.block.timestamp;
  release.etsTokenVersionDate = event.block.timestamp;
  release.etsTargetVersionDate = event.block.timestamp;

  release.save();

  log.info("ReleaseAddressesEmitted: Updated Release entity with addresses - ETS: {}, Token: {}, Target: {}", [
    release.ets,
    release.etsToken,
    release.etsTarget,
  ]);

  // Bootstrap + metadata resync for known critical channels.
  //
  // When to edit `criticalChannels` below: add an entry the first time a new
  // flagship channel is registered onchain. The list needs a subgraph redeploy
  // to take effect. Channels NOT in the list still self-heal organically the
  // next time any event touches them via ensureChannel; this list just forces
  // early bootstrap on post-deploy resync for channels we cannot wait to be
  // organically re-referenced.
  //
  // Bootstrap is gated on `channelCountLifetime == 0` — if the subgraph has
  // previously indexed ChannelAdded events (normal backfill case), we skip the
  // create-and-bump path to avoid double-counting User.channelsOwned and
  // Platform.channelCount* against the original handler. Repair still runs
  // either way because it's metadata-only.
  const platform = ensurePlatform(event);
  const isFreshIndex = platform.channelCountLifetime.equals(ZERO);

  const accessControls = ETSAccessControls.bind(event.address);
  const criticalChannels = ["ETSChannel", "t4.ag", "t4ag", "Tagcaster", "TestChannel1", "TestChannel2"];

  for (let i = 0; i < criticalChannels.length; i++) {
    const channelName = criticalChannels[i];
    const addressCall = accessControls.try_getChannelAddressFromName(channelName);

    if (addressCall.reverted) {
      log.error(
        "[handleReleaseAddressesEmitted] getChannelAddressFromName REVERTED for '{}' — accessControls={} block={} tx={}",
        [channelName, event.address.toHexString(), event.block.number.toString(), event.transaction.hash.toHexString()],
      );
      continue;
    }

    const channelAddress = addressCall.value;
    if (channelAddress.equals(Address.zero())) {
      log.info("[handleReleaseAddressesEmitted] Channel '{}' not registered onchain — skipping", [channelName]);
      continue;
    }

    const existed = Channel.load(channelAddress.toHex()) !== null;

    if (!existed && isFreshIndex) {
      ensureChannel(channelAddress, event);
      updateChannelCount(ADDED, event);
      log.info("[handleReleaseAddressesEmitted] Bootstrapped '{}' at {}", [channelName, channelAddress.toHexString()]);
    } else if (!existed) {
      log.warning(
        "[handleReleaseAddressesEmitted] Channel '{}' at {} not yet indexed but Platform.channelCountLifetime > 0 — skipping bootstrap to avoid double-count; will self-heal on next channel-scoped event",
        [channelName, channelAddress.toHexString()],
      );
      continue;
    }

    // Always run the metadata refresh — idempotent for newly-created channels,
    // patches stale metadata for ones that already existed.
    repairChannelMetadata(channelAddress, event);
  }
}
