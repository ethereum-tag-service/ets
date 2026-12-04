import { Address, BigInt as GraphBigInt, ethereum, log } from "@graphprotocol/graph-ts";
import { ensureChannel } from "../entities/Channel";
import { ensureTagger } from "../entities/Tagger";
import { ensureTarget } from "../entities/Target";
import { ensureUser } from "../entities/User";
import { ETS } from "../generated/ETS/ETS";
import { TaggingRecord } from "../generated/schema";
import { ZERO } from "../utils/constants";
import { logCritical } from "../utils/logCritical";
import { attributionModeFromValue } from "./ChannelApi";

export function resolveTaggingRecordAttributionMode(contract: ETS, taggingRecordId: GraphBigInt): string {
  const attributionModeCall = contract.try_getTaggingRecordAttributionMode(taggingRecordId);
  if (attributionModeCall.reverted) {
    logCritical("getTaggingRecordAttributionMode reverted for {} - defaulting to IMPLICIT_SELF", [
      taggingRecordId.toString(),
    ]);
    return "IMPLICIT_SELF";
  }

  return attributionModeFromValue(attributionModeCall.value);
}

export function ensureTaggingRecord(taggingRecordId: GraphBigInt, event: ethereum.Event): TaggingRecord {
  let taggingRecord = TaggingRecord.load(taggingRecordId.toString());

  if (taggingRecord === null && event) {
    const contract = ETS.bind(event.address);
    const taggingRecordCall = contract.try_getTaggingRecordFromId(taggingRecordId);

    if (taggingRecordCall.reverted) {
      // CRITICAL FIX: Handle pruned testnet state gracefully
      // On testnets, old contract state may be pruned, causing eth_calls to revert
      // Create a placeholder entity with data available from the event
      log.warning("getTaggingRecordFromId reverted for {} - creating placeholder from event data", [
        taggingRecordId.toString(),
      ]);

      taggingRecord = new TaggingRecord(taggingRecordId.toString());
      taggingRecord.txnHash = event.transaction.hash.toHexString();
      taggingRecord.tags = []; // Empty tags - we can't retrieve them
      taggingRecord.target = "0"; // Placeholder target ID
      taggingRecord.recordType = "unknown"; // Unknown record type

      // Use transaction sender as tagger fallback
      const fallbackTaggerAddress = event.transaction.from;
      taggingRecord.tagger = ensureTagger(fallbackTaggerAddress, event).id;
      taggingRecord.taggerUser = ensureUser(fallbackTaggerAddress, event).id;

      // Use zero address for channel fallback
      taggingRecord.channel = ensureChannel(Address.zero(), event).id;

      taggingRecord.timestamp = event.block.timestamp;

      // Gas cost tracking (still available from event)
      const gasPaidByUser = ensureUser(event.transaction.from, event);
      taggingRecord.gasPaidBy = gasPaidByUser.id;
      taggingRecord.gasPrice = event.transaction.gasPrice;
      taggingRecord.feeSponsorUser = null;
      taggingRecord.taggingFeeWei = ZERO;
      taggingRecord.targetDataFeeWei = ZERO;
      taggingRecord.totalFeeWei = ZERO;
      log.warning("Attribution mode unknown for placeholder tagging record {} - defaulting to IMPLICIT_SELF", [
        taggingRecordId.toString(),
      ]);
      taggingRecord.attributionMode = "IMPLICIT_SELF";
      taggingRecord.lastOperationId = null;
      const receipt = event.receipt;
      if (receipt) {
        taggingRecord.gasUsed = receipt.gasUsed;
        taggingRecord.gasCostWei = receipt.gasUsed.times(event.transaction.gasPrice);
      }

      taggingRecord.save();
      return taggingRecord;
    }

    // Normal path: eth_call succeeded, use contract data
    // value0 contains sequential tag IDs (uint256[]) - these are the Tag entity IDs
    const tagIdsBigInt = taggingRecordCall.value.value0;
    const tagIDs: string[] = [];
    for (let i = 0; i < tagIdsBigInt.length; i++) {
      tagIDs.push(tagIdsBigInt[i].toString());
    }

    taggingRecord = new TaggingRecord(taggingRecordId.toString());
    taggingRecord.txnHash = event.transaction.hash.toHexString();
    taggingRecord.tags = tagIDs;
    // Mirror handleTaggingRecordCreated's counter bump for the case where this
    // fallback path creates a record (other event referenced it before its own
    // TaggingRecordCreated fired). Safe vs double-count: handleTaggingRecordCreated
    // early-returns if TaggingRecord.load() already finds the record here.
    const target = ensureTarget(taggingRecordCall.value.value1, event); // value1 is targetId
    target.taggingRecordCount = target.taggingRecordCount.plus(GraphBigInt.fromI32(1));
    target.save();
    taggingRecord.target = target.id;
    taggingRecord.recordType = taggingRecordCall.value.value2; // value2 is recordType
    taggingRecord.channel = ensureChannel(taggingRecordCall.value.value3, event).id; // value3 is channel

    // Set both legacy tagger and new User reference
    const taggerAddress = taggingRecordCall.value.value4;
    taggingRecord.tagger = ensureTagger(taggerAddress, event).id; // value4 is tagger

    // Ensure User entity exists for tagger
    const taggerUser = ensureUser(taggerAddress, event);
    taggingRecord.taggerUser = taggerUser.id;

    taggingRecord.timestamp = event.block.timestamp;

    // Gas cost tracking
    const gasPaidByUser = ensureUser(event.transaction.from, event);
    taggingRecord.gasPaidBy = gasPaidByUser.id;
    taggingRecord.gasPrice = event.transaction.gasPrice;
    taggingRecord.feeSponsorUser = null;
    taggingRecord.taggingFeeWei = ZERO;
    taggingRecord.targetDataFeeWei = ZERO;
    taggingRecord.totalFeeWei = ZERO;
    taggingRecord.attributionMode = resolveTaggingRecordAttributionMode(contract, taggingRecordId);
    taggingRecord.lastOperationId = null;
    const receipt = event.receipt;
    if (receipt) {
      taggingRecord.gasUsed = receipt.gasUsed;
      taggingRecord.gasCostWei = receipt.gasUsed.times(event.transaction.gasPrice);
    }

    taggingRecord.save();
  }
  return taggingRecord as TaggingRecord;
}

export function updateTaggingRecord(taggingRecordId: GraphBigInt, event: ethereum.Event): TaggingRecord {
  const taggingRecord = ensureTaggingRecord(taggingRecordId, event);

  if (taggingRecord && event) {
    const contract = ETS.bind(event.address);
    const taggingRecordCall = contract.try_getTaggingRecordFromId(taggingRecordId);

    if (taggingRecordCall.reverted) {
      // CRITICAL FIX: Handle pruned testnet state gracefully
      // Can't update tags if we can't read the contract - just return existing record
      log.warning("getTaggingRecordFromId reverted for {} during update - keeping existing data", [
        taggingRecordId.toString(),
      ]);
      return taggingRecord;
    }

    // value0 contains sequential tag IDs (uint256[]) - these are the Tag entity IDs
    const tagIdsBigInt = taggingRecordCall.value.value0;
    const tagIDs: string[] = [];
    for (let i = 0; i < tagIdsBigInt.length; i++) {
      tagIDs.push(tagIdsBigInt[i].toString());
    }

    taggingRecord.tags = tagIDs;
    taggingRecord.attributionMode = resolveTaggingRecordAttributionMode(contract, taggingRecordId);
    taggingRecord.save();
  }
  return taggingRecord as TaggingRecord;
}
