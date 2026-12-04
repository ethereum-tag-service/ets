import { BigInt as GraphBigInt } from "@graphprotocol/graph-ts";
import { ensureGlobalSettings } from "../entities/GlobalSettings";
import { PLATFORM, ZERO } from "../utils/constants";

/**
 * Get tagging fee for a specific actor.
 * MVP: 100% of tagging fees go to platform treasury.
 * Channel and creator/owner fees are zero.
 */
export function getTaggingFee(actor: GraphBigInt): GraphBigInt {
  const settings = ensureGlobalSettings();
  const tagFee = settings.taggingFee;

  // MVP: 100% of fees go to platform
  if (actor === PLATFORM) {
    return tagFee;
  }

  // Channel and owner fees are zero in MVP
  return ZERO;
}
