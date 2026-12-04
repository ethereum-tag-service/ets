import { Address, Bytes, BigInt as GraphBigInt, ethereum, log, store } from "@graphprotocol/graph-ts";
import { PendingTargetDataFee } from "../generated/schema";
import { ZERO } from "../utils/constants";

/**
 * Per-input association of ETS Core's target-data fee with the record
 * operation and the observation of the same raw input.
 *
 * TargetDataFeeAccrued(treasury, channel, tagger, amount) carries no record
 * id. ETS Core emits, for one raw input and inside one nonReentrant call:
 *
 *   [REPLACE only: TaggingRecordUpdated(REMOVE)]
 *   [TaggingFeesAccrued]  TargetDataFeeAccrued
 *   [TaggingRecordCreated(+V2) | TaggingRecordUpdated(APPEND | REMOVE)]
 *   TargetDataObserved
 *
 * The fee is charged exactly when the envelope is non-empty, which is exactly
 * when TargetDataObserved is emitted, so every fee is followed by its own
 * observation before the next input starts. A record event between the fee
 * and that observation therefore belongs to the same input. Graph Node runs
 * handlers in log order across data sources, so the window is
 * open -> take -> close in handler order.
 *
 * Inputs that change no record after the fee (no-op append/remove/replace,
 * or a replace whose only change is the leading REMOVE) leave the fee
 * unattached to an operation; the observation still records it.
 */
export function openPendingTargetDataFee(
  amount: GraphBigInt,
  channel: Address,
  tagger: Address,
  feeSponsorUserId: string,
  event: ethereum.Event,
): void {
  const id = event.transaction.hash;
  if (PendingTargetDataFee.load(id) !== null) {
    log.warning("[openPendingTargetDataFee] Previous target-data fee in tx {} was never closed by an observation", [
      id.toHexString(),
    ]);
  }

  const pending = new PendingTargetDataFee(id);
  pending.amount = amount;
  pending.channel = channel;
  pending.tagger = tagger;
  pending.feeSponsorUser = feeSponsorUserId;
  pending.logIndex = event.logIndex;
  pending.operation = null;
  pending.save();
}

/**
 * Returns the open target-data fee of the current input when this record
 * event belongs to it (same channel and tagger, not yet taken), marking it
 * taken by `operationId`. Returns 0 otherwise.
 */
export function takePendingTargetDataFee(
  channel: Address,
  tagger: Address,
  operationId: Bytes,
  event: ethereum.Event,
): GraphBigInt {
  const pending = PendingTargetDataFee.load(event.transaction.hash);
  if (pending === null || pending.operation !== null) {
    return ZERO;
  }

  if (!pending.channel.equals(channel) || !pending.tagger.equals(tagger)) {
    log.warning("[takePendingTargetDataFee] Open fee in tx {} is for channel {} tagger {}, not {} {}", [
      event.transaction.hash.toHexString(),
      pending.channel.toHexString(),
      pending.tagger.toHexString(),
      channel.toHexString(),
      tagger.toHexString(),
    ]);
    return ZERO;
  }

  pending.operation = operationId;
  pending.save();
  return pending.amount;
}

/**
 * Closes the current input's fee window at its TargetDataObserved and returns
 * the pending fee (null when the input paid no target-data fee).
 */
export function closePendingTargetDataFee(
  channel: Address,
  tagger: Address,
  event: ethereum.Event,
): PendingTargetDataFee | null {
  const id = event.transaction.hash;
  const pending = PendingTargetDataFee.load(id);
  if (pending === null) {
    return null;
  }

  store.remove("PendingTargetDataFee", id.toHexString());

  if (!pending.channel.equals(channel) || !pending.tagger.equals(tagger)) {
    log.warning("[closePendingTargetDataFee] Open fee in tx {} does not match observation {}: dropped", [
      id.toHexString(),
      event.logIndex.toString(),
    ]);
    return null;
  }

  return pending;
}
