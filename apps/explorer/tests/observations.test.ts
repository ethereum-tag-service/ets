/**
 * Consumer-side observation selection (spec §11.3) and safe-rendering helpers
 * (spec §11.4), exercised against new-schema fixtures including hostile input.
 */
import {
  countByClassification,
  decodeUtf8Preview,
  hexByteLength,
  orderObservations,
  selectObservation,
  targetDisplay,
} from "@/lib/observations";
import { fulltextExpression } from "@/lib/search";
import { mergeObservationWindows } from "@/lib/subgraph";
import { safeImageUrl } from "@/lib/url";
import { describe, expect, it } from "vitest";
import { builders } from "./fixtures/sponsor";

const obs = builders.observation;

describe("selectObservation — the §11.3 default policy", () => {
  it("returns null with zero observations", () => {
    expect(selectObservation([])).toBeNull();
  });

  it("returns the single VALID observation", () => {
    const only = obs();
    expect(selectObservation([only])?.id).toBe(only.id);
  });

  it("prefers higher attribution rank over a newer block", () => {
    const delegatedNewer = obs({
      id: "0xa",
      attributionMode: "DELEGATED",
      attributionRank: 1,
      blockNumber: "200",
      timestamp: "2000",
    });
    const selfOlder = obs({
      id: "0xb",
      attributionMode: "SELF",
      attributionRank: 2,
      blockNumber: "100",
      timestamp: "1000",
    });
    expect(selectObservation([delegatedNewer, selfOlder])?.id).toBe("0xb");
  });

  it("breaks rank ties by newest block", () => {
    const older = obs({ id: "0xa", blockNumber: "100", timestamp: "1000" });
    const newer = obs({ id: "0xb", blockNumber: "200", timestamp: "2000" });
    expect(selectObservation([older, newer])?.id).toBe("0xb");
  });

  it("decides two blocks in the same second by block number, not log index", () => {
    // Base makes several blocks a second: both observations carry one timestamp.
    const olderBlockHighLog = obs({ id: "0xa", blockNumber: "100", timestamp: "1000", logIndex: "9" });
    const newerBlockLowLog = obs({ id: "0xb", blockNumber: "101", timestamp: "1000", logIndex: "0" });
    expect(selectObservation([olderBlockHighLog, newerBlockLowLog])?.id).toBe("0xb");
    expect(selectObservation([newerBlockLowLog, olderBlockHighLog])?.id).toBe("0xb");
  });

  it("breaks rank+time ties by highest log index — deterministic, no surviving tie", () => {
    const low = obs({ id: "0xa", logIndex: "3" });
    const high = obs({ id: "0xb", logIndex: "7" });
    expect(selectObservation([low, high])?.id).toBe("0xb");
    expect(selectObservation([high, low])?.id).toBe("0xb");
  });

  it("compares block numbers and log indexes numerically, not lexicographically", () => {
    const nine = obs({ id: "0xa", blockNumber: "9" });
    const ten = obs({ id: "0xb", blockNumber: "10" });
    expect(selectObservation([nine, ten])?.id).toBe("0xb");
    const logNine = obs({ id: "0xc", logIndex: "9" });
    const logTen = obs({ id: "0xd", logIndex: "10" });
    expect(selectObservation([logNine, logTen])?.id).toBe("0xd");
  });

  it("never selects MALFORMED or UNKNOWN observations", () => {
    const malformed = obs({ id: "0xa", classification: "MALFORMED", attributionRank: 2, timestamp: "9000" });
    const unknown = obs({ id: "0xb", classification: "UNKNOWN", attributionRank: 2, timestamp: "9000" });
    const valid = obs({ id: "0xc", attributionMode: "ASSERTED", attributionRank: 0, timestamp: "1" });
    expect(selectObservation([malformed, unknown, valid])?.id).toBe("0xc");
    expect(selectObservation([malformed, unknown])).toBeNull();
  });
});

describe("orderObservations", () => {
  it("orders by rank desc, then block number desc, then log index desc, without mutating input", () => {
    const a = obs({ id: "0xa", attributionRank: 0, blockNumber: "500" });
    const b = obs({ id: "0xb", attributionRank: 2, blockNumber: "100" });
    const c = obs({ id: "0xc", attributionRank: 2, blockNumber: "200", logIndex: "1" });
    const d = obs({ id: "0xd", attributionRank: 2, blockNumber: "200", logIndex: "2" });
    const input = [a, b, c, d];
    expect(orderObservations(input).map((o) => o.id)).toEqual(["0xd", "0xc", "0xb", "0xa"]);
    expect(input.map((o) => o.id)).toEqual(["0xa", "0xb", "0xc", "0xd"]);
  });
});

describe("targetDisplay", () => {
  it("stays useful with zero observations", () => {
    const d = targetDisplay({
      targetURI: "https://x.com",
      targetDataObservationCount: "0",
      targetDataObservations: [],
    });
    expect(d.selected).toBeNull();
    expect(d.title).toBeNull();
    expect(d.image).toBeNull();
    expect(d.lifetimeCount).toBe(0);
  });

  it("projects the selected observation's cleaned fields and counts the window", () => {
    const d = targetDisplay({
      targetURI: "https://x.com",
      targetDataObservationCount: "3",
      targetDataObservations: [
        obs({
          id: "0xa",
          title: "  Winner  ",
          image: "https://img.example/x.png",
          blockNumber: "200",
          timestamp: "2000",
        }),
        obs({ id: "0xb", title: "Loser", blockNumber: "100", timestamp: "1000" }),
        obs({ id: "0xc", classification: "MALFORMED", title: null }),
      ],
    });
    expect(d.selected?.id).toBe("0xa");
    expect(d.title).toBe("Winner");
    expect(d.image).toBe("https://img.example/x.png");
    expect(d.lifetimeCount).toBe(3);
    expect(d.counts).toEqual({ valid: 2, malformed: 1, unknown: 0 });
  });

  it("whitespace-only title falls back to null", () => {
    const d = targetDisplay({
      targetURI: "https://x.com",
      targetDataObservationCount: "1",
      targetDataObservations: [obs({ title: "   " })],
    });
    expect(d.title).toBeNull();
  });

  it("rejects hostile image URIs via the https-only policy", () => {
    for (const bad of [
      "javascript:alert(1)",
      "data:image/svg+xml,<svg onload=alert(1)>",
      "http://img.example/x.png",
      "ipfs://Qm123",
      "not a url",
    ]) {
      const d = targetDisplay({
        targetURI: "https://x.com",
        targetDataObservationCount: "1",
        targetDataObservations: [obs({ image: bad })],
      });
      expect(d.image).toBeNull();
    }
  });
});

describe("mergeObservationWindows — anti-eviction (spec §11.3)", () => {
  it("a SELF observation outside the newest-10 timestamp window still wins selection", () => {
    // 10 newer ASSERTED observations fill the timestamp window; the older
    // SELF observation arrives only through the rank2 alias window.
    const spam = Array.from({ length: 10 }, (_, i) =>
      obs({
        id: `0xspam${i}`,
        attributionMode: "ASSERTED",
        attributionRank: 0,
        timestamp: String(2000 + i),
        title: "Attacker title",
      }),
    );
    const oldSelf = obs({
      id: "0xself",
      attributionMode: "SELF",
      attributionRank: 2,
      timestamp: "1000",
      title: "Real",
    });
    const merged = mergeObservationWindows({
      targetDataObservations: spam,
      rank2: [oldSelf],
      rank1: [],
      rank0: [spam[9], spam[8]],
    });
    expect(merged).toHaveLength(11); // rank0 entries dedupe against the timestamp window
    const d = targetDisplay({
      targetURI: "https://x.com",
      targetDataObservationCount: "11",
      targetDataObservations: merged,
    });
    expect(d.selected?.id).toBe("0xself");
    expect(d.title).toBe("Real");
  });

  it("tolerates absent rank windows", () => {
    const only = obs();
    expect(mergeObservationWindows({ targetDataObservations: [only] })).toEqual([only]);
  });
});

describe("countByClassification", () => {
  it("counts each classification", () => {
    expect(
      countByClassification([
        obs(),
        obs({ classification: "MALFORMED" }),
        obs({ classification: "UNKNOWN" }),
        obs({ classification: "UNKNOWN" }),
      ]),
    ).toEqual({ valid: 1, malformed: 1, unknown: 2 });
  });
});

describe("safeImageUrl", () => {
  it("accepts only https", () => {
    expect(safeImageUrl("https://a.example/i.png")).toBe("https://a.example/i.png");
    expect(safeImageUrl(" https://a.example/i.png ")).toBe("https://a.example/i.png");
    expect(safeImageUrl("http://a.example/i.png")).toBeNull();
    expect(safeImageUrl("javascript:alert(1)")).toBeNull();
    expect(safeImageUrl("data:text/html,<script>alert(1)</script>")).toBeNull();
    expect(safeImageUrl("")).toBeNull();
    expect(safeImageUrl(null)).toBeNull();
  });
});

describe("raw payload inspection helpers", () => {
  it("decodes hex payloads to plain text with control characters neutralized", () => {
    // "hi\u0007<b>" — BEL must not survive; markup arrives as inert text.
    const hex = `0x${Buffer.from("hi\u0007<b>alert</b>", "utf-8").toString("hex")}`;
    const preview = decodeUtf8Preview(hex);
    expect(preview).toContain("hi");
    expect(preview).toContain("<b>alert</b>"); // escaped later by React — stays text here
    expect(preview).not.toContain("\u0007");
  });

  it("neutralizes bidi, C1, and zero-width characters that could spoof the payload text", () => {
    // RLO (U+202E) could reverse the displayed byte text; it must not survive.
    const hostile = `0x${Buffer.from("A‮B​C\u0085D", "utf-8").toString("hex")}`;
    const preview = decodeUtf8Preview(hostile);
    expect(preview).not.toContain("‮");
    expect(preview).not.toContain("​");
    expect(preview).not.toContain("\u0085");
    expect(preview).toContain("A");
    expect(preview).toContain("D");
  });

  it("returns null for non-hex payloads", () => {
    expect(decodeUtf8Preview("0xzz")).toBeNull();
    expect(decodeUtf8Preview("0x123")).toBeNull(); // odd length
    expect(decodeUtf8Preview("")).toBeNull();
  });

  it("computes byte lengths", () => {
    expect(hexByteLength("0x")).toBe(0);
    expect(hexByteLength("0xdeadbeef")).toBe(4);
    expect(hexByteLength("0xdead1")).toBeNull();
  });
});

describe("fulltextExpression — search input sanitization", () => {
  it("joins word tokens with & and strips operator syntax", () => {
    expect(fulltextExpression("launch cast")).toBe("launch & cast");
    expect(fulltextExpression("a:* | b') --")).toBe("a & b");
  });

  it("splits on punctuation runs rather than collapsing them", () => {
    expect(fulltextExpression("launch-day")).toBe("launch & day");
    expect(fulltextExpression("a.b_c")).toBe("a & b & c");
  });

  it("returns null when nothing searchable remains", () => {
    expect(fulltextExpression("&&& ((( ")).toBeNull();
    expect(fulltextExpression("   ")).toBeNull();
  });
});
