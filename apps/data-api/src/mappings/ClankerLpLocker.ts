import { BigDecimal, BigInt as GraphBigInt, log } from "@graphprotocol/graph-ts";
import { applyPlatformTradingFees, ensurePlatform } from "../entities/Platform";
import { getTagByCoinAddress } from "../entities/Tag";
import { ClaimedRewards } from "../generated/ClankerLpLocker/ClankerLpLocker";
import { Channel, User } from "../generated/schema";

const WEI_PER_ETH = BigDecimal.fromString("1000000000000000000");
const EXPECTED_REWARD_SLOTS: i32 = 4;

function toEthDecimal(wei: GraphBigInt): BigDecimal {
  return wei.toBigDecimal().div(WEI_PER_ETH);
}

/**
 * Handler for ClaimedRewards events from ClankerLpLockerFeeConversion.
 *
 * Clanker's LP locker hook auto-claims on every swap, so one ClaimedRewards event
 * fires per swap on factory-initialized pools. The delayed-claim semantic (current
 * swap's fees settle on the *next* swap's claim pass) is a consequence of this.
 *
 * Reward recipient order MUST match the ORDER of ETSToken._rewardSlots configured
 * via packages/contracts/scripts/deployment/configure-ets.ts — currently [CREATOR, MINTER, CHANNEL,
 * PROTOCOL]. BPS weights are runtime-reconfigurable via setRewardSlots; this
 * mapping depends only on the order, not the weights.
 *
 * With FeeIn.Both, fees can arrive in either currency0 or currency1, and the
 * locker converts where configured — so we sum both rewards0[] and rewards1[].
 */
export function handleClaimedRewards(event: ClaimedRewards): void {
  const coinAddress = event.params.token;

  const tag = getTagByCoinAddress(coinAddress);
  if (tag === null) {
    // Expected for non-ETS tokens; log.debug keeps the signal-to-noise ratio high.
    log.debug("ClaimedRewards event but no tag found for coin: {}", [coinAddress.toHexString()]);
    return;
  }

  const rewards0 = event.params.rewards0;
  const rewards1 = event.params.rewards1;

  // Surface unexpected reward-slot counts loudly — a mismatch here means
  // ETSToken._rewardSlots was reconfigured to a non-four-slot shape, and every
  // attribution downstream is now suspect.
  if (rewards0.length !== EXPECTED_REWARD_SLOTS || rewards1.length !== EXPECTED_REWARD_SLOTS) {
    log.warning(
      "Unexpected reward slot count for coin {} — rewards0.length={} rewards1.length={} (expected {}). Attribution may be partial.",
      [
        coinAddress.toHexString(),
        rewards0.length.toString(),
        rewards1.length.toString(),
        EXPECTED_REWARD_SLOTS.toString(),
      ],
    );
  }

  let creatorWei = GraphBigInt.fromI32(0);
  let minterWei = GraphBigInt.fromI32(0);
  let channelWei = GraphBigInt.fromI32(0);
  let protocolWei = GraphBigInt.fromI32(0);

  if (rewards0.length > 0) creatorWei = creatorWei.plus(rewards0[0]);
  if (rewards0.length > 1) minterWei = minterWei.plus(rewards0[1]);
  if (rewards0.length > 2) channelWei = channelWei.plus(rewards0[2]);
  if (rewards0.length > 3) protocolWei = protocolWei.plus(rewards0[3]);

  if (rewards1.length > 0) creatorWei = creatorWei.plus(rewards1[0]);
  if (rewards1.length > 1) minterWei = minterWei.plus(rewards1[1]);
  if (rewards1.length > 2) channelWei = channelWei.plus(rewards1[2]);
  if (rewards1.length > 3) protocolWei = protocolWei.plus(rewards1[3]);

  const creatorEth = toEthDecimal(creatorWei);
  const minterEth = toEthDecimal(minterWei);
  const channelEth = toEthDecimal(channelWei);
  const protocolEth = toEthDecimal(protocolWei);
  const totalEth = creatorEth.plus(minterEth).plus(channelEth).plus(protocolEth);

  log.info("ClaimedRewards breakdown for {} - creator: {} minter: {} channel: {} protocol: {} (ETH)", [
    coinAddress.toHexString(),
    creatorEth.toString(),
    minterEth.toString(),
    channelEth.toString(),
    protocolEth.toString(),
  ]);

  tag.totalFeesEth = tag.totalFeesEth.plus(totalEth);
  tag.creatorEarningsEth = tag.creatorEarningsEth.plus(creatorEth);
  tag.minterEarningsEth = tag.minterEarningsEth.plus(minterEth);
  tag.channelEarningsEth = tag.channelEarningsEth.plus(channelEth);
  tag.protocolEarningsEth = tag.protocolEarningsEth.plus(protocolEth);
  tag.save();

  const creatorUser = User.load(tag.creatorUser);
  if (creatorUser) {
    creatorUser.creatorEarningsEth = creatorUser.creatorEarningsEth.plus(creatorEth);
    creatorUser.save();
  } else {
    log.warning("Creator User not found for tag: {}", [tag.id]);
  }

  // Creator and minter may be the same address — credited separately as distinct roles.
  if (tag.minter !== null) {
    const minterUser = User.load(tag.minter as string);
    if (minterUser) {
      minterUser.minterEarningsEth = minterUser.minterEarningsEth.plus(minterEth);
      minterUser.save();
    } else {
      log.warning("Minter User not found for tag: {}", [tag.id]);
    }
  }

  const channel = Channel.load(tag.channel);
  if (channel) {
    // Per-channel earnings: the channel's CHANNEL-role slice of this coin's
    // LP fees. Mirrors the owner-User accrual below, but keyed to the channel
    // so the channel detail page can show its own trading earnings.
    channel.channelEarningsEth = channel.channelEarningsEth.plus(channelEth);
    channel.save();

    const channelOwnerUser = User.load(channel.ownerUser);
    if (channelOwnerUser) {
      channelOwnerUser.channelEarningsEth = channelOwnerUser.channelEarningsEth.plus(channelEth);
      channelOwnerUser.save();
    } else {
      log.warning("Channel owner User not found for channel: {}", [channel.id]);
    }
  } else {
    log.warning("Channel not found for tag: {}", [tag.id]);
  }

  // Funnel the four-role platform aggregation through a single helper so the
  // deprecated `platformEarningsEth` alias can't drift from protocolEarningsEth.
  const platform = ensurePlatform(event);
  applyPlatformTradingFees(platform, creatorEth, minterEth, channelEth, protocolEth, totalEth);

  log.info("Updated aggregate earnings for TAG {} - total: {} ETH", [tag.id, totalEth.toString()]);
}
