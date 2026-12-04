import { describe, expect, it } from "vitest";
import { isContractError } from "../src/utils/contractErrors.js";

describe("utils/contractErrors", () => {
  it("matches a viem ContractFunctionRevertedError by errorName", () => {
    const reverted = {
      name: "ContractFunctionRevertedError",
      errorName: "TargetIdExists",
      shortMessage: "The contract function reverted with TargetIdExists",
    };
    const error = {
      name: "ContractFunctionExecutionError",
      shortMessage: "Failed to execute the read contract function 'createTarget'",
      cause: reverted,
    };

    expect(isContractError(error, "TargetIdExists")).toBe(true);
  });

  it("matches via the shortMessage when errorName is unset", () => {
    const error = {
      shortMessage: "execution reverted with TagAlreadyExists",
    };
    expect(isContractError(error, "TagAlreadyExists")).toBe(true);
  });

  it("matches via the message when neither errorName nor shortMessage is set", () => {
    const error = {
      message: "ChannelNameExists(string)",
    };
    expect(isContractError(error, "ChannelNameExists")).toBe(true);
  });

  it("walks nested cause chains until a match is found", () => {
    const innermost = { errorName: "TargetIdExists" };
    const middle = { name: "ContractFunctionRevertedError", cause: innermost };
    const outer = {
      name: "ContractFunctionExecutionError",
      message: "Failed",
      cause: middle,
    };

    expect(isContractError(outer, "TargetIdExists")).toBe(true);
  });

  it("does not match unrelated revert names", () => {
    const error = {
      errorName: "InsufficientBalance",
      shortMessage: "execution reverted with InsufficientBalance",
    };

    expect(isContractError(error, "TargetIdExists")).toBe(false);
    expect(isContractError(error, "TagAlreadyExists")).toBe(false);
  });

  it("returns false for null, undefined, primitive, and self-referential causes", () => {
    expect(isContractError(null, "Foo")).toBe(false);
    expect(isContractError(undefined, "Foo")).toBe(false);
    expect(isContractError("ChannelNameExists", "ChannelNameExists")).toBe(false);
    expect(isContractError(42, "Foo")).toBe(false);

    const cyclic: Record<string, unknown> = { message: "no match here" };
    cyclic.cause = cyclic;
    expect(isContractError(cyclic, "Whatever")).toBe(false);
  });

  it("does not partial-match across error names that share a prefix", () => {
    const error = { errorName: "ChannelNameExistsExtended" };
    // errorName equality is strict, but shortMessage/message use includes.
    // The strict errorName path should not match a different name.
    expect(isContractError({ errorName: "ChannelNameExistsExtended" }, "ChannelNameExists")).toBe(false);

    // Substring matches (shortMessage/message) DO match by design — Solidity
    // error names are unique in our codebase, so substring is acceptable for
    // human-readable revert strings.
    const partial = { shortMessage: "reverted with ChannelNameExists(name)" };
    expect(isContractError(partial, "ChannelNameExists")).toBe(true);

    void error;
  });
});
