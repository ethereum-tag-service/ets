import { BigDecimal, BigInt as GraphBigInt, store } from "@graphprotocol/graph-ts";
import { assert, clearStore, test } from "matchstick-as/assembly/index";
import { handleClaimedRewards } from "../../src/mappings/ClankerLpLocker";
import { handleTagCoinDeployed, handleTagCreated } from "../../src/mappings/ETSToken";
import {
  mockETSAccessControlsChannelLocked,
  mockETSAccessControlsChannelName,
  mockETSChannelCreator,
  mockETSChannelOwner,
  mockETSChannelPaused,
} from "../shared/contract-mocks";
import { mockClaimedRewardsEvent, mockClaimedRewardsEventWithRewards } from "../shared/events/clanker";
import { mockTagCoinDeployedEvent, mockTagCreatedEvent } from "../shared/events/ets-token";
import {
  CHANNEL_ADDRESS,
  CHANNEL_OWNER_ADDRESS,
  CREATOR_ADDRESS,
  DEFAULT_REWARDS_0,
  DEFAULT_REWARDS_1,
  DEFAULT_TAG_ID,
  TAG_COIN_ADDRESS,
} from "../shared/fixtures";

const WEI_PER_ETH = BigDecimal.fromString("1000000000000000000");

function toEthString(wei: GraphBigInt): string {
  return wei.toBigDecimal().div(WEI_PER_ETH).toString();
}

function setupChannelMocks(): void {
  mockETSAccessControlsChannelName();
  mockETSAccessControlsChannelLocked();
  mockETSChannelOwner();
  mockETSChannelCreator();
  mockETSChannelPaused();
}

function setupTagWithCoin(): void {
  setupChannelMocks();
  handleTagCreated(mockTagCreatedEvent());
  handleTagCoinDeployed(mockTagCoinDeployedEvent());
}

// Swap tracking remains disabled in the manifest; these tests target only TokenCreated/ClaimedRewards flows.

test("handleClaimedRewards fans out earnings to tag, users, and platform across all four roles", () => {
  clearStore();
  setupTagWithCoin();

  handleClaimedRewards(mockClaimedRewardsEvent());

  const tagId = DEFAULT_TAG_ID.toString();
  // Four-slot layout: [creator, minter, channel, protocol]
  const creatorWei = DEFAULT_REWARDS_0[0].plus(DEFAULT_REWARDS_1[0]);
  const minterWei = DEFAULT_REWARDS_0[1].plus(DEFAULT_REWARDS_1[1]);
  const channelWei = DEFAULT_REWARDS_0[2].plus(DEFAULT_REWARDS_1[2]);
  const protocolWei = DEFAULT_REWARDS_0[3].plus(DEFAULT_REWARDS_1[3]);
  const totalWei = creatorWei.plus(minterWei).plus(channelWei).plus(protocolWei);

  const creatorEth = toEthString(creatorWei);
  const minterEth = toEthString(minterWei);
  const channelEth = toEthString(channelWei);
  const protocolEth = toEthString(protocolWei);
  const totalEth = toEthString(totalWei);

  // Tag: all four role fields + sum invariant (totalFees = creator + minter + channel + protocol)
  assert.fieldEquals("Tag", tagId, "totalFeesEth", totalEth);
  assert.fieldEquals("Tag", tagId, "creatorEarningsEth", creatorEth);
  assert.fieldEquals("Tag", tagId, "minterEarningsEth", minterEth);
  assert.fieldEquals("Tag", tagId, "channelEarningsEth", channelEth);
  assert.fieldEquals("Tag", tagId, "protocolEarningsEth", protocolEth);

  // User-level credits (minter only credited when tag.minter is set — see separate test)
  assert.fieldEquals("User", CREATOR_ADDRESS.toHexString(), "creatorEarningsEth", creatorEth);
  assert.fieldEquals("User", CHANNEL_OWNER_ADDRESS.toHexString(), "channelEarningsEth", channelEth);

  // Channel entity accrues its own CHANNEL-role slice (distinct from the owner User credit above).
  assert.fieldEquals("Channel", CHANNEL_ADDRESS.toHexString(), "channelEarningsEth", channelEth);

  // Platform: full four-role breakdown + legacy alias invariant (platformEarningsEth == protocolEarningsEth)
  assert.fieldEquals("Platform", "ETSPlatform", "tradingFeesRevenueEth", totalEth);
  assert.fieldEquals("Platform", "ETSPlatform", "creatorEarningsEth", creatorEth);
  assert.fieldEquals("Platform", "ETSPlatform", "minterEarningsEth", minterEth);
  assert.fieldEquals("Platform", "ETSPlatform", "channelEarningsEth", channelEth);
  assert.fieldEquals("Platform", "ETSPlatform", "protocolEarningsEth", protocolEth);
  assert.fieldEquals("Platform", "ETSPlatform", "platformEarningsEth", protocolEth); // alias
  assert.fieldEquals("Platform", "ETSPlatform", "totalRevenueEth", totalEth);

  clearStore();
});

test("handleClaimedRewards tolerates short reward arrays (slot count mismatch warning path)", () => {
  clearStore();
  setupTagWithCoin();

  // Single-slot array — first entry goes to creator; minter/channel/protocol default to 0.
  const rewards0 = [GraphBigInt.fromString("1000000000000000000")];
  const rewards1 = new Array<GraphBigInt>();
  handleClaimedRewards(mockClaimedRewardsEventWithRewards(TAG_COIN_ADDRESS, rewards0, rewards1));

  const totalEth = toEthString(rewards0[0]);
  const tagId = DEFAULT_TAG_ID.toString();

  assert.fieldEquals("Tag", tagId, "totalFeesEth", totalEth);
  assert.fieldEquals("Tag", tagId, "creatorEarningsEth", totalEth); // index 0 = creator
  assert.fieldEquals("Tag", tagId, "minterEarningsEth", "0");
  assert.fieldEquals("Tag", tagId, "channelEarningsEth", "0");
  assert.fieldEquals("Tag", tagId, "protocolEarningsEth", "0");

  assert.fieldEquals("Platform", "ETSPlatform", "tradingFeesRevenueEth", totalEth);
  assert.fieldEquals("Platform", "ETSPlatform", "creatorEarningsEth", totalEth);
  assert.fieldEquals("Platform", "ETSPlatform", "protocolEarningsEth", "0");
  assert.fieldEquals("Platform", "ETSPlatform", "platformEarningsEth", "0"); // alias mirrors protocol

  clearStore();
});

test("handleClaimedRewards supports zero rewards (four-slot shape)", () => {
  clearStore();
  setupTagWithCoin();

  const zero = GraphBigInt.fromI32(0);
  const rewards0 = [zero, zero, zero, zero];
  const rewards1 = [zero, zero, zero, zero];

  handleClaimedRewards(mockClaimedRewardsEventWithRewards(TAG_COIN_ADDRESS, rewards0, rewards1));

  const tagId = DEFAULT_TAG_ID.toString();
  assert.fieldEquals("Tag", tagId, "totalFeesEth", "0");
  assert.fieldEquals("Tag", tagId, "protocolEarningsEth", "0");
  assert.fieldEquals("Platform", "ETSPlatform", "tradingFeesRevenueEth", "0");
  assert.fieldEquals("Platform", "ETSPlatform", "platformEarningsEth", "0");

  clearStore();
});

test("handleClaimedRewards tolerates missing creator user", () => {
  clearStore();
  setupTagWithCoin();

  store.remove("User", CREATOR_ADDRESS.toHexString());

  handleClaimedRewards(mockClaimedRewardsEvent());

  // Four-slot total: creator + minter + channel + protocol, across both currency arrays.
  const totalWei = DEFAULT_REWARDS_0[0]
    .plus(DEFAULT_REWARDS_0[1])
    .plus(DEFAULT_REWARDS_0[2])
    .plus(DEFAULT_REWARDS_0[3])
    .plus(DEFAULT_REWARDS_1[0])
    .plus(DEFAULT_REWARDS_1[1])
    .plus(DEFAULT_REWARDS_1[2])
    .plus(DEFAULT_REWARDS_1[3]);
  const totalEth = toEthString(totalWei);

  assert.fieldEquals("Tag", DEFAULT_TAG_ID.toString(), "totalFeesEth", totalEth);
  assert.fieldEquals("Platform", "ETSPlatform", "tradingFeesRevenueEth", totalEth);
  assert.notInStore("User", CREATOR_ADDRESS.toHexString());

  clearStore();
});

test("handleClaimedRewards tolerates missing channel", () => {
  clearStore();
  setupTagWithCoin();

  store.remove("Channel", CHANNEL_ADDRESS.toHexString());

  handleClaimedRewards(mockClaimedRewardsEvent());

  const totalWei = DEFAULT_REWARDS_0[0]
    .plus(DEFAULT_REWARDS_0[1])
    .plus(DEFAULT_REWARDS_0[2])
    .plus(DEFAULT_REWARDS_0[3])
    .plus(DEFAULT_REWARDS_1[0])
    .plus(DEFAULT_REWARDS_1[1])
    .plus(DEFAULT_REWARDS_1[2])
    .plus(DEFAULT_REWARDS_1[3]);
  const totalEth = toEthString(totalWei);

  assert.fieldEquals("Tag", DEFAULT_TAG_ID.toString(), "totalFeesEth", totalEth);
  assert.fieldEquals("Platform", "ETSPlatform", "tradingFeesRevenueEth", totalEth);
  assert.notInStore("Channel", CHANNEL_ADDRESS.toHexString());

  clearStore();
});
