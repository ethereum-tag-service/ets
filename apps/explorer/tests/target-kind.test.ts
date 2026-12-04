import { accountMonogram, targetHost, targetKind, targetTypeKeywords, targetTypeLabel } from "@/lib/target";
import { describe, expect, it } from "vitest";

describe("targetKind", () => {
  it("classifies bare addresses and accounts as 'account'", () => {
    expect(targetKind({ targetURI: "0x84a2bD1f0Ee1c0a2b3C4d5E6f7081920A1b2C3d4" })).toBe("account");
    expect(targetKind({ targetURI: "eip155:8453:0x84a2bD1f0Ee1c0a2b3C4d5E6f7081920A1b2C3d4" })).toBe("account");
    expect(targetKind({ targetURI: "vitalik.eth" })).toBe("account");
  });

  it("classifies CAIP-19 NFT assets as 'media' even without an image", () => {
    expect(targetKind({ targetURI: "eip155:8453/erc721:0x000.../42", image: null })).toBe("media");
    expect(targetKind({ targetURI: "eip155:1/erc1155:0x000.../7", image: null })).toBe("media");
  });

  it("classifies a URL with an observed image as 'media'", () => {
    expect(targetKind({ targetURI: "https://opensea.io/x", image: "https://img/x.png" })).toBe("media");
  });

  it("defaults a bare URL with no image to 'link'", () => {
    expect(targetKind({ targetURI: "https://mirror.xyz/essay", image: null })).toBe("link");
    expect(targetKind({ targetURI: "" })).toBe("link");
  });
});

describe("targetHost", () => {
  it("returns the bare hostname without www.", () => {
    expect(targetHost("https://www.opensea.io/assets/1")).toBe("opensea.io");
    expect(targetHost("https://mirror.xyz/essay")).toBe("mirror.xyz");
  });

  it("returns '' for non-URLs", () => {
    expect(targetHost("vitalik.eth")).toBe("");
    expect(targetHost(null)).toBe("");
  });
});

describe("targetTypeLabel", () => {
  it("lowercases a classified type", () => {
    expect(targetTypeLabel("URL")).toBe("url");
    expect(targetTypeLabel("Blink")).toBe("blink");
  });

  it("returns '' when the classifier has nothing", () => {
    expect(targetTypeLabel("UNKNOWN")).toBe("");
    expect(targetTypeLabel("unknown")).toBe("");
    expect(targetTypeLabel(" Unknown ")).toBe("");
    expect(targetTypeLabel("")).toBe("");
    expect(targetTypeLabel(null)).toBe("");
    expect(targetTypeLabel(undefined)).toBe("");
  });
});

describe("targetTypeKeywords", () => {
  it("keeps classified keywords", () => {
    expect(targetTypeKeywords(["URL"])).toEqual(["URL"]);
  });

  it("drops UNKNOWN (any case) and blank entries", () => {
    expect(targetTypeKeywords(["UNKNOWN"])).toEqual([]);
    expect(targetTypeKeywords(["Blink", "polygon", "unknown", "", "UNKNOWN"])).toEqual(["Blink", "polygon"]);
  });

  it("returns [] for missing keywords", () => {
    expect(targetTypeKeywords(null)).toEqual([]);
    expect(targetTypeKeywords(undefined)).toEqual([]);
    expect(targetTypeKeywords([])).toEqual([]);
  });
});

describe("accountMonogram", () => {
  it("uses the first two address chars", () => {
    expect(accountMonogram("0xab1234...")).toBe("AB");
  });

  it("uses the first ENS letter", () => {
    expect(accountMonogram("vitalik.eth")).toBe("V");
  });
});
