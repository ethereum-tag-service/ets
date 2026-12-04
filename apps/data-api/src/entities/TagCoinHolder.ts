import { Address, BigDecimal, ethereum } from "@graphprotocol/graph-ts";
import { TagCoinHolder } from "../generated/schema";

/**
 * Ensure TagCoinHolder entity exists for a coin-holder pair
 * Creates new entity with default values if not found
 */
export function ensureTagCoinHolder(
  coinAddress: Address,
  holderAddress: Address,
  event: ethereum.Event,
): TagCoinHolder {
  const id = `${coinAddress.toHexString()}-${holderAddress.toHexString()}`;
  let holder = TagCoinHolder.load(id);

  if (holder === null) {
    holder = new TagCoinHolder(id);
    holder.coin = `0-${coinAddress.toHexString()}`; // Will be updated to correct composite ID by caller
    holder.holder = holderAddress;
    holder.balance = BigDecimal.zero();
    holder.firstAcquired = event.block.timestamp;
    holder.lastUpdated = event.block.timestamp;
    holder.save();
  }

  return holder;
}
