import { Address, BigInt as GraphBigInt, ethereum } from "@graphprotocol/graph-ts";
import { TokenCreated } from "../../../src/generated/ClankerFactory/ClankerFactory";
import { ClaimedRewards } from "../../../src/generated/ClankerLpLocker/ClankerLpLocker";
import { buildBaseEvent } from "../event-base";
import {
  CLAIM_REWARDS_TX_HASH,
  CLANKER_FACTORY_ADDRESS,
  CLANKER_LP_LOCKER_ADDRESS,
  CREATOR_ADDRESS,
  DEFAULT_EXTENSIONS,
  DEFAULT_EXTENSIONS_SUPPLY,
  DEFAULT_POOL_ID,
  DEFAULT_REWARDS_0,
  DEFAULT_REWARDS_1,
  DEFAULT_REWARD_TOTAL_0,
  DEFAULT_REWARD_TOTAL_1,
  DEFAULT_STARTING_TICK,
  DEFAULT_TOKEN_CONTEXT,
  DEFAULT_TOKEN_IMAGE,
  DEFAULT_TOKEN_METADATA,
  DEFAULT_TOKEN_NAME,
  DEFAULT_TOKEN_SYMBOL,
  PLATFORM_ADDRESS,
  RELAYER_ADDRESS,
  TAG_COIN_ADDRESS,
  TOKEN_CREATED_TX_HASH,
  WETH_ADDRESS,
} from "../fixtures";

export function mockTokenCreatedEvent(
  logIndex: i32 = 1,
  tokenAddress: Address = TAG_COIN_ADDRESS,
  tokenContext: string = DEFAULT_TOKEN_CONTEXT,
): TokenCreated {
  const event = changetype<TokenCreated>(
    buildBaseEvent(CLANKER_FACTORY_ADDRESS, CREATOR_ADDRESS, TOKEN_CREATED_TX_HASH, logIndex),
  );
  event.parameters = new Array<ethereum.EventParam>();
  event.parameters.push(new ethereum.EventParam("msgSender", ethereum.Value.fromAddress(CREATOR_ADDRESS)));
  event.parameters.push(new ethereum.EventParam("tokenAddress", ethereum.Value.fromAddress(tokenAddress)));
  event.parameters.push(new ethereum.EventParam("tokenAdmin", ethereum.Value.fromAddress(CREATOR_ADDRESS)));
  event.parameters.push(new ethereum.EventParam("tokenImage", ethereum.Value.fromString(DEFAULT_TOKEN_IMAGE)));
  event.parameters.push(new ethereum.EventParam("tokenName", ethereum.Value.fromString(DEFAULT_TOKEN_NAME)));
  event.parameters.push(new ethereum.EventParam("tokenSymbol", ethereum.Value.fromString(DEFAULT_TOKEN_SYMBOL)));
  event.parameters.push(new ethereum.EventParam("tokenMetadata", ethereum.Value.fromString(DEFAULT_TOKEN_METADATA)));
  event.parameters.push(new ethereum.EventParam("tokenContext", ethereum.Value.fromString(tokenContext)));
  event.parameters.push(new ethereum.EventParam("startingTick", ethereum.Value.fromI32(DEFAULT_STARTING_TICK)));
  event.parameters.push(new ethereum.EventParam("poolHook", ethereum.Value.fromAddress(RELAYER_ADDRESS)));
  event.parameters.push(new ethereum.EventParam("poolId", ethereum.Value.fromFixedBytes(DEFAULT_POOL_ID)));
  event.parameters.push(new ethereum.EventParam("pairedToken", ethereum.Value.fromAddress(WETH_ADDRESS)));
  event.parameters.push(new ethereum.EventParam("locker", ethereum.Value.fromAddress(CLANKER_LP_LOCKER_ADDRESS)));
  event.parameters.push(new ethereum.EventParam("mevModule", ethereum.Value.fromAddress(RELAYER_ADDRESS)));
  event.parameters.push(
    new ethereum.EventParam("extensionsSupply", ethereum.Value.fromUnsignedBigInt(DEFAULT_EXTENSIONS_SUPPLY)),
  );
  event.parameters.push(new ethereum.EventParam("extensions", ethereum.Value.fromAddressArray(DEFAULT_EXTENSIONS)));
  return event;
}

export function mockClaimedRewardsEvent(logIndex: i32 = 1, token: Address = TAG_COIN_ADDRESS): ClaimedRewards {
  return mockClaimedRewardsEventWithRewards(token, DEFAULT_REWARDS_0, DEFAULT_REWARDS_1, logIndex);
}

export function mockClaimedRewardsEventWithRewards(
  token: Address,
  rewards0: GraphBigInt[],
  rewards1: GraphBigInt[],
  logIndex: i32 = 1,
  amount0: GraphBigInt = DEFAULT_REWARD_TOTAL_0,
  amount1: GraphBigInt = DEFAULT_REWARD_TOTAL_1,
): ClaimedRewards {
  const event = changetype<ClaimedRewards>(
    buildBaseEvent(CLANKER_LP_LOCKER_ADDRESS, PLATFORM_ADDRESS, CLAIM_REWARDS_TX_HASH, logIndex),
  );
  event.parameters = new Array<ethereum.EventParam>();
  event.parameters.push(new ethereum.EventParam("token", ethereum.Value.fromAddress(token)));
  event.parameters.push(new ethereum.EventParam("amount0", ethereum.Value.fromUnsignedBigInt(amount0)));
  event.parameters.push(new ethereum.EventParam("amount1", ethereum.Value.fromUnsignedBigInt(amount1)));
  event.parameters.push(new ethereum.EventParam("rewards0", ethereum.Value.fromUnsignedBigIntArray(rewards0)));
  event.parameters.push(new ethereum.EventParam("rewards1", ethereum.Value.fromUnsignedBigIntArray(rewards1)));
  return event;
}
