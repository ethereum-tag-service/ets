import type { Hex } from "viem";

/**
 * "0x" is the wire sentinel for "no delegation signature supplied"
 * (`AuthorizationBundle.delegationSignature` is optional and empty-hex when
 * absent). This is a presence check on public wire data, not a secret
 * comparison — actual signature verification happens via EIP-712 recovery in
 * `verifyDelegationSignature`. Isolated here so the static scanner exclusion
 * covers only this comparison, keeping `tag.ts` itself fully scanned.
 */
export function hasDelegationSignature(signature: Hex | undefined): signature is Hex {
  return signature !== undefined && signature !== "0x";
}
