import { BASESCAN_ADDR, targetExternalLink } from "@/lib/explorerUrl";
import { describe, expect, it } from "vitest";

const HEX_ADDR = "0xab12cd34ef56789012345678901234567890abcd";

describe("targetExternalLink", () => {
  it("routes a bare 0x… address to BaseScan", () => {
    expect(targetExternalLink({ targetURI: HEX_ADDR })).toBe(`${BASESCAN_ADDR}${HEX_ADDR}`);
  });

  it("extracts the address from CAIP-10 and routes to BaseScan", () => {
    expect(targetExternalLink({ targetURI: `eip155:8453:${HEX_ADDR}` })).toBe(`${BASESCAN_ADDR}${HEX_ADDR}`);
  });

  it("returns null for ENS-only accounts (no 0x to extract, no client-side resolution)", () => {
    expect(targetExternalLink({ targetURI: "vitalik.eth" })).toBeNull();
  });

  it("returns the external URL for a web target with an observed image", () => {
    expect(targetExternalLink({ targetURI: "https://opensea.io/x", image: "https://img/x.png" })).toBe(
      "https://opensea.io/x",
    );
  });

  // The bug fix this PR closes — without the targetKind gate, the unanchored
  // address regex would silently route any URL containing a 40-hex run to
  // BaseScan, hijacking the user's destination.
  it("does NOT hijack a URL that happens to contain an embedded 0x… substring", () => {
    const url = `https://opensea.io/asset/ethereum/${HEX_ADDR}/42`;
    expect(targetExternalLink({ targetURI: url })).toBe(url);
  });

  it("returns the external URL for a plain web target (no image)", () => {
    expect(targetExternalLink({ targetURI: "https://mirror.xyz/essay" })).toBe("https://mirror.xyz/essay");
  });

  it("returns null for empty, whitespace, or missing URI", () => {
    expect(targetExternalLink({ targetURI: "" })).toBeNull();
    expect(targetExternalLink({ targetURI: "   " })).toBeNull();
    expect(targetExternalLink({ targetURI: null })).toBeNull();
    expect(targetExternalLink({})).toBeNull();
  });

  it("returns null for non-http schemes (e.g. javascript:, data:)", () => {
    // safeExternalUrl is the http/https allowlist; non-http drops to null.
    expect(targetExternalLink({ targetURI: "javascript:alert(1)" })).toBeNull();
    expect(targetExternalLink({ targetURI: "data:text/plain,hello" })).toBeNull();
  });
});
