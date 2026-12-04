import { BigDecimal, log } from "@graphprotocol/graph-ts";
import { getTagByCoinAddress } from "../entities/Tag";
import { ensureTagCoinHolder } from "../entities/TagCoinHolder";
import { ensureTagCoinMetrics } from "../entities/TagCoinMetrics";
import { Transfer } from "../generated/templates/TagCoin/ERC20";
import { UpdateImage } from "../generated/templates/TagCoinMetadata/ClankerToken";
import { ONE, ZERO_ADDRESS } from "../utils/constants";

/**
 * Handler for Transfer events from TAG coin ERC-20 contracts
 * Tracks holder balances and updates metrics
 */
export function handleTransfer(event: Transfer): void {
  const coinAddress = event.address;
  const from = event.params.from;
  const to = event.params.to;
  const value = event.params.value;

  log.info("Transfer event received for coin: {} from {} to {} amount {}", [
    coinAddress.toHexString(),
    from.toHexString(),
    to.toHexString(),
    value.toString(),
  ]);

  // Look up the Tag by coin address using the lookup entity
  const tag = getTagByCoinAddress(coinAddress);

  if (tag === null) {
    log.warning("Transfer event received but no tag found for coin address: {}", [coinAddress.toHexString()]);
    return;
  }

  const metrics = ensureTagCoinMetrics(coinAddress, event);
  metrics.coin = tag.id;

  const valueDecimal = value.toBigDecimal().div(BigDecimal.fromString("1000000000000000000")); // Wei to token units

  // Handle minting (from zero address)
  if (from.toHexString() == ZERO_ADDRESS) {
    metrics.totalSupply = metrics.totalSupply.plus(valueDecimal);
    const toHolder = ensureTagCoinHolder(coinAddress, to, event);
    toHolder.coin = tag.id;
    toHolder.balance = toHolder.balance.plus(valueDecimal);
    toHolder.lastUpdated = event.block.timestamp;
    toHolder.save();

    // Check if this is a new holder
    if (toHolder.balance.equals(valueDecimal)) {
      metrics.holderCount = metrics.holderCount.plus(ONE);
    }

    log.info("Minted {} tokens of {} to {}", [valueDecimal.toString(), coinAddress.toHexString(), to.toHexString()]);
  }
  // Handle burning (to zero address)
  else if (to.toHexString() == ZERO_ADDRESS) {
    metrics.totalSupply = metrics.totalSupply.minus(valueDecimal);
    const fromHolder = ensureTagCoinHolder(coinAddress, from, event);
    fromHolder.coin = tag.id;
    fromHolder.balance = fromHolder.balance.minus(valueDecimal);
    fromHolder.lastUpdated = event.block.timestamp;
    fromHolder.save();

    // Check if holder now has zero balance
    if (fromHolder.balance.equals(BigDecimal.zero())) {
      metrics.holderCount = metrics.holderCount.minus(ONE);
    }

    log.info("Burned {} tokens of {} from {}", [
      valueDecimal.toString(),
      coinAddress.toHexString(),
      from.toHexString(),
    ]);
  }
  // Handle regular transfers
  else {
    const fromHolder = ensureTagCoinHolder(coinAddress, from, event);
    const toHolder = ensureTagCoinHolder(coinAddress, to, event);

    fromHolder.coin = tag.id;
    toHolder.coin = tag.id;

    const fromWasHolder = fromHolder.balance.gt(BigDecimal.zero());
    const toWasHolder = toHolder.balance.gt(BigDecimal.zero());

    fromHolder.balance = fromHolder.balance.minus(valueDecimal);
    toHolder.balance = toHolder.balance.plus(valueDecimal);

    fromHolder.lastUpdated = event.block.timestamp;
    toHolder.lastUpdated = event.block.timestamp;

    fromHolder.save();
    toHolder.save();

    // Update holder count
    const fromIsHolder = fromHolder.balance.gt(BigDecimal.zero());
    const toIsHolder = toHolder.balance.gt(BigDecimal.zero());

    if (fromWasHolder && !fromIsHolder) {
      metrics.holderCount = metrics.holderCount.minus(ONE);
    }
    if (!toWasHolder && toIsHolder) {
      metrics.holderCount = metrics.holderCount.plus(ONE);
    }

    log.info("Transferred {} tokens of {} from {} to {}", [
      valueDecimal.toString(),
      coinAddress.toHexString(),
      from.toHexString(),
      to.toHexString(),
    ]);
  }

  // Update market cap with new supply
  metrics.marketCapEth = metrics.currentPriceEth.times(metrics.totalSupply);
  metrics.lastUpdated = event.block.timestamp;
  metrics.save();
}

/**
 * Handler for UpdateImage events from TAG coin contracts
 * Updates the imageUri field on the Tag entity
 */
export function handleUpdateImage(event: UpdateImage): void {
  const coinAddress = event.address;
  const imageUri = event.params.image;

  log.info("UpdateImage event received for coin: {} with image: {}", [coinAddress.toHexString(), imageUri]);

  // Look up the Tag by coin address using the lookup entity
  const tag = getTagByCoinAddress(coinAddress);

  if (tag === null) {
    log.warning("UpdateImage event received but no tag found for coin address: {}", [coinAddress.toHexString()]);
    return;
  }

  tag.imageUri = imageUri;
  tag.save();

  log.info("Updated imageUri for TAG {} to {}", [tag.id, imageUri]);
}
