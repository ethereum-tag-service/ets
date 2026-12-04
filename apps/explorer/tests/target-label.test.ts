import { targetLabel } from "@/lib/formatters";
import { describe, expect, it } from "vitest";

describe("targetLabel", () => {
  it("returns a real metadata title as-is", () => {
    expect(targetLabel({ title: "Ethereum — the world computer", targetURI: "https://ethereum.org" })).toBe(
      "Ethereum — the world computer",
    );
  });

  it("falls back to the URI when the title is empty or whitespace", () => {
    expect(targetLabel({ title: "", targetURI: "https://a.com" })).toBe("https://a.com");
    expect(targetLabel({ title: "   ", targetURI: "https://a.com" })).toBe("https://a.com");
    expect(targetLabel({ title: null, targetURI: "https://a.com" })).toBe("https://a.com");
  });

  it("truncates a long URI", () => {
    const long = `https://example.com/${"x".repeat(80)}`;
    const out = targetLabel({ title: null, targetURI: long });
    expect(out.endsWith("…")).toBe(true);
    expect(out.length).toBeLessThan(long.length);
  });

  it("returns 'untitled target' when neither title nor URI is usable", () => {
    expect(targetLabel({ title: "   ", targetURI: "" })).toBe("untitled target");
    expect(targetLabel({ title: null, targetURI: null })).toBe("untitled target");
  });
});
