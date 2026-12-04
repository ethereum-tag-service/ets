import { Address, BigInt as GraphBigInt, ethereum, log } from "@graphprotocol/graph-ts";
import { updateTargetCount } from "../entities/Platform";
import { ensureRelease } from "../entities/Release";
import { ETSTarget } from "../generated/ETSTarget/ETSTarget";
import { Target } from "../generated/schema";
import { ZERO_ADDRESS } from "../utils/constants";
import { getTargetType } from "../utils/getTargetType";
import { getTargetTypeKeywords } from "../utils/getTargetTypeKeywords";

function createPlaceholderTarget(targetId: GraphBigInt, event: ethereum.Event): Target {
  const target = new Target(targetId.toString());
  target.created = event.block.timestamp;
  target.createdBy = ZERO_ADDRESS; // Unknown creator
  target.targetURI = "unknown://pruned-state"; // Placeholder URI
  target.targetType = "UNKNOWN";
  target.targetTypeKeywords = [];
  target.taggingRecordCount = GraphBigInt.fromI32(0);
  target.targetDataObservationCount = GraphBigInt.fromI32(0);
  target.save();

  updateTargetCount(event);
  return target;
}

export function ensureTarget(targetId: GraphBigInt, event: ethereum.Event): Target {
  let target = Target.load(targetId.toString());
  if (target === null && event) {
    // Use Release entity to get correct ETSTarget address (like ensureChannel pattern)
    const release = ensureRelease();
    const contract = ETSTarget.bind(Address.fromString(release.etsTarget));
    const targetCall = contract.try_getTargetById(targetId);

    if (targetCall.reverted) {
      // CRITICAL FIX: Handle pruned testnet state gracefully
      // On testnets, old contract state may be pruned, causing eth_calls to revert
      // Create a placeholder entity with minimal data from the event
      log.warning("getTargetById() reverted for {} - creating placeholder from event data", [targetId.toString()]);
      return createPlaceholderTarget(targetId, event);
    }

    // Normal path: eth_call succeeded, use contract data
    target = new Target(targetId.toString());
    target.created = event.block.timestamp;
    target.createdBy = targetCall.value.createdBy.toHexString();
    target.targetURI = targetCall.value.targetURI;
    target.targetType = getTargetType(target.targetURI);
    target.targetTypeKeywords = getTargetTypeKeywords(target.targetURI);
    target.taggingRecordCount = GraphBigInt.fromI32(0);
    target.targetDataObservationCount = GraphBigInt.fromI32(0);
    target.save();

    updateTargetCount(event);
  }
  return target as Target;
}

/**
 * Target lookup for the observation path (spec §11.1): re-indexing MUST be
 * deterministic from logs alone, so this never performs an eth_call. The
 * contract emits TargetCreated before TargetDataObserved within the same
 * transaction for new targets (ETS._applyTags orders getOrCreateTargetId
 * before _observeTargetData), so the target normally already exists; the
 * placeholder covers pruned history or a misconfigured start block without
 * halting indexing.
 */
export function ensureTargetFromLog(targetId: GraphBigInt, event: ethereum.Event): Target {
  const target = Target.load(targetId.toString());
  if (target !== null) {
    return target;
  }
  log.warning("Target {} missing at TargetDataObserved - creating placeholder from log data", [targetId.toString()]);
  return createPlaceholderTarget(targetId, event);
}
