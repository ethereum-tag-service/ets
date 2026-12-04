import { Address, Bytes, BigInt as GraphBigInt, ethereum, log } from "@graphprotocol/graph-ts";
import {
  applyChannelFeeSponsorship,
  applyChannelTargetDataFeeSponsorship,
  ensureChannel,
  reverseChannelFeeSponsorship,
  updateChannelTaggingRecordStats,
} from "../entities/Channel";
import {
  getChannelApiRequestByTransactionHash,
  recordChannelApiOperation,
  recordChannelApiTargetDataFee,
} from "../entities/ChannelApi";
import { updateCreatorTaggingRecordStats } from "../entities/Creator";
import { ensureGlobalSettings } from "../entities/GlobalSettings";
import { openPendingTargetDataFee, takePendingTargetDataFee } from "../entities/PendingTargetDataFee";
import {
  recordPlatformTaggingFeeSponsorship,
  recordPlatformTargetDataFee,
  updatePlatformGasCosts,
  updatePlatformTaggingRecordStats,
} from "../entities/Platform";
import { ensureRelease } from "../entities/Release";
import {
  applyTaggingFeeSponsor,
  applyTargetDataFeeSponsor,
  recordTaggingGasSponsor,
  reverseTaggingFeeSponsor,
} from "../entities/Sponsor";
import { updateTaggingRecordStats } from "../entities/Tag";
import { ensureTagger, updateTaggerTaggingRecordStats } from "../entities/Tagger";
import { ensureTaggingRecord, resolveTaggingRecordAttributionMode } from "../entities/TaggingRecord";
import {
  buildTaggingRecordOperationId,
  createTaggingRecordOperation,
  getOperationActionLabel,
} from "../entities/TaggingRecordOperation";
import { ensureTarget } from "../entities/Target";
import { ensureUser } from "../entities/User";
import {
  AccessControlsSet,
  ETS,
  FundsWithdrawn,
  Initialized,
  TaggerSelfModified,
  TaggingFeeSet,
  TaggingRecordCreated,
  TaggingRecordUpdated,
  TargetDataFeeAccrued,
  TargetDataFeeSet,
  Upgraded,
} from "../generated/ETS/ETS";
import { TaggingRecord, TaggingRecordOperation } from "../generated/schema";
import { arrayDiff } from "../utils/arrayDiff";
import { CREATE, REMOVE, ZERO } from "../utils/constants";

function toTagIdStrings(tagIds: GraphBigInt[]): string[] {
  const ids: string[] = [];
  for (let i = 0; i < tagIds.length; i++) {
    ids.push(tagIds[i].toString());
  }

  return ids;
}

// Reads the current taggingFee from GlobalSettings. This is correct because
// the contract validates msg.value against the fee at call time.
function getTaggingFeeWei(newTagCount: i32): GraphBigInt {
  return GraphBigInt.fromI32(newTagCount).times(ensureGlobalSettings().taggingFee);
}

function getRemovedTagIds(previousTagIds: string[], newTagIds: string[]): string[] {
  return arrayDiff(previousTagIds, newTagIds);
}

function getSettlementPayerAddressFromRequest(txHash: Bytes): Address | null {
  const request = getChannelApiRequestByTransactionHash(txHash);
  if (request === null || request.settlementPayer === null) {
    return null;
  }

  return Address.fromString(request.settlementPayer as string);
}

/**
 * Resolves who funded the ETS protocol fee of a channel-mediated write: the
 * tagging fee and the target-data fee follow this same rule (both reach ETS
 * Core as one msg.value forwarded by the channel).
 *
 * The channel always forwards the fee to ETS Core, but the ETH it forwards can
 * come from two places:
 * - Self-funded (DIRECT funding with value attached): the caller sends ETH
 *   straight to the channel's payable entry point (applyTags/replaceTags/...)
 *   in the same transaction. The caller paid, so the payer is transaction.from.
 * - Channel balance: sponsored requests, DIRECT requests sent without value,
 *   and ROUTER settlement (the router deposits into the channel in its own
 *   call and the top-level transaction targets the router, not the channel).
 *   The channel paid; for ROUTER the end payer is recorded separately as
 *   settlementPayer.
 *
 * The self-funded test is transaction-level: value > 0 and transaction.to is
 * the channel. Any attached value attributes the whole protocol fee to the
 * caller. ETSChannel does not require the attached value to equal the quote
 * (Core's exact-fee check applies to what the channel forwards), so a partial
 * top-up that the channel balance completes is also credited to the caller;
 * the DIRECT client attaches the full quote, so that case is not expected.
 * Calls that reach the channel through another contract (a smart wallet,
 * a multicall) have a different transaction.to and are credited to the channel.
 *
 * Zero-fee writes keep the channel as payer, as before.
 */
function resolveTaggingFeePayer(channelAddress: Address, feeWei: GraphBigInt, event: ethereum.Event): Address {
  if (feeWei.equals(ZERO) || event.transaction.value.equals(ZERO)) {
    return channelAddress;
  }

  const txTo = event.transaction.to;
  if (txTo !== null && (txTo as Address).equals(channelAddress)) {
    return event.transaction.from;
  }

  return channelAddress;
}

/**
 * Applies the fee-sponsor aggregates for one tagging operation.
 *
 * User sponsor stats go to whoever paid. Channel sponsor stats only move when
 * the channel balance paid. The platform total counts every tagging fee
 * regardless of payer: it has always been the protocol-wide sum of tagging
 * fees (TaggerSelfModified corrections leave it unchanged when the payer moves
 * to the tagger), and self-funded fees are still fees paid on behalf of the
 * protocol write.
 *
 * The operation's target-data fee only decides whether the operation counts
 * as fee-sponsored (a REMOVE carrying target data does). Its wei is added
 * once per TargetDataFeeAccrued in handleTargetDataFeeAccrued, which also
 * covers fees no operation takes, so it is never added here.
 */
function applyTaggingFeeAggregates(
  feePayer: Address,
  channelAddress: Address,
  taggingFeeWei: GraphBigInt,
  targetDataFeeWei: GraphBigInt,
  event: ethereum.Event,
): void {
  applyTaggingFeeSponsor(feePayer, taggingFeeWei, targetDataFeeWei, event);
  if (feePayer.equals(channelAddress)) {
    applyChannelFeeSponsorship(channelAddress, taggingFeeWei, targetDataFeeWei, event);
  }
  recordPlatformTaggingFeeSponsorship(taggingFeeWei, event);
}

/**
 * Updates the latest-state convenience fields on a TaggingRecord atomically.
 * These fields must always be updated together to stay consistent.
 */
function updateTaggingRecordLatestOperation(
  taggingRecord: TaggingRecord,
  operationId: Bytes,
  feeSponsorUserId: string | null,
  taggingFeeWei: GraphBigInt,
  targetDataFeeWei: GraphBigInt,
): void {
  taggingRecord.feeSponsorUser = feeSponsorUserId;
  taggingRecord.taggingFeeWei = taggingFeeWei;
  taggingRecord.targetDataFeeWei = targetDataFeeWei;
  taggingRecord.totalFeeWei = taggingFeeWei.plus(targetDataFeeWei);
  taggingRecord.lastOperationId = operationId;
}

export function handleInitialized(event: Initialized): void {
  const settings = ensureRelease();
  settings.ets = event.address.toHexString();
  settings.etsVersion = GraphBigInt.fromI32(event.params.version);
  settings.etsVersionDate = event.block.timestamp;
  settings.save();
}

export function handleUpgraded(_event: Upgraded): void {}

export function handleAccessControlsSet(_event: AccessControlsSet): void {}

export function handleTaggingFeeSet(event: TaggingFeeSet): void {
  const settings = ensureGlobalSettings();
  settings.taggingFee = event.params.newTaggingFee;
  settings.save();
}

export function handleTargetDataFeeSet(event: TargetDataFeeSet): void {
  const settings = ensureGlobalSettings();
  settings.targetDataFee = event.params.newTargetDataFee;
  settings.save();
}

/**
 * One target-data fee of one raw input. Every aggregate takes the amount here,
 * exactly once per event: platform revenue, the payer's sponsor totals (same
 * payer rule as the tagging fee), the channel's when its balance paid, and the
 * joined Channel API request. The fee is then held open for the input's record
 * event (operation attribution) and closed by its TargetDataObserved; see
 * entities/PendingTargetDataFee.ts for the log-order rule.
 */
export function handleTargetDataFeeAccrued(event: TargetDataFeeAccrued): void {
  const amount = event.params.amount;
  const channelAddress = event.params.channel;

  recordPlatformTargetDataFee(amount, event);

  const feePayer = resolveTaggingFeePayer(channelAddress, amount, event);
  applyTargetDataFeeSponsor(feePayer, amount, event);
  if (feePayer.equals(channelAddress)) {
    applyChannelTargetDataFeeSponsorship(channelAddress, amount, event);
  }
  recordChannelApiTargetDataFee(event.transaction.hash, amount);

  openPendingTargetDataFee(amount, channelAddress, event.params.tagger, ensureUser(feePayer, event).id, event);
}

export function handleTaggingRecordCreated(event: TaggingRecordCreated): void {
  const taggingRecordId = event.params.taggingRecordId;
  const contract = ETS.bind(event.address);

  let taggingRecord = TaggingRecord.load(taggingRecordId.toString());
  if (taggingRecord !== null) {
    log.debug("[handleTaggingRecordCreated] Record {} already exists - skipping duplicate event", [
      taggingRecordId.toString(),
    ]);
    return;
  }

  log.info("[handleTaggingRecordCreated] Creating record {} from event data", [taggingRecordId.toString()]);

  const tagIDs = toTagIdStrings(event.params.tagIds);
  const taggingFeeWei = getTaggingFeeWei(tagIDs.length);
  const operationId = buildTaggingRecordOperationId(event);
  // The input's target-data fee, when it carried an envelope (log-order match).
  const targetDataFeeWei = takePendingTargetDataFee(event.params.channel, event.params.tagger, operationId, event);
  const gasSponsorUser = ensureUser(event.transaction.from, event);
  const feePayer = resolveTaggingFeePayer(event.params.channel, taggingFeeWei.plus(targetDataFeeWei), event);
  const feeSponsorUser = ensureUser(feePayer, event);
  const attributionMode = resolveTaggingRecordAttributionMode(contract, taggingRecordId);
  const channelApiRequest = getChannelApiRequestByTransactionHash(event.transaction.hash);
  const settlementPayerAddress = getSettlementPayerAddressFromRequest(event.transaction.hash);

  taggingRecord = new TaggingRecord(taggingRecordId.toString());
  taggingRecord.txnHash = event.transaction.hash.toHexString();
  taggingRecord.tags = tagIDs;
  // Capture the target so we can bump its citation counter. Lifetime count —
  // not decremented on REMOVE operations (a removed record is still indexed).
  // ensureTaggingRecord's pruned-state fallback skips this because target = "0".
  const target = ensureTarget(event.params.targetId, event);
  target.taggingRecordCount = target.taggingRecordCount.plus(GraphBigInt.fromI32(1));
  target.save();
  taggingRecord.target = target.id;
  taggingRecord.recordType = event.params.recordType;
  taggingRecord.channel = ensureChannel(event.params.channel, event).id;

  const taggerAddress = event.params.tagger;
  taggingRecord.tagger = ensureTagger(taggerAddress, event).id;
  taggingRecord.taggerUser = ensureUser(taggerAddress, event).id;
  taggingRecord.timestamp = event.block.timestamp;
  taggingRecord.gasPaidBy = gasSponsorUser.id;
  taggingRecord.gasPrice = event.transaction.gasPrice;
  taggingRecord.attributionMode = attributionMode;

  updateTaggingRecordLatestOperation(taggingRecord, operationId, feeSponsorUser.id, taggingFeeWei, targetDataFeeWei);

  const receipt = event.receipt;
  if (receipt) {
    taggingRecord.gasUsed = receipt.gasUsed;
    taggingRecord.gasCostWei = receipt.gasUsed.times(event.transaction.gasPrice);
  } else {
    log.debug("[handleTaggingRecordCreated] No receipt for txn {} - gas costs not recorded", [
      event.transaction.hash.toHexString(),
    ]);
  }

  taggingRecord.save();

  createTaggingRecordOperation(
    operationId,
    taggingRecord.id,
    "CREATE",
    taggerAddress,
    event.transaction.from,
    feePayer,
    settlementPayerAddress,
    taggingFeeWei,
    targetDataFeeWei,
    GraphBigInt.fromI32(tagIDs.length),
    ZERO,
    attributionMode,
    "OBSERVED",
    channelApiRequest ? channelApiRequest.id : null,
    null,
    event,
  );

  recordChannelApiOperation(event.transaction.hash, taggingFeeWei);

  recordTaggingGasSponsor(event.transaction.from, event);
  applyTaggingFeeAggregates(feePayer, event.params.channel, taggingFeeWei, targetDataFeeWei, event);

  updatePlatformTaggingRecordStats(taggingRecord.tags, event);
  updateChannelTaggingRecordStats(event.params.channel, taggingRecord.tags, [], CREATE, event);
  updateTaggerTaggingRecordStats(taggerAddress, taggingRecord.tags, [], CREATE, event);
  updateCreatorTaggingRecordStats(taggingRecord.tags, [], CREATE, event);
  updateTaggingRecordStats(taggingRecord.tags, [], CREATE, event);

  if (receipt) {
    const gasCostWei = receipt.gasUsed.times(event.transaction.gasPrice);
    updatePlatformGasCosts(gasCostWei, "tagging", event);
  }
}

export function handleTaggingRecordUpdated(event: TaggingRecordUpdated): void {
  const taggingRecordId = event.params.taggingRecordId;
  const contract = ETS.bind(event.address);
  let taggingRecord = TaggingRecord.load(taggingRecordId.toString());

  if (taggingRecord === null) {
    log.error(
      "[handleTaggingRecordUpdated] Record {} not found but received Update event - using eth_call fallback with conservative attribution",
      [taggingRecordId.toString()],
    );
    taggingRecord = ensureTaggingRecord(taggingRecordId, event);
  }

  const operationId = buildTaggingRecordOperationId(event);
  if (TaggingRecordOperation.load(operationId) !== null) {
    log.info("[handleTaggingRecordUpdated] Operation {} already indexed - skipping duplicate event", [
      operationId.toHexString(),
    ]);
    return;
  }

  const action = GraphBigInt.fromI32(event.params.action);
  const previousTags = taggingRecord.tags ? (taggingRecord.tags as string[]) : new Array<string>();
  const newTagIDs = toTagIdStrings(event.params.tagIds);
  const isRemoveOnly = action.equals(REMOVE);

  // For APPEND/REPLACE, event.params.tagIds is the complete post-operation tag set.
  // Genuinely new tags are those in the new set but absent from the previous set.
  const genuinelyNewTagIds = isRemoveOnly ? new Array<string>() : arrayDiff(newTagIDs, previousTags);
  const removedTagIds = getRemovedTagIds(previousTags, newTagIDs);
  const taggingFeeWei = isRemoveOnly ? ZERO : getTaggingFeeWei(genuinelyNewTagIds.length);
  const attributionMode = resolveTaggingRecordAttributionMode(contract, taggingRecordId);
  const channelApiRequest = getChannelApiRequestByTransactionHash(event.transaction.hash);
  const settlementPayerAddress = getSettlementPayerAddressFromRequest(event.transaction.hash);

  // The input's target-data fee (log-order match). Charged on every action,
  // REMOVE included; a REPLACE's leading REMOVE precedes the fee and takes none.
  const channelAddress = Address.fromString(taggingRecord.channel);
  const targetDataFeeWei = takePendingTargetDataFee(
    channelAddress,
    Address.fromString(taggingRecord.tagger),
    operationId,
    event,
  );
  const totalFeeWei = taggingFeeWei.plus(targetDataFeeWei);

  // Payer is the self-funding caller or the channel balance (see resolveTaggingFeePayer).
  // The escape hatch (taggerModifyTags) calls ETS Core directly, so it resolves to the
  // channel here and is re-attributed to the tagger by handleTaggerSelfModified.
  const feePayer = resolveTaggingFeePayer(channelAddress, totalFeeWei, event);
  let feeSponsorUserId: string | null = null;
  if (!totalFeeWei.equals(ZERO)) {
    feeSponsorUserId = ensureUser(feePayer, event).id;
  }

  log.info("[handleTaggingRecordUpdated] Updating record {} from event data", [taggingRecordId.toString()]);

  taggingRecord.tags = newTagIDs;
  taggingRecord.gasPaidBy = ensureUser(event.transaction.from, event).id;
  taggingRecord.attributionMode = attributionMode;
  updateTaggingRecordLatestOperation(taggingRecord, operationId, feeSponsorUserId, taggingFeeWei, targetDataFeeWei);
  taggingRecord.save();

  createTaggingRecordOperation(
    operationId,
    taggingRecord.id,
    getOperationActionLabel(event.params.action),
    Address.fromString(taggingRecord.taggerUser),
    event.transaction.from,
    totalFeeWei.equals(ZERO) ? null : feePayer,
    settlementPayerAddress,
    taggingFeeWei,
    targetDataFeeWei,
    GraphBigInt.fromI32(genuinelyNewTagIds.length),
    GraphBigInt.fromI32(removedTagIds.length),
    attributionMode,
    "OBSERVED",
    channelApiRequest ? channelApiRequest.id : null,
    null,
    event,
  );

  recordChannelApiOperation(event.transaction.hash, taggingFeeWei);

  recordTaggingGasSponsor(event.transaction.from, event);
  if (!totalFeeWei.equals(ZERO)) {
    applyTaggingFeeAggregates(feePayer, channelAddress, taggingFeeWei, targetDataFeeWei, event);
  }

  updateChannelTaggingRecordStats(channelAddress, newTagIDs, previousTags, action, event);
  updateTaggerTaggingRecordStats(Address.fromString(taggingRecord.tagger), newTagIDs, previousTags, action, event);
  updateCreatorTaggingRecordStats(newTagIDs, previousTags, action, event);
  updateTaggingRecordStats(newTagIDs, previousTags, action, event);
}

/**
 * Correction handler for the "default-then-correct" attribution pattern.
 *
 * When the tagger uses the escape hatch (taggerModifyTags), TaggingRecordUpdated
 * fires first and, because the call targets ETS Core rather than the channel,
 * resolves the fee payer to the channel. This handler fires second and corrects
 * the attribution: it reverses the observed payer's sponsor aggregates (and the
 * channel's sponsor stats when the channel was that payer) and applies tagger
 * sponsor aggregates. Platform total stays neutral (same fee, different payer).
 *
 * See SPONSOR-PARTICIPANT-IMPLEMENTATION-SPEC.md for the full correction pattern.
 */
export function handleTaggerSelfModified(event: TaggerSelfModified): void {
  // REMOVE has zero fee — nothing to re-attribute.
  if (event.params.action === REMOVE.toI32()) {
    return;
  }

  const taggingRecord = TaggingRecord.load(event.params.taggingRecordId.toString());
  if (taggingRecord === null || taggingRecord.lastOperationId === null) {
    log.warning("[handleTaggerSelfModified] Missing tagging record or lastOperationId for {}", [
      event.params.taggingRecordId.toString(),
    ]);
    return;
  }

  const correctedOperationId = buildTaggingRecordOperationId(event);
  if (TaggingRecordOperation.load(correctedOperationId) !== null) {
    log.info("[handleTaggerSelfModified] Operation {} already indexed - skipping duplicate event", [
      correctedOperationId.toHexString(),
    ]);
    return;
  }

  const observedOperation = TaggingRecordOperation.load(taggingRecord.lastOperationId as Bytes);
  if (observedOperation === null) {
    log.warning("[handleTaggerSelfModified] Observed operation {} missing for record {}", [
      (taggingRecord.lastOperationId as Bytes).toHexString(),
      taggingRecord.id,
    ]);
    return;
  }

  // Skip if already corrected (idempotency).
  if (observedOperation.attributionSource === "CORRECTED") {
    log.info("[handleTaggerSelfModified] Skipping already-corrected operation {} for record {}", [
      observedOperation.id.toHexString(),
      taggingRecord.id,
    ]);
    return;
  }

  // Skip if there is no fee to re-attribute (zero-fee or remove-only operation).
  if (observedOperation.taggingFeeWei.equals(ZERO)) {
    log.info("[handleTaggerSelfModified] Skipping zero-fee operation {} for record {} — no sponsorship to correct", [
      observedOperation.id.toHexString(),
      taggingRecord.id,
    ]);
    return;
  }

  // Create the corrected operation. Gas sponsor is always transaction.from (the actual
  // gas payer), even for smart wallets/AA where event.params.tagger may differ.
  // taggerModifyTags takes tag ids, not a raw input, so it carries no envelope and
  // ETS Core charges it no target-data fee: only the tagging fee is re-attributed.
  const correctedOperation = createTaggingRecordOperation(
    correctedOperationId,
    taggingRecord.id,
    getOperationActionLabel(event.params.action),
    event.params.tagger,
    event.transaction.from,
    event.params.tagger,
    null,
    observedOperation.taggingFeeWei,
    ZERO,
    observedOperation.newTagCount,
    observedOperation.removedTagCount,
    observedOperation.attributionMode,
    "CORRECTED",
    null,
    observedOperation.id,
    event,
  );

  // Update tagging record convenience fields: fee sponsor corrected to tagger,
  // gas sponsor corrected to actual transaction sender.
  taggingRecord.gasPaidBy = ensureUser(event.transaction.from, event).id;
  updateTaggingRecordLatestOperation(
    taggingRecord,
    correctedOperation.id,
    ensureUser(event.params.tagger, event).id,
    observedOperation.taggingFeeWei,
    ZERO,
  );
  taggingRecord.save();

  // Reverse the aggregates the observed operation applied and apply tagger sponsor
  // aggregates. The observed payer is whatever resolveTaggingFeePayer chose (the
  // channel for escape-hatch calls, which go straight to ETS Core); channel sponsor
  // stats are reversed only when the channel was that payer. Platform total is
  // neutral on corrections — the fee was still paid, just by a different entity —
  // so no platform-level call is needed here.
  const channelAddress = Address.fromString(taggingRecord.channel);
  const observedFeeSponsorUser = observedOperation.feeSponsorUser;
  const observedPayer =
    observedFeeSponsorUser !== null ? Address.fromString(observedFeeSponsorUser as string) : channelAddress;
  reverseTaggingFeeSponsor(observedPayer, observedOperation.taggingFeeWei, event);
  if (observedPayer.equals(channelAddress)) {
    reverseChannelFeeSponsorship(channelAddress, observedOperation.taggingFeeWei, event);
  }
  applyTaggingFeeSponsor(event.params.tagger, observedOperation.taggingFeeWei, ZERO, event);
}

export function handleFundsWithdrawn(_event: FundsWithdrawn): void {
  // No-op: FundsWithdrawn does not affect indexed entities.
}
