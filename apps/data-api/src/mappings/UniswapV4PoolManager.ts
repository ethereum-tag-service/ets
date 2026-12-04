import { Address, BigDecimal, BigInt as GraphBigInt, log } from "@graphprotocol/graph-ts";
import { ensurePlatform } from "../entities/Platform";
import { ensureRelease } from "../entities/Release";
import { getTagByPoolId } from "../entities/Tag";
import { ensureUser } from "../entities/User";
import { Swap } from "../generated/UniswapV4PoolManager/UniswapV4PoolManager";
import { TagCoinSwap } from "../generated/schema";

// 10^18 for converting wei to ETH
const WEI_PER_ETH = BigDecimal.fromString("1000000000000000000");
const ONE = GraphBigInt.fromI32(1);

/**
 * Convert signed int128 to absolute BigDecimal ETH
 */
function absToEthDecimal(value: GraphBigInt): BigDecimal {
  // If negative, negate to get absolute value
  const absValue = value.lt(GraphBigInt.fromI32(0)) ? value.neg() : value;
  return absValue.toBigDecimal().div(WEI_PER_ETH);
}

/**
 * Handler for Swap events from Uniswap V4 PoolManager
 *
 * Filters to only process swaps on TAG coin pools by checking if
 * the poolId corresponds to an ETS TAG coin.
 *
 * Event parameters:
 * - id (indexed): The pool ID (bytes32)
 * - sender (indexed): Address that initiated the swap
 * - amount0: Delta of currency0 (negative = outflow, positive = inflow)
 * - amount1: Delta of currency1 (negative = outflow, positive = inflow)
 * - sqrtPriceX96: Price after swap as Q64.96
 * - liquidity: Liquidity after swap
 * - tick: Tick after swap
 * - fee: Swap fee in hundredths of bip
 *
 * For TAG/WETH pools:
 * - Buy (ETH -> TAG): WETH in (positive), TAG out (negative for user perspective)
 * - Sell (TAG -> ETH): TAG in (positive), WETH out (negative for user perspective)
 *
 * Note: amount signs indicate pool perspective (inflow=positive, outflow=negative)
 */
export function handleSwap(event: Swap): void {
  const poolId = event.params.id;

  // Look up Tag by poolId - this filters to only ETS TAG coin swaps
  const tag = getTagByPoolId(poolId);

  if (tag === null) {
    // Not an ETS TAG coin pool - ignore silently (expected for most V4 swaps)
    return;
  }

  log.info("Uniswap V4 Swap event for TAG {} on pool {}", [tag.id, poolId.toHexString()]);

  // Use transaction.from to get the actual user wallet, not the router contract
  // When swaps go through Universal Router V4, event.params.sender is the router address,
  // not the end user who initiated the transaction
  const sender = event.transaction.from;
  const amount0 = event.params.amount0;
  const amount1 = event.params.amount1;
  const sqrtPriceX96 = event.params.sqrtPriceX96;

  // Determine currency ordering
  // In Uniswap V4, currency0 < currency1 by address comparison (lowercase)
  // WETH on Base is 0x4200000000000000000000000000000000000006 (very low address)
  // Most TAG coins will have higher addresses, so WETH is usually currency0
  //
  // We need to compare TAG address with WETH to determine which is which
  const release = ensureRelease();
  const wethAddress = Address.fromString(release.weth);
  // Use coinAddress (set via TagCoinDeployed) not id (which is now the sequential tag ID)
  const tagCoinAddress = tag.coinAddress;
  if (tagCoinAddress === null) {
    log.warning("Swap event for TAG {} but coinAddress not set yet", [tag.id]);
    return;
  }
  const tagAddress = Address.fromString(tagCoinAddress);

  // Determine if TAG is currency0 or currency1
  // Lower address = currency0, higher address = currency1
  const tagIsCurrency0 = tagAddress.toHexString().toLowerCase() < wethAddress.toHexString().toLowerCase();

  // Assign amounts correctly based on currency ordering
  let amountTagRaw: GraphBigInt;
  let amountEthRaw: GraphBigInt;

  if (tagIsCurrency0) {
    // TAG is currency0, WETH is currency1
    amountTagRaw = amount0;
    amountEthRaw = amount1;
  } else {
    // WETH is currency0, TAG is currency1
    amountEthRaw = amount0;
    amountTagRaw = amount1;
  }

  // Determine trade direction
  // In V4, amount signs are from the pool's perspective:
  // - Positive = tokens flowing INTO the pool (user selling that token)
  // - Negative = tokens flowing OUT of the pool (user buying that token)
  //
  // For a buy (user gets TAG): TAG flows out (negative), WETH flows in (positive)
  // For a sell (user gets WETH): TAG flows in (positive), WETH flows out (negative)
  const isBuy = amountTagRaw.lt(GraphBigInt.fromI32(0)); // User receives TAG = buy

  // Calculate absolute values in ETH units
  const amountTag = absToEthDecimal(amountTagRaw);
  const amountEth = absToEthDecimal(amountEthRaw);

  log.debug("Swap currency ordering: tagIsCurrency0={}, amountTag={}, amountEth={}, isBuy={}", [
    tagIsCurrency0 ? "true" : "false",
    amountTag.toString(),
    amountEth.toString(),
    isBuy ? "true" : "false",
  ]);

  // Create TagCoinSwap entity
  const swapId = `${event.transaction.hash.toHexString()}-${event.logIndex.toString()}`;
  const swap = new TagCoinSwap(swapId);

  swap.tag = tag.id;
  swap.trader = sender;
  swap.amountTag = amountTag;
  swap.amountEth = amountEth;
  swap.isBuy = isBuy;
  swap.timestamp = event.block.timestamp;
  swap.txHash = event.transaction.hash;
  swap.blockNumber = event.block.number;
  swap.priceAfter = sqrtPriceX96;

  // Link to User entity (create if needed)
  const traderUser = ensureUser(sender, event);
  swap.traderUser = traderUser.id;

  swap.save();

  // Update Tag trading statistics
  tag.tradeCount = tag.tradeCount.plus(ONE);
  tag.volumeEth = tag.volumeEth.plus(amountEth);
  tag.lastTradeAt = event.block.timestamp;
  tag.save();

  // Update User trading statistics
  const isFirstTrade = traderUser.tradeCount.equals(GraphBigInt.fromI32(0));
  traderUser.tradeCount = traderUser.tradeCount.plus(ONE);
  traderUser.tradeVolumeEth = traderUser.tradeVolumeEth.plus(amountEth);
  traderUser.save();

  // Update Platform trading aggregates
  const platform = ensurePlatform(event);
  platform.totalVolumeEth = platform.totalVolumeEth.plus(amountEth);
  platform.totalTradeCount = platform.totalTradeCount.plus(ONE);

  // Track unique traders (increment only on first trade)
  if (isFirstTrade) {
    platform.traderCount = platform.traderCount.plus(ONE);
  }
  platform.save();

  log.info("Recorded {} swap for TAG {}: {} ETH, trader: {}", [
    isBuy ? "BUY" : "SELL",
    tag.id,
    amountEth.toString(),
    sender.toHexString(),
  ]);
}
