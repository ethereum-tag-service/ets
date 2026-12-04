import { Address, BigDecimal, BigInt as GraphBigInt, ethereum } from "@graphprotocol/graph-ts";
import { TagCoinMetrics } from "../generated/schema";
import { ZERO } from "../utils/constants";

/**
 * Ensure TagCoinMetrics entity exists for a given coin
 * Creates new entity with default values if not found
 */
export function ensureTagCoinMetrics(coinAddress: Address, event: ethereum.Event): TagCoinMetrics {
  const id = coinAddress.toHexString();
  let metrics = TagCoinMetrics.load(id);

  if (metrics === null) {
    metrics = new TagCoinMetrics(id);
    metrics.coin = `0-${coinAddress.toHexString()}`; // Will be updated to correct composite ID by caller
    metrics.currentPriceEth = BigDecimal.zero();
    metrics.price24hAgo = null;
    metrics.price7dAgo = null;
    metrics.volumeTotalEth = BigDecimal.zero();
    metrics.volume24hEth = BigDecimal.zero();
    metrics.volume7dEth = BigDecimal.zero();
    metrics.tradeCount = ZERO;
    metrics.buyCount = ZERO;
    metrics.sellCount = ZERO;
    metrics.trades24h = ZERO;
    metrics.totalSupply = BigDecimal.zero();
    metrics.holderCount = ZERO;
    metrics.liquidityEth = BigDecimal.zero();
    metrics.marketCapEth = BigDecimal.zero();
    metrics.lastUpdated = event.block.timestamp;
    metrics.firstTradeAt = null;
    metrics.lastTradeAt = null;
    metrics.save();
  }

  return metrics;
}

/**
 * Convert sqrtPriceX96 to human-readable ETH price
 * sqrtPriceX96 is sqrt(price) * 2^96
 * price = (sqrtPriceX96 / 2^96)^2
 */
export function sqrtPriceX96ToEthPrice(sqrtPriceX96: GraphBigInt): BigDecimal {
  // Convert to BigDecimal for precision
  const sqrtPrice = sqrtPriceX96.toBigDecimal();
  const Q96 = BigDecimal.fromString("79228162514264337593543950336"); // 2^96

  // Calculate sqrt price as decimal
  const sqrtPriceDecimal = sqrtPrice.div(Q96);

  // Square it to get actual price
  const price = sqrtPriceDecimal.times(sqrtPriceDecimal);

  return price;
}
