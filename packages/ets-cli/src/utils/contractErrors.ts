/**
 * Returns true when a viem revert exposes the given Solidity error name.
 *
 * Walks the BaseError cause chain looking for either a structured `errorName`
 * (set by viem's ContractFunctionRevertedError) or a substring match against
 * `shortMessage` / `message`. Use this to gate idempotent re-runs (e.g. retry
 * `createTarget` only when `TargetIdExists` is the expected revert) so that
 * unrelated reverts surface to the operator instead of being laundered as
 * "may already exist".
 */
export function isContractError(error: unknown, errorName: string): boolean {
  return walkCauses(error, errorName, new WeakSet());
}

function walkCauses(error: unknown, errorName: string, seen: WeakSet<object>): boolean {
  if (!error || typeof error !== "object") return false;
  if (seen.has(error)) return false;
  seen.add(error);

  const record = error as Record<string, unknown>;

  if (typeof record.errorName === "string" && record.errorName === errorName) {
    return true;
  }
  if (typeof record.shortMessage === "string" && record.shortMessage.includes(errorName)) {
    return true;
  }
  if (typeof record.message === "string" && record.message.includes(errorName)) {
    return true;
  }
  return walkCauses(record.cause, errorName, seen);
}
