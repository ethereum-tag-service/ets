/**
 * Block-explorer + external-link helpers used across the explorer UI.
 *
 * Consolidated here so the per-network gate (currently hardcoded to Sepolia)
 * happens in exactly ONE place. Every external link from every row / card /
 * detail page goes through the same single source — when we point at Base
 * mainnet, only this file needs to change.
 */

import { targetKind } from "@/lib/target";
import { safeExternalUrl } from "@/lib/url";

// TODO: derive per network (sepolia vs base mainnet) from NEXT_PUBLIC_CHAIN_ID
// once the explorer is pointed at multiple networks. Today everything is Sepolia.
export const BASESCAN_TX = "https://sepolia.basescan.org/tx/";
export const BASESCAN_ADDR = "https://sepolia.basescan.org/address/";

/** t4.ag app for this network (no trailing slash). Defaults to the Base Sepolia deployment. */
export const T4AG_URL = process.env.NEXT_PUBLIC_T4AG_URL ?? "https://sepolia.t4.ag";

/**
 * External URL for a tagging-record target.
 *
 * - "account" target (bare `0x…`, CAIP-10, ENS) → BaseScan address page when
 *   an EVM address can be extracted; null for ENS (no client-side resolution).
 * - everything else → validated external HTTP(S) URL via `safeExternalUrl`.
 *
 * Crucially, the address regex is gated on `targetKind(target) === "account"`
 * — the canonical, anchored classifier from `lib/target.ts`. Without this
 * gate, the unanchored `/0x[0-9a-fA-F]{40}/` pattern would match ANY URL
 * containing a 40-hex substring (e.g. `https://opensea.io/asset/.../0xabc…/42`)
 * and silently route the user to BaseScan instead of the real destination.
 */
export function targetExternalLink(target: { targetURI?: string | null; image?: string | null }): string | null {
  const uri = (target.targetURI ?? "").trim();
  if (!uri) return null;
  if (targetKind(target) === "account") {
    const m = uri.match(/0x[0-9a-fA-F]{40}/);
    if (m) return `${BASESCAN_ADDR}${m[0]}`;
    // ENS-only accounts have no 0x… to extract — return null rather than fall
    // through to safeExternalUrl (which would also return null since `name.eth`
    // isn't an http(s) URL anyway).
    return null;
  }
  return safeExternalUrl(uri);
}
