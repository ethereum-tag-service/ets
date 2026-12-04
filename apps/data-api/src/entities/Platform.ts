import { Address, BigDecimal, BigInt as GraphBigInt, ethereum } from "@graphprotocol/graph-ts";
import { ensureGlobalSettings } from "../entities/GlobalSettings";
import { GlobalSettings, Platform } from "../generated/schema";
import { ADDED, ONE, PAUSED, UNPAUSED, ZERO, ZERO_ADDRESS } from "../utils/constants";

export function ensurePlatform(event: ethereum.Event | null): Platform {
  let platform = Platform.load("ETSPlatform");
  if (platform === null) {
    platform = new Platform("ETSPlatform");
    platform.address = ZERO_ADDRESS;
    if (event) {
      platform.firstSeen = event.block.timestamp;
    }

    // === ETS Registry ===
    platform.targetCount = ZERO;
    platform.tagCount = ZERO;
    platform.taggingRecordCount = ZERO;
    platform.channelCountActive = ZERO;
    platform.channelCountLifetime = ZERO;
    platform.taggerCount = ZERO;
    platform.creatorCount = ZERO;
    platform.sponsorCount = ZERO;

    // === Platform Revenue ===
    platform.taggingFeesRevenueEth = BigDecimal.zero();
    platform.tradingFeesRevenueEth = BigDecimal.zero();
    platform.targetDataFeesRevenueEth = BigDecimal.zero();
    platform.targetDataFeeCount = ZERO;
    platform.totalRevenueEth = BigDecimal.zero();

    // === TAG Coin Economy ===
    platform.mintedTagCount = ZERO;
    platform.totalVolumeEth = BigDecimal.zero();
    platform.totalTradeCount = ZERO;
    platform.traderCount = ZERO;

    // === Earnings Distribution ===
    platform.platformEarningsEth = BigDecimal.zero();
    platform.creatorEarningsEth = BigDecimal.zero();
    platform.minterEarningsEth = BigDecimal.zero();
    platform.channelEarningsEth = BigDecimal.zero();
    platform.protocolEarningsEth = BigDecimal.zero();

    // === Aggregate Gas Cost Tracking ===
    platform.totalTagCreationGasCostWei = ZERO;
    platform.totalTaggingGasCostWei = ZERO;
    platform.totalGasCostWei = ZERO;
    platform.totalGasCostEth = BigDecimal.zero();
    platform.totalTaggingFeesSponsoredWei = ZERO;
    platform.totalTargetDataFeesSponsoredWei = ZERO;

    platform.save();
  }
  return platform as Platform;
}

export function updateTargetCount(event: ethereum.Event): void {
  const platform = ensurePlatform(event);
  platform.targetCount = platform.targetCount.plus(ONE);
  platform.save();
}

// Wei to ETH conversion constant
const WEI_PER_ETH = BigDecimal.fromString("1000000000000000000");

function computeTotalRevenueEth(platform: Platform): BigDecimal {
  return platform.taggingFeesRevenueEth.plus(platform.targetDataFeesRevenueEth).plus(platform.tradingFeesRevenueEth);
}

/**
 * Apply one TargetDataFeeAccrued event: ETS Core accrues the target-data fee
 * to the platform treasury once per raw input carrying a non-empty envelope.
 * Read from the event, not derived, so it stays exact across fee changes.
 */
export function recordPlatformTargetDataFee(amountWei: GraphBigInt, event: ethereum.Event): void {
  const platform = ensurePlatform(event);
  platform.targetDataFeesRevenueEth = platform.targetDataFeesRevenueEth.plus(amountWei.toBigDecimal().div(WEI_PER_ETH));
  platform.targetDataFeeCount = platform.targetDataFeeCount.plus(ONE);
  platform.totalTargetDataFeesSponsoredWei = platform.totalTargetDataFeesSponsoredWei.plus(amountWei);
  platform.totalRevenueEth = computeTotalRevenueEth(platform);
  platform.save();
}

function updatePlatformRevenue(platform: Platform, tagIds: string[], settings: GlobalSettings): void {
  platform.taggingRecordCount = platform.taggingRecordCount.plus(ONE);

  if (tagIds && tagIds.length > 0) {
    // Calculate tagging fee in wei
    const feeWei = GraphBigInt.fromI32(tagIds.length).times(settings.taggingFee);
    // Convert to ETH and add to platform revenue
    const feeEth = feeWei.toBigDecimal().div(WEI_PER_ETH);
    platform.taggingFeesRevenueEth = platform.taggingFeesRevenueEth.plus(feeEth);
    platform.totalRevenueEth = computeTotalRevenueEth(platform);
  }
  platform.save();
}

export function updatePlatformTaggingRecordStats(tagIds: string[] | null, event: ethereum.Event): void {
  if (!tagIds) return;

  const platform = ensurePlatform(event);
  const settings = ensureGlobalSettings();
  updatePlatformRevenue(platform, tagIds, settings);
}

export function updateChannelCount(action: GraphBigInt, event: ethereum.Event): void {
  const platform = ensurePlatform(event);

  if (action === ADDED) {
    platform.channelCountLifetime = platform.channelCountLifetime.plus(ONE);
    platform.channelCountActive = platform.channelCountActive.plus(ONE);
  }

  if (action === PAUSED) {
    platform.channelCountActive = platform.channelCountActive.minus(ONE);
  }

  if (action === UNPAUSED) {
    platform.channelCountActive = platform.channelCountActive.plus(ONE);
  }
  platform.save();
}

export function updateTaggerCount(event: ethereum.Event): void {
  const platform = ensurePlatform(event);
  platform.taggerCount = platform.taggerCount.plus(ONE);
  platform.save();
}

export function updateCreatorCount(event: ethereum.Event): void {
  const platform = ensurePlatform(event);
  platform.creatorCount = platform.creatorCount.plus(ONE);
  platform.save();
}

/**
 * Update platform-level aggregate gas costs
 * @param gasCostWei - Gas cost in wei for this operation
 * @param operationType - Type of operation: "tag" | "tagging"
 * @param event - Ethereum event for context
 */
export function updatePlatformGasCosts(gasCostWei: GraphBigInt, operationType: string, event: ethereum.Event): void {
  const platform = ensurePlatform(event);

  if (operationType === "tag") {
    platform.totalTagCreationGasCostWei = platform.totalTagCreationGasCostWei.plus(gasCostWei);
  } else if (operationType === "tagging") {
    platform.totalTaggingGasCostWei = platform.totalTaggingGasCostWei.plus(gasCostWei);
  }

  // Update grand total
  platform.totalGasCostWei = platform.totalTagCreationGasCostWei.plus(platform.totalTaggingGasCostWei);

  // Convert to ETH for dashboard display
  platform.totalGasCostEth = platform.totalGasCostWei.toBigDecimal().div(WEI_PER_ETH);

  platform.save();
}

export function recordPlatformTaggingFeeSponsorship(taggingFeeWei: GraphBigInt, event: ethereum.Event): void {
  if (taggingFeeWei.equals(ZERO)) {
    return;
  }

  const platform = ensurePlatform(event);
  platform.totalTaggingFeesSponsoredWei = platform.totalTaggingFeesSponsoredWei.plus(taggingFeeWei);
  platform.save();
}

/**
 * Apply a trading-fee claim to the Platform aggregate in one place.
 *
 * Caller must pre-compute per-role ETH amounts and the total. This helper
 * enforces the Platform.platformEarningsEth == Platform.protocolEarningsEth
 * invariant for the deprecated alias so no upstream mutation site can let them
 * drift. Remove `platformEarningsEth` and this mirror logic when the legacy
 * alias is finally dropped.
 */
export function applyPlatformTradingFees(
  platform: Platform,
  creatorEth: BigDecimal,
  minterEth: BigDecimal,
  channelEth: BigDecimal,
  protocolEth: BigDecimal,
  totalEth: BigDecimal,
): void {
  platform.tradingFeesRevenueEth = platform.tradingFeesRevenueEth.plus(totalEth);
  platform.creatorEarningsEth = platform.creatorEarningsEth.plus(creatorEth);
  platform.minterEarningsEth = platform.minterEarningsEth.plus(minterEth);
  platform.channelEarningsEth = platform.channelEarningsEth.plus(channelEth);
  platform.protocolEarningsEth = platform.protocolEarningsEth.plus(protocolEth);
  // Deprecated alias: mirrors protocolEarningsEth. See schema.graphql.
  platform.platformEarningsEth = platform.platformEarningsEth.plus(protocolEth);
  platform.totalRevenueEth = computeTotalRevenueEth(platform);
  platform.save();
}
