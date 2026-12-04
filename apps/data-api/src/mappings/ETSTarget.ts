import { BigInt as GraphBigInt, log } from "@graphprotocol/graph-ts";
import { attributionModeFromValue, attributionRankFromValue } from "../entities/ChannelApi";
import { classifyTargetData } from "../entities/Metadata";
import { closePendingTargetDataFee } from "../entities/PendingTargetDataFee";
import { updateTargetCount } from "../entities/Platform";
import { ensureRelease } from "../entities/Release";
import { ensureTargetFromLog } from "../entities/Target";
import { ensureUser } from "../entities/User";
import {
  AccessControlsSet,
  ETSCoreSet,
  Initialized,
  TargetCreated,
  TargetDataObserved,
  Upgraded,
} from "../generated/ETSTarget/ETSTarget";
import { ETSTargetCoreChange, Target, TargetDataObservation } from "../generated/schema";
import { ONE, ZERO } from "../utils/constants";
import { getTargetType } from "../utils/getTargetType";
import { getTargetTypeKeywords } from "../utils/getTargetTypeKeywords";

export function handleInitialized(event: Initialized): void {
  const settings = ensureRelease();
  settings.etsTarget = event.address.toHexString();
  settings.etsTargetVersion = GraphBigInt.fromI32(event.params.version);
  settings.etsTargetVersionDate = event.block.timestamp;
  settings.save();
}

export function handleUpgraded(_event: Upgraded): void {}

export function handleAccessControlsSet(_event: AccessControlsSet): void {}

/**
 * Records every change of the sole permitted TargetDataObserved emitter
 * (spec §5.1) so emitter swaps are visible to graph consumers.
 */
export function handleETSCoreSet(event: ETSCoreSet): void {
  const change = new ETSTargetCoreChange(event.transaction.hash.concatI32(event.logIndex.toI32()));
  change.ets = event.params.ets;
  change.transactionHash = event.transaction.hash;
  change.logIndex = event.logIndex;
  change.blockNumber = event.block.number;
  change.timestamp = event.block.timestamp;
  change.save();
}

export function handleTargetCreated(event: TargetCreated): void {
  const targetId = event.params.targetId;

  // Check if target already exists
  let target = Target.load(targetId.toString());
  if (target !== null) {
    log.debug("[handleTargetCreated] Target {} already exists - skipping duplicate event", [targetId.toString()]);
    return;
  }

  // FAT EVENT: Use event data for new target creation - no eth_call needed!
  log.info("[handleTargetCreated] Creating target {} from fat event data", [targetId.toString()]);

  target = new Target(targetId.toString());
  target.created = event.block.timestamp;
  target.createdBy = event.params.createdBy.toHexString();
  target.targetURI = event.params.targetURI;
  target.targetType = getTargetType(target.targetURI);
  target.targetTypeKeywords = getTargetTypeKeywords(target.targetURI);
  target.taggingRecordCount = ZERO;
  target.targetDataObservationCount = ZERO;
  target.save();

  updateTargetCount(event);
}

/**
 * Indexes one immutable target-data observation (spec §5, §11.1).
 *
 * Deterministic from the log alone: no eth_calls, no fetching, no mutable
 * canonical projection. Every emitted observation is retained — valid,
 * malformed, and unknown alike — and nothing here can halt indexing.
 * Conflicting observations for the same target coexist as separate entities;
 * selection among them is a consumer concern (spec §11.3).
 */
export function handleTargetDataObserved(event: TargetDataObserved): void {
  // Positional identity (spec §5.2): txHash + little-endian i32 logIndex
  // (concatI32's byte order), same scheme as TaggingRecordOperation ids.
  const observationId = event.transaction.hash.concatI32(event.logIndex.toI32());
  let observation = TargetDataObservation.load(observationId);
  if (observation !== null) {
    // Still close the fee window so no pending fee outlives its input.
    closePendingTargetDataFee(event.params.channel, event.params.tagger, event);
    log.warning("[handleTargetDataObserved] Duplicate observation {} - skipping", [observationId.toHexString()]);
    return;
  }

  const target = ensureTargetFromLog(event.params.targetId, event);
  const taggerUser = ensureUser(event.params.tagger, event);

  observation = new TargetDataObservation(observationId);
  observation.target = target.id;
  observation.tagger = event.params.tagger;
  observation.taggerUser = taggerUser.id;
  observation.channel = event.params.channel;

  // The resolved mode of the executing action, exactly as emitted (spec §6);
  // never substituted with the tagging record's stored mode.
  observation.attributionMode = attributionModeFromValue(event.params.attributionMode);
  observation.attributionRank = attributionRankFromValue(event.params.attributionMode);

  // Raw retention (spec §11.1): exact bytes, version, and hash as emitted.
  observation.targetDataVersion = event.params.targetDataVersion;
  observation.targetDataHash = event.params.targetDataHash;
  observation.targetData = event.params.targetData;

  observation.transactionHash = event.transaction.hash;
  observation.logIndex = event.logIndex;
  observation.blockNumber = event.block.number;
  observation.timestamp = event.block.timestamp;

  // The input's target-data fee was accrued just before this observation in
  // the same ETS Core call; closing the window here keeps it from reaching
  // the next input (entities/PendingTargetDataFee.ts).
  const pendingFee = closePendingTargetDataFee(event.params.channel, event.params.tagger, event);
  if (pendingFee !== null) {
    observation.targetDataFeeWei = pendingFee.amount;
    observation.feeSponsorUser = pendingFee.feeSponsorUser;
    observation.taggingRecordOperation = pendingFee.operation;
  } else {
    observation.targetDataFeeWei = ZERO;
    observation.feeSponsorUser = null;
    observation.taggingRecordOperation = null;
  }

  // Defensive classification and valid-v0 projection (spec §11.2): parsed
  // fields are stored separately from the raw bytes, and malformed/unknown
  // payloads populate no searchable projection.
  const outcome = classifyTargetData(event.params.targetDataVersion, event.params.targetData);
  observation.classification = outcome.classification;
  const metadata = outcome.metadata;
  if (metadata !== null) {
    observation.title = metadata.title;
    observation.description = metadata.description;
    observation.image = metadata.image;
    observation.contentType = metadata.contentType;
    observation.semanticType = metadata.semanticType;
    observation.publishedAt = metadata.publishedAt;
    observation.language = metadata.language;
    observation.contentDigest = metadata.contentDigest;
  }

  observation.save();

  target.targetDataObservationCount = target.targetDataObservationCount.plus(ONE);
  target.save();
}
