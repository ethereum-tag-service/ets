import assert from "node:assert/strict";
import { type Abi, decodeErrorResult } from "viem";

/**
 * Name of the custom error a failed call reverted with, decoded from its
 * revert data against `abi`. Returns undefined when the failure carries no
 * custom error from those contracts.
 */
export function revertErrorName(error: unknown, abi: Abi): string | undefined {
  let current = error as any;
  for (let depth = 0; current && depth < 16; depth += 1) {
    if (typeof current.data?.errorName === "string") return current.data.errorName;
    for (const candidate of [current.raw, current.data, current.data?.data]) {
      if (typeof candidate !== "string" || !candidate.startsWith("0x") || candidate.length < 10) continue;
      try {
        return decodeErrorResult({ abi, data: candidate as `0x${string}` }).errorName;
      } catch {
        // Not a custom error from these contracts; keep walking the cause chain.
      }
    }
    current = current.cause;
  }
  return undefined;
}

/**
 * The call must revert, and with no revert data: not a custom error from
 * `abi`, not a reason string, not a panic.
 *
 * ETSChannel is compiled with `revertStrings: "strip"`, so OpenZeppelin's
 * `require` checks (`onlyOwner`: "Ownable: caller is not the owner";
 * `whenNotPaused`: "Pausable: paused") reach the caller as a revert with empty
 * data. This is the most specific assertion those reverts allow. A call that
 * fails for another reason (a custom error, an encoding error, a transport
 * error) does not pass it.
 */
export async function expectRevertWithoutData(action: () => Promise<unknown>, abi: Abi) {
  let caught: unknown;
  try {
    await action();
  } catch (error) {
    caught = error;
  }

  assert.ok(caught instanceof Error, "Expected a revert, but the call succeeded");
  assert.equal(revertErrorName(caught, abi), undefined, `Expected a revert without data: ${caught.message}`);

  let sawRevert = false;
  let current = caught as any;
  for (let depth = 0; current && depth < 16; depth += 1) {
    for (const text of [current.shortMessage, current.message, current.details]) {
      if (typeof text === "string" && /revert/i.test(text)) sawRevert = true;
    }
    for (const candidate of [current.raw, current.data, current.data?.data]) {
      if (typeof candidate === "string" && candidate.startsWith("0x")) {
        assert.equal(candidate, "0x", `Expected empty revert data, got ${candidate}`);
      }
    }
    current = current.cause;
  }
  assert.ok(sawRevert, `Expected an execution revert, got: ${caught.message}`);
}

/**
 * The call must revert with exactly `errorName`. Any other revert, or
 * success, fails the assertion. Pass the combined ABI of every contract the
 * call can revert from, since errors bubble up from nested calls.
 */
export async function expectCustomError(action: () => Promise<unknown>, errorName: string, abi: Abi) {
  let caught: unknown;
  try {
    await action();
  } catch (error) {
    caught = error;
  }

  assert.ok(caught instanceof Error, `Expected ${errorName}, but the call succeeded`);
  assert.equal(revertErrorName(caught, abi), errorName, caught.message);
}
