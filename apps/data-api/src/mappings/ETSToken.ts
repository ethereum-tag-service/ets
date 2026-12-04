import { BigInt as GraphBigInt, log } from "@graphprotocol/graph-ts";
import { updateChannelTagStats } from "../entities/Channel";
import { updateCreatorTagStats } from "../entities/Creator";
import { ensureGlobalSettings } from "../entities/GlobalSettings";
import { updatePlatformGasCosts } from "../entities/Platform";
import { ensureRelease } from "../entities/Release";
import { createTag, setTagCoinAddress, setTagCoinMinted } from "../entities/Tag";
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
} from "../generated/ETSToken/ETSToken";

export function handleInitialized(event: Initialized): void {
  const settings = ensureRelease();
  settings.etsToken = event.address.toHexString();
  settings.etsTokenVersion = GraphBigInt.fromI32(event.params.version);
  settings.etsTokenVersionDate = event.block.timestamp;
  settings.save();
}

export function handleUpgraded(_event: Upgraded): void {}

export function handleTagMaxStringLengthSet(event: TagMaxStringLengthSet): void {
  const settings = ensureGlobalSettings();
  settings.tagMaxStringLength = event.params.maxStringLength;
  settings.save();
}

export function handleTagMinStringLengthSet(event: TagMinStringLengthSet): void {
  const settings = ensureGlobalSettings();
  settings.tagMinStringLength = event.params.minStringLength;
  settings.save();
}

export function handleETSCoreSet(_event: ETSCoreSet): void {}

export function handleAccessControlsSet(_event: AccessControlsSet): void {}

/**
 * Handle TagCreated event from ETSToken contract.
 * Creates a new Tag entity with REGISTERED status.
 * The coinAddress will be set later via handleTagCoinMinted or handleTagCoinDeployed.
 */
export function handleTagCreated(event: TagCreated): void {
  createTag(
    event.params.tagId,
    event.params.originalInput,
    event.params.displayVersion,
    event.params.machineName,
    event.params.creator,
    event.params.channel,
    event.params.timestamp,
    event,
  );

  // Update channel stats
  updateChannelTagStats(event.params.channel, event);

  // Update creator stats
  updateCreatorTagStats(event.params.creator, event);

  // Update platform gas costs
  const receipt = event.receipt;
  if (receipt) {
    const gasCostWei = receipt.gasUsed.times(event.transaction.gasPrice);
    updatePlatformGasCosts(gasCostWei, "tag", event);
  }
}

/**
 * Handle TagCoinDeployed event from ETSToken contract.
 * Called after Temporal Processor deploys the TAG coin via Clanker SDK
 * and calls ETSToken.setTagCoinAddress().
 *
 * This handler sets both coinAddress AND status=TOKENIZED, since this is
 * the authoritative moment we know deployment succeeded.
 */
export function handleTagCoinDeployed(event: TagCoinDeployed): void {
  setTagCoinAddress(event.params.tagId, event.params.coinAddress, event);
}

/**
 * Handle TagCoinMinted event from ETSToken contract.
 * Sets coinAddress/status=TOKENIZED and tracks minter + mintChannel.
 */
export function handleTagCoinMinted(event: TagCoinMinted): void {
  setTagCoinMinted(event.params.tagId, event.params.coinAddress, event.params.minter, event.params.mintChannel, event);
}
