import { describe, expect, it } from "vitest";
import { isWriteContext } from "../src/core/types.js";
import type { ReadContext, WriteContext } from "../src/core/types.js";

describe("core/types", () => {
  it("isWriteContext returns false for read-only context", () => {
    const readCtx = { network: "baseSepolia" } as ReadContext;
    expect(isWriteContext(readCtx)).toBe(false);
  });

  it("isWriteContext returns true for write context", () => {
    const writeCtx = { network: "baseSepolia", walletClient: {} } as unknown as WriteContext;
    expect(isWriteContext(writeCtx)).toBe(true);
  });
});
