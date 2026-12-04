import { BigDecimal, Bytes, log } from "@graphprotocol/graph-ts";
import { Address, BigInt as GraphBigInt, ethereum } from "@graphprotocol/graph-ts/index";
import { ensureChannel } from "../entities/Channel";
import { ensurePlatform } from "../entities/Platform";
import { ensureRelease } from "../entities/Release";
import { recordTagCreationSponsor } from "../entities/Sponsor";
import { ensureUser } from "../entities/User";
import { ETSToken } from "../generated/ETSToken/ETSToken";
import { Tag, TagByCoinAddress, TagByPoolId } from "../generated/schema";
import { arrayDiff } from "../utils/arrayDiff";
import { APPEND, CREATE, ONE, PLATFORM, REMOVE, ZERO } from "../utils/constants";
import { getTaggingFee } from "../utils/getTaggingFee";

/**
 * Load a Tag by its sequential ID, creating from contract data if not found.
 *
 * This follows the standard ensure[Entity] pattern used throughout the subgraph:
 * 1. Try to load from store
 * 2. If null, make eth_call to fetch from contract
 * 3. If eth_call reverts, create placeholder
 * 4. Always return non-null entity
 *
 * Original pattern from 2022 (af70d342), restored after regression in bd8168c8.
 */
export function ensureTag(tagId: string, event: ethereum.Event): Tag {
  let tag = Tag.load(tagId);

  if (tag === null && event) {
    // Get ETSToken contract address from Release
    const release = ensureRelease();
    const contract = ETSToken.bind(Address.fromString(release.etsToken));
    const tagCall = contract.try_getTagById(GraphBigInt.fromString(tagId));

    if (tagCall.reverted) {
      // Contract call failed - create placeholder with event data
      // This handles pruned testnet state or event ordering issues
      log.warning("getTagById reverted for {} - creating placeholder from event data", [tagId]);

      tag = new Tag(tagId);
      tag.coinAddress = null;
      tag.originalInput = "";
      tag.displayVersion = "";
      tag.machineName = "";
      tag.creator = event.transaction.from.toHexString();
      tag.creatorUser = ensureUser(event.transaction.from, event).id;
      tag.channel = Address.zero().toHexString();
      tag.timestamp = event.block.timestamp;
      tag.tagAppliedInTaggingRecord = ZERO;
      tag.tagRemovedFromTaggingRecord = ZERO;
      tag.platformRevenue = ZERO;
      // The tag exists on-chain (an event references it) but its coin is
      // unknown, so coinAddress is null and the status is REGISTERED.
      tag.status = "REGISTERED";
      tag.mintedAt = ZERO;
      tag.totalFeesEth = BigDecimal.zero();
      tag.creatorEarningsEth = BigDecimal.zero();
      tag.minterEarningsEth = BigDecimal.zero();
      tag.channelEarningsEth = BigDecimal.zero();
      tag.protocolEarningsEth = BigDecimal.zero();
      tag.volumeEth = BigDecimal.zero();
      tag.tradeCount = ZERO;
      tag.save();
    } else {
      // Contract call succeeded - create entity from contract data
      const tagData = tagCall.value;
      tag = new Tag(tagId);
      tag.coinAddress = tagData.coinAddress.equals(Address.zero())
        ? null
        : tagData.coinAddress.toHexString().toLowerCase();
      tag.originalInput = tagData.originalInput;
      tag.displayVersion = tagData.displayVersion;
      tag.machineName = tagData.machineName.startsWith("#") ? tagData.machineName.slice(1) : tagData.machineName;
      tag.creator = tagData.creator.toHexString();
      tag.creatorUser = ensureUser(tagData.creator, event).id;
      tag.channel = tagData.channel.toHexString();
      tag.timestamp = tagData.timestamp;

      // Initialize tracking fields
      tag.tagAppliedInTaggingRecord = ZERO;
      tag.tagRemovedFromTaggingRecord = ZERO;
      tag.platformRevenue = ZERO;
      tag.status = tag.coinAddress ? "TOKENIZED" : "REGISTERED";
      tag.mintedAt = tag.coinAddress ? event.block.timestamp : ZERO;
      tag.totalFeesEth = BigDecimal.zero();
      tag.creatorEarningsEth = BigDecimal.zero();
      tag.minterEarningsEth = BigDecimal.zero();
      tag.channelEarningsEth = BigDecimal.zero();
      tag.protocolEarningsEth = BigDecimal.zero();
      tag.volumeEth = BigDecimal.zero();
      tag.tradeCount = ZERO;
      tag.save();

      // Create lookup by coin address if available
      const coinAddr = tag.coinAddress;
      if (coinAddr) {
        const lookup = new TagByCoinAddress(coinAddr);
        lookup.tag = tagId;
        lookup.save();

        // The tag is created already TOKENIZED, so applyTokenizedState will
        // see wasTokenized and skip the count. Count the mint here instead.
        const platform = ensurePlatform(event);
        platform.mintedTagCount = platform.mintedTagCount.plus(ONE);
        platform.save();
      }

      log.info("Created Tag entity from contract: tagId={}, machineName={}", [tagId, tag.machineName]);
    }
  }

  return tag as Tag;
}

/**
 * Load a Tag by its coin address
 */
export function getTagByCoinAddress(coinAddress: Address): Tag | null {
  const lookup = TagByCoinAddress.load(coinAddress.toHexString().toLowerCase());
  if (lookup) {
    return Tag.load(lookup.tag);
  }
  return null;
}

/**
 * Create a new Tag entity from TagCreated event
 * The coinAddress is set later via handleTagCoinMinted or handleTagCoinDeployed
 */
export function createTag(
  tagId: GraphBigInt,
  originalInput: string,
  displayVersion: string,
  machineName: string,
  creator: Address,
  channel: Address,
  timestamp: GraphBigInt,
  event: ethereum.Event,
): void {
  // Use sequential tagId as the canonical ID
  const id = tagId.toString();

  // Create main Tag entity
  const tag = new Tag(id);
  // coinAddress will be set later via TagCoinMinted or TagCoinDeployed event
  tag.coinAddress = null;
  tag.originalInput = originalInput;
  tag.displayVersion = displayVersion;
  tag.machineName = machineName.startsWith("#") ? machineName.slice(1) : machineName;
  tag.creator = creator.toHexString();

  // Ensure User entity exists for creator
  const creatorUser = ensureUser(creator, event);
  tag.creatorUser = creatorUser.id;

  tag.channel = channel.toHexString();
  tag.timestamp = timestamp;
  tag.tagAppliedInTaggingRecord = ZERO;
  tag.tagRemovedFromTaggingRecord = ZERO;
  tag.platformRevenue = ZERO;

  // Initialize TAG coin lifecycle fields
  tag.status = "REGISTERED";
  tag.mintedAt = ZERO;

  // Initialize TAG coin trading earnings
  tag.totalFeesEth = BigDecimal.zero();
  tag.creatorEarningsEth = BigDecimal.zero();
  tag.minterEarningsEth = BigDecimal.zero();
  tag.channelEarningsEth = BigDecimal.zero();
  tag.protocolEarningsEth = BigDecimal.zero();

  // Initialize TAG coin trading statistics
  tag.volumeEth = BigDecimal.zero();
  tag.tradeCount = ZERO;

  // Gas cost tracking
  const gasPaidByUser = ensureUser(event.transaction.from, event);
  tag.creationGasPaidBy = gasPaidByUser.id;
  tag.creationGasPrice = event.transaction.gasPrice;
  const receipt = event.receipt;
  if (receipt) {
    tag.creationGasUsed = receipt.gasUsed;
    tag.creationGasCostWei = receipt.gasUsed.times(event.transaction.gasPrice);
  }

  tag.save();
  recordTagCreationSponsor(event.transaction.from, event);

  // Update Platform tag count
  const platform = ensurePlatform(event);
  platform.tagCount = platform.tagCount.plus(ONE);
  platform.save();
}

/**
 * Set the coin address for a Tag after Clanker deployment
 * Called from handleTagCoinDeployed
 *
 * This is the authoritative moment we know the coin is deployed, so we also
 * update status to TOKENIZED here. We can't rely on Clanker's TokenCreated event
 * because it may be processed before this event due to block ordering.
 */
export function setTagCoinAddress(tagId: GraphBigInt, coinAddress: Address, event: ethereum.Event): void {
  const id = tagId.toString();
  const tag = Tag.load(id);

  if (tag === null) {
    // Tag not found - could be event ordering issue or invalid tagId
    // Use log.warning (not log.error) to avoid halting the subgraph
    log.warning("Tag not found for coin deployment: tagId={} - skipping event", [id]);
    return;
  }

  applyTokenizedState(tag, coinAddress, event);
}

/**
 * Set the coin address for a Tag after user-initiated minting.
 * Called from handleTagCoinMinted.
 */
export function setTagCoinMinted(
  tagId: GraphBigInt,
  coinAddress: Address,
  minter: Address,
  mintChannel: Address,
  event: ethereum.Event,
): void {
  const id = tagId.toString();
  // Use ensureTag (not Tag.load) to handle event ordering — creates from contract data if missing
  const tag = ensureTag(id, event);

  tag.minter = ensureUser(minter, event).id;
  tag.mintChannel = ensureChannel(mintChannel, event).id;
  applyTokenizedState(tag, coinAddress, event);
}

export function applyTokenizedState(tag: Tag, coinAddress: Address, event: ethereum.Event): void {
  const coinAddressHex = coinAddress.toHexString().toLowerCase();
  const wasTokenized = tag.status == "TOKENIZED";

  tag.coinAddress = coinAddressHex;
  tag.status = "TOKENIZED";
  tag.mintedAt = event.block.timestamp;
  tag.mintTxHash = event.transaction.hash.toHexString();
  tag.save();

  // Create lookup by coin address for swap events
  const lookup = new TagByCoinAddress(coinAddressHex);
  lookup.tag = tag.id;
  lookup.save();

  if (!wasTokenized) {
    const platform = ensurePlatform(event);
    platform.mintedTagCount = platform.mintedTagCount.plus(ONE);
    platform.save();
  }

  log.info("Set coin address for tag: tagId={}, coinAddress={}, status=TOKENIZED", [tag.id, coinAddressHex]);
}

export function createTagByPoolId(poolId: Bytes, tagId: string): void {
  const byPoolId = new TagByPoolId(poolId.toHexString());
  byPoolId.tag = tagId;
  byPoolId.save();
}

export function getTagByPoolId(poolId: Bytes): Tag | null {
  const byPoolId = TagByPoolId.load(poolId.toHexString());
  if (byPoolId) {
    return Tag.load(byPoolId.tag);
  }
  return null;
}

function updateTagRevenue(tag: Tag, platformFee: GraphBigInt): void {
  tag.tagAppliedInTaggingRecord = tag.tagAppliedInTaggingRecord.plus(ONE);
  // In MVP, 100% goes to platform
  tag.platformRevenue = tag.platformRevenue.plus(platformFee);
  tag.save();
}

export function updateTaggingRecordStats(
  newTagIds: string[] | null,
  previousTagIds: string[] | null,
  action: GraphBigInt,
  event: ethereum.Event,
): void {
  if (newTagIds && previousTagIds) {
    const platformFee = getTaggingFee(PLATFORM);

    if (action === CREATE) {
      for (let i = 0; i < newTagIds.length; i++) {
        const tag = ensureTag(newTagIds[i], event);
        if (tag) {
          updateTagRevenue(tag, platformFee);
        }
      }
    }

    if (action === APPEND) {
      const appendedTagIds = arrayDiff(newTagIds, previousTagIds);
      for (let i = 0; i < appendedTagIds.length; i++) {
        const tag = ensureTag(appendedTagIds[i], event);
        if (tag) {
          updateTagRevenue(tag, platformFee);
        }
      }
    }

    if (action === REMOVE) {
      const removedTagIds = arrayDiff(previousTagIds, newTagIds);
      for (let i = 0; i < removedTagIds.length; i++) {
        const tag = ensureTag(removedTagIds[i], event);
        if (tag) {
          tag.tagRemovedFromTaggingRecord = tag.tagRemovedFromTaggingRecord.plus(ONE);
          tag.save();
        }
      }
    }
  }
}
