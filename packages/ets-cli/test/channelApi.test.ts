import {
  ContractFunctionExecutionError,
  ContractFunctionRevertedError,
  ContractFunctionZeroDataError,
  HttpRequestError,
  createPublicClient,
  custom,
  encodeAbiParameters,
} from "viem";
import { describe, expect, it } from "vitest";
import {
  ChannelProfileReadError,
  MAX_CHANNEL_DESCRIPTION_BYTES,
  MAX_CHANNEL_URL_BYTES,
  type PreparedDelegation,
  assertChannelProfileWithinLimits,
  assertChannelSupportsProfile,
  assertSignableTargetData,
  buildAuthorizedTagRequest,
  buildPayload,
  decodeDelegationToken,
  encodeDelegationToken,
  isMissingContractFunction,
  normalizeForJson,
  parseBooleanArgument,
  parseDirectAttributionMode,
  parseFundingMode,
  parsePolicyAttributionMode,
  payloadToContractArgs,
  readChannelProfile,
  requestToContractArgs,
  resolveTargetDataEnvelope,
} from "../src/core/channelApi.js";

describe("core/channelApi", () => {
  it("parses supported CLI mode arguments", () => {
    expect(parseDirectAttributionMode("implicit-self")).toBe("implicit-self");
    expect(parseDirectAttributionMode("self")).toBe("self");
    expect(parseDirectAttributionMode("delegated")).toBe("delegated");
    expect(parsePolicyAttributionMode("delegated")).toBe("delegated");
    expect(parseFundingMode("router")).toBe("router");
    expect(parseBooleanArgument("true")).toBe(true);
    expect(parseBooleanArgument("false")).toBe(false);
  });

  it("accepts channel profiles at the contract's byte limits, and empty values", () => {
    expect(MAX_CHANNEL_URL_BYTES).toBe(200);
    expect(MAX_CHANNEL_DESCRIPTION_BYTES).toBe(160);
    expect(() => assertChannelProfileWithinLimits("", "")).not.toThrow();
    expect(() => assertChannelProfileWithinLimits("u".repeat(200), "d".repeat(160))).not.toThrow();
  });

  it("rejects channel profiles over the byte limits", () => {
    expect(() => assertChannelProfileWithinLimits("u".repeat(201), "")).toThrow(
      "Channel URL is 201 bytes. The maximum is 200 bytes.",
    );
    expect(() => assertChannelProfileWithinLimits("", "d".repeat(161))).toThrow(
      "Channel description is 161 bytes. The maximum is 160 bytes.",
    );
  });

  it("counts channel profile bytes, not characters", () => {
    // "é" is 2 bytes and "日" is 3 bytes in UTF-8.
    expect(() => assertChannelProfileWithinLimits("é".repeat(100), "")).not.toThrow();
    expect(() => assertChannelProfileWithinLimits(`${"é".repeat(100)}a`, "")).toThrow("Channel URL is 201 bytes");
    expect(() => assertChannelProfileWithinLimits("", `${"日".repeat(53)}a`)).not.toThrow();
    expect(() => assertChannelProfileWithinLimits("", "日".repeat(54))).toThrow("Channel description is 162 bytes");
  });

  describe("channel profile reads", () => {
    const CHANNEL = "0x1111111111111111111111111111111111111111" as const;
    const profileAbi = [
      { type: "function", name: "getChannelUrl", stateMutability: "view", inputs: [], outputs: [{ type: "string" }] },
    ] as const;

    // What viem throws when ETSChannel before v0.1.0 answers the unknown
    // selector from its payable fallback: the call succeeds with no data.
    const noDataError = new ContractFunctionExecutionError(
      new ContractFunctionZeroDataError({ functionName: "getChannelUrl" }),
      { abi: profileAbi, functionName: "getChannelUrl", contractAddress: CHANNEL },
    );
    const revertError = new ContractFunctionExecutionError(
      new ContractFunctionRevertedError({ abi: profileAbi, functionName: "getChannelUrl" }),
      { abi: profileAbi, functionName: "getChannelUrl", contractAddress: CHANNEL },
    );
    const transportError = new ContractFunctionExecutionError(
      new HttpRequestError({ url: "https://rpc.example", status: 429, details: "Too Many Requests" }),
      { abi: profileAbi, functionName: "getChannelUrl", contractAddress: CHANNEL },
    );

    function clientThatReads(handler: (functionName: string) => unknown) {
      const calls: string[] = [];
      const publicClient = {
        readContract: async ({ functionName }: { functionName: string }) => {
          calls.push(functionName);
          return handler(functionName);
        },
      };
      return { ctx: { publicClient } as any, calls };
    }

    it("counts only a call that returned no data as a missing function", () => {
      expect(isMissingContractFunction(noDataError)).toBe(true);
      // A revert is not evidence about the contract: viem also reports a
      // JSON-RPC -32603 reply as ContractFunctionRevertedError.
      expect(isMissingContractFunction(revertError)).toBe(false);
      expect(isMissingContractFunction(transportError)).toBe(false);
      expect(isMissingContractFunction(new Error("fetch failed"))).toBe(false);
      expect(isMissingContractFunction(undefined)).toBe(false);
    });

    it("returns the URL and description of an upgraded channel", async () => {
      const { ctx, calls } = clientThatReads((functionName) =>
        functionName === "getChannelUrl" ? "https://example.com" : "A description",
      );
      await expect(readChannelProfile(ctx, CHANNEL)).resolves.toEqual({
        url: "https://example.com",
        description: "A description",
      });
      expect(calls).toEqual(["getChannelUrl", "getChannelDescription"]);
    });

    it("returns null for a channel whose logic has no profile getters", async () => {
      const noData = clientThatReads(() => {
        throw noDataError;
      });
      await expect(readChannelProfile(noData.ctx, CHANNEL)).resolves.toBeNull();
    });

    it("treats a revert as a failed read, not as a channel without profile support", async () => {
      const reverted = clientThatReads(() => {
        throw revertError;
      });
      await expect(readChannelProfile(reverted.ctx, CHANNEL)).rejects.toBeInstanceOf(ChannelProfileReadError);
    });

    // The cases below go through a real viem client and a fake JSON-RPC
    // transport, so they cover how viem classifies each provider reply.
    describe("through a JSON-RPC transport", () => {
      function clientForReply(reply: () => unknown) {
        const methods: string[] = [];
        const publicClient = createPublicClient({
          transport: custom(
            {
              request: async ({ method }: { method: string }) => {
                methods.push(method);
                return reply();
              },
            },
            { retryCount: 0 },
          ),
        });
        return { ctx: { publicClient } as any, methods };
      }

      const rpcError = (code: number, message: string, data?: string) => () => {
        throw Object.assign(new Error(message), { code, data });
      };

      it("an upgraded channel's ABI-encoded strings are returned", async () => {
        const { ctx, methods } = clientForReply(() =>
          encodeAbiParameters([{ type: "string" }], ["https://example.com"]),
        );
        await expect(readChannelProfile(ctx, CHANNEL)).resolves.toEqual({
          url: "https://example.com",
          description: "https://example.com",
        });
        expect(methods).toEqual(["eth_call", "eth_call"]);
      });

      it('an empty "0x" reply means no profile support: null', async () => {
        const { ctx } = clientForReply(() => "0x");
        await expect(readChannelProfile(ctx, CHANNEL)).resolves.toBeNull();
        await expect(assertChannelSupportsProfile(ctx, CHANNEL, "OldChannel")).rejects.toThrow(
          "does not support a channel profile",
        );
      });

      it("a -32603 Internal error reply is a failed read", async () => {
        const { ctx } = clientForReply(rpcError(-32603, "Internal error"));
        await expect(readChannelProfile(ctx, CHANNEL)).rejects.toBeInstanceOf(ChannelProfileReadError);
        // The guard reports the read failure, not "does not support a channel profile".
        const failure = await assertChannelSupportsProfile(ctx, CHANNEL, "NewChannel").catch((error) => error);
        expect(failure).toBeInstanceOf(ChannelProfileReadError);
        expect(failure.message).not.toContain("does not support a channel profile");
      });

      it("a code 3 execution reverted reply is a failed read", async () => {
        const { ctx } = clientForReply(rpcError(3, "execution reverted", "0x"));
        await expect(readChannelProfile(ctx, CHANNEL)).rejects.toBeInstanceOf(ChannelProfileReadError);
      });

      it("a -32000 server error reply is a failed read", async () => {
        const { ctx } = clientForReply(rpcError(-32000, "header not found"));
        await expect(readChannelProfile(ctx, CHANNEL)).rejects.toBeInstanceOf(ChannelProfileReadError);
      });

      it("a -32005 rate limit reply is a failed read", async () => {
        const { ctx } = clientForReply(rpcError(-32005, "rate limit exceeded"));
        await expect(readChannelProfile(ctx, CHANNEL)).rejects.toBeInstanceOf(ChannelProfileReadError);
      });

      it("a network failure is a failed read", async () => {
        const { ctx } = clientForReply(() => {
          throw new TypeError("fetch failed");
        });
        await expect(readChannelProfile(ctx, CHANNEL)).rejects.toBeInstanceOf(ChannelProfileReadError);
      });
    });

    it("throws ChannelProfileReadError when the RPC fails, not null", async () => {
      const { ctx } = clientThatReads(() => {
        throw transportError;
      });
      const failure = await readChannelProfile(ctx, CHANNEL).catch((error) => error);
      expect(failure).toBeInstanceOf(ChannelProfileReadError);
      expect(failure.message).toContain(`Could not read the profile of channel ${CHANNEL}`);
      expect(failure.cause).toBe(transportError);

      const plain = clientThatReads(() => {
        throw new Error("socket hang up");
      });
      await expect(readChannelProfile(plain.ctx, CHANNEL)).rejects.toThrow("socket hang up");
    });

    it("set-profile guard: stops before sending when the channel has no profile support", async () => {
      const { ctx, calls } = clientThatReads(() => {
        throw noDataError;
      });
      await expect(assertChannelSupportsProfile(ctx, CHANNEL, "OldChannel")).rejects.toThrow(
        'Channel "OldChannel" does not support a channel profile: its logic predates ETSChannel v0.1.0. No transaction was sent.',
      );
      // It stopped at the first read.
      expect(calls).toEqual(["getChannelUrl"]);
    });

    it("set-profile guard: passes for an upgraded channel and surfaces RPC failures", async () => {
      const upgraded = clientThatReads(() => "");
      await expect(assertChannelSupportsProfile(upgraded.ctx, CHANNEL, "NewChannel")).resolves.toBeUndefined();

      const failing = clientThatReads(() => {
        throw transportError;
      });
      await expect(assertChannelSupportsProfile(failing.ctx, CHANNEL, "NewChannel")).rejects.toBeInstanceOf(
        ChannelProfileReadError,
      );
    });
  });

  it("round-trips delegation bearer tokens", () => {
    const prepared: PreparedDelegation = {
      channelAddress: "0x1111111111111111111111111111111111111111",
      policyAddress: "0x2222222222222222222222222222222222222222",
      delegation: {
        version: 1,
        tagger: "0x3333333333333333333333333333333333333333",
        channel: "0x1111111111111111111111111111111111111111",
        validUntil: 1_800_000_000,
        epoch: "2",
        chainId: 84532,
      },
      delegationArgs: {
        version: 1,
        tagger: "0x3333333333333333333333333333333333333333",
        channel: "0x1111111111111111111111111111111111111111",
        validUntil: 1_800_000_000n,
        epoch: 2n,
        chainId: 84532n,
      },
      signature: "0xabcdef",
      typedData: {} as PreparedDelegation["typedData"],
    };

    const token = encodeDelegationToken(prepared, "0x4444444444444444444444444444444444444444");
    const decoded = decodeDelegationToken(token);

    expect(decoded.signer).toBe("0x4444444444444444444444444444444444444444");
    expect(decoded.channelAddress).toBe(prepared.channelAddress);
    expect(decoded.policyAddress).toBe(prepared.policyAddress);
    expect(decoded.delegation.tagger).toBe(prepared.delegation.tagger);
    expect(decoded.delegation.epoch).toBe(prepared.delegation.epoch);
    expect(decoded.delegationSignature).toBe(prepared.signature);
  });

  it("builds a canonical authorized request and contract args", () => {
    const payload = buildPayload({
      targetURI: "https://example.com",
      tagStrings: ["#ets", "#channel-api"],
      recordType: "bookmark",
      targetDataVersion: 0,
      targetData: "0x",
    });
    const request = buildAuthorizedTagRequest({
      channelAddress: "0x1111111111111111111111111111111111111111",
      action: "applyTags",
      attributionModeClaim: 3,
      tagger: "0x2222222222222222222222222222222222222222",
      payload,
      maxTotalFeeWei: 42n,
      deadline: 1_800_000_000n,
      chainId: 84532,
      clientRequestId: "cli-seed",
      policyRevision: 7n,
    });
    const args = requestToContractArgs(request);

    expect(request.requestVersion).toBe(1);
    expect(request.action).toBe(0);
    expect(request.attributionModeClaim).toBe(3);
    expect(request.maxTotalFeeWei).toBe("42");
    expect(request.policyRevision).toBe("7");
    expect(request.clientRequestId).toMatch(/^0x[a-f0-9]{64}$/);
    expect(args.maxTotalFeeWei).toBe(42n);
    expect(args.policyRevision).toBe(7n);
    expect(args.clientRequestId).toMatch(/^0x[a-f0-9]{64}$/);
  });

  it("normalizes bigint-heavy payloads for JSON output", () => {
    expect(
      normalizeForJson({
        fee: 10n,
        nested: { cap: 20n },
        list: [1n, "ok"],
      }),
    ).toEqual({
      fee: "10",
      nested: { cap: "20" },
      list: ["1", "ok"],
    });
  });

  it("resolves target-data flags into the exact-byte envelope", () => {
    expect(resolveTargetDataEnvelope({})).toEqual({ targetDataVersion: 0, targetData: "0x" });
    expect(resolveTargetDataEnvelope({ targetData: "0xdeadbeef", targetDataVersion: "2" })).toEqual({
      targetDataVersion: 2,
      targetData: "0xdeadbeef",
    });
    // Inline JSON is UTF-8 encoded exactly as given and defaults to version 1.
    expect(resolveTargetDataEnvelope({ targetData: '{"title":"A"}' })).toEqual({
      targetDataVersion: 1,
      targetData: "0x7b227469746c65223a2241227d",
    });
    expect(() => resolveTargetDataEnvelope({ targetData: "0x", targetDataFile: "/tmp/x" })).toThrow(/not both/);
    expect(() => resolveTargetDataEnvelope({ targetData: "0x00", targetDataVersion: "70000" })).toThrow(/0-65535/);
    // A 0x prefix always means raw bytes: malformed hex fails loudly here
    // instead of surfacing later as a raw schema error.
    expect(() => resolveTargetDataEnvelope({ targetData: "0xabc" })).toThrow(/even-length hexadecimal/);
    expect(() => resolveTargetDataEnvelope({ targetData: "0xzz" })).toThrow(/even-length hexadecimal/);
    expect(() => resolveTargetDataEnvelope({ targetData: "0X7B7D" })).toThrow(/even-length hexadecimal/);
  });

  it("refuses to sign envelopes the contract would revert on", () => {
    const base = { targetURI: "https://example.com", tagStrings: ["#ets"], recordType: "bookmark" };
    // Valid empty envelope passes.
    expect(() =>
      assertSignableTargetData(buildPayload({ ...base, targetDataVersion: 0, targetData: "0x" })),
    ).not.toThrow();
    // version-0-iff-empty invariant.
    expect(() =>
      assertSignableTargetData(buildPayload({ ...base, targetDataVersion: 0, targetData: "0x7b7d" })),
    ).toThrow(/InvalidTargetDataEnvelope/);
    // Per-input 2,048-byte cap.
    expect(() =>
      assertSignableTargetData(buildPayload({ ...base, targetDataVersion: 2, targetData: `0x${"61".repeat(2049)}` })),
    ).toThrow(/TargetDataSizeExceeded/);
    // Version 1 must carry valid ETS Target Metadata v0 bytes.
    expect(() => assertSignableTargetData(buildPayload({ ...base, targetDataVersion: 1, targetData: "0x7b" }))).toThrow(
      /not valid ETS Target Metadata v0/,
    );
    // Opaque bytes under another nonzero version are accepted.
    expect(() =>
      assertSignableTargetData(buildPayload({ ...base, targetDataVersion: 2, targetData: "0x7b" })),
    ).not.toThrow();
  });

  it("carries the envelope fields into the contract payload args", () => {
    const payload = buildPayload({
      targetURI: "https://example.com",
      tagStrings: ["#ets"],
      recordType: "bookmark",
      targetDataVersion: 1,
      targetData: "0x7b227469746c65223a2241227d",
    });
    expect(payloadToContractArgs(payload)).toEqual({
      inputs: [
        {
          targetURI: "https://example.com",
          tagStrings: ["#ets"],
          recordType: "bookmark",
          targetDataVersion: 1,
          targetData: "0x7b227469746c65223a2241227d",
        },
      ],
    });
  });
});
