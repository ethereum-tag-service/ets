import { Address, Bytes, BigInt as GraphBigInt, ethereum, log } from "@graphprotocol/graph-ts";
import { ChannelApiRequest, TaggingRecordOperation } from "../generated/schema";
import { logCritical } from "../utils/logCritical";
import { ensureUser } from "./User";

export function buildTaggingRecordOperationId(event: ethereum.Event): Bytes {
  return event.transaction.hash.concatI32(event.logIndex.toI32());
}

export function getOperationActionLabel(action: i32): string {
  if (action === 0) {
    return "APPEND";
  }

  if (action === 1) {
    return "REPLACE";
  }

  if (action === 2) {
    return "REMOVE";
  }

  if (action === 3) {
    return "CREATE";
  }

  log.warning("[getOperationActionLabel] Unexpected action value: {} — labeling as UNKNOWN", [action.toString()]);
  return "UNKNOWN";
}

export function createTaggingRecordOperation(
  id: Bytes,
  taggingRecordId: string,
  action: string,
  taggerAddress: Address,
  gasSponsorAddress: Address,
  feeSponsorAddress: Address | null,
  settlementPayerAddress: Address | null,
  taggingFeeWei: GraphBigInt,
  targetDataFeeWei: GraphBigInt,
  newTagCount: GraphBigInt,
  removedTagCount: GraphBigInt,
  attributionMode: string,
  attributionSource: string,
  channelApiRequestId: string | null,
  correctsOperationId: Bytes | null,
  event: ethereum.Event,
): TaggingRecordOperation {
  // Idempotency guard: immutable entities should never be created twice.
  // Return existing if found (safe under replay).
  let operation = TaggingRecordOperation.load(id);
  if (operation !== null) {
    log.warning("[createTaggingRecordOperation] Duplicate operation {} — returning existing", [id.toHexString()]);
    return operation as TaggingRecordOperation;
  }

  // Co-constraint: CORRECTED must have correctsOperationId; OBSERVED must not.
  if (attributionSource === "CORRECTED" && correctsOperationId === null) {
    log.warning("[createTaggingRecordOperation] CORRECTED operation {} missing correctsOperationId", [
      id.toHexString(),
    ]);
  }
  if (attributionSource === "OBSERVED" && correctsOperationId !== null) {
    log.warning("[createTaggingRecordOperation] OBSERVED operation {} has unexpected correctsOperationId", [
      id.toHexString(),
    ]);
  }
  if (settlementPayerAddress !== null) {
    if (channelApiRequestId === null) {
      logCritical("[createTaggingRecordOperation] Operation {} has settlementPayer but no ChannelApiRequest", [
        id.toHexString(),
      ]);
    } else {
      const channelApiRequest = ChannelApiRequest.load(channelApiRequestId as string);
      if (channelApiRequest === null) {
        logCritical("[createTaggingRecordOperation] Operation {} references missing ChannelApiRequest {}", [
          id.toHexString(),
          channelApiRequestId as string,
        ]);
      } else if (channelApiRequest.fundingMode != "ROUTER") {
        logCritical("[createTaggingRecordOperation] Operation {} has settlementPayer for non-ROUTER request {} ({})", [
          id.toHexString(),
          channelApiRequest.id,
          channelApiRequest.fundingMode,
        ]);
      }
    }
  }

  operation = new TaggingRecordOperation(id);
  operation.taggingRecord = taggingRecordId;
  operation.action = action;
  operation.blockNumber = event.block.number;
  operation.timestamp = event.block.timestamp;
  operation.transactionHash = event.transaction.hash;
  operation.taggerUser = ensureUser(taggerAddress, event).id;
  operation.gasSponsorUser = ensureUser(gasSponsorAddress, event).id;
  operation.feeSponsorUser = feeSponsorAddress ? ensureUser(feeSponsorAddress as Address, event).id : null;
  operation.settlementPayer = settlementPayerAddress ? ensureUser(settlementPayerAddress as Address, event).id : null;
  operation.taggingFeeWei = taggingFeeWei;
  operation.targetDataFeeWei = targetDataFeeWei;
  operation.totalFeeWei = taggingFeeWei.plus(targetDataFeeWei);
  operation.newTagCount = newTagCount;
  operation.removedTagCount = removedTagCount;
  operation.attributionMode = attributionMode;
  operation.attributionSource = attributionSource;
  operation.channelApiRequest = channelApiRequestId;
  operation.correctsOperationId = correctsOperationId;
  operation.save();

  return operation as TaggingRecordOperation;
}
