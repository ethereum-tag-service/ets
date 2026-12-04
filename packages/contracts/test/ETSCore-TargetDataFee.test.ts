import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  type AuthorizedTagRequest as ChannelApiAuthorizedTagRequest,
  genericWebTargetMetadataBytes,
  hashExtendedTagExecutionPayload,
  toAuthorizedTagRequestTypedData,
} from "@ethereum-tag-service/channel-api-types";
import { parseEther, parseEventLogs, zeroAddress } from "viem";
import { loadETSCoreFixture } from "./fixtures/etsCoreFixture.js";
import { coreAsChannel, extendInputs } from "./helpers/channelApi.js";
import { expectCustomError } from "./helpers/customErrors.js";

/**
 * ets-yxy3: the per-input target-data fee. Every raw input that carries a
 * non-empty envelope (targetDataVersion != 0) pays `targetDataFee` once, for
 * every action (APPEND incl. no-op, REPLACE, REMOVE), on top of any tag fees;
 * msg.value must match exactly on every write path. Spec:
 * docs/architecture/AUTONOMOUS-TARGET-DATA-SPEC.md §8, §14.4.
 */
describe("ETS Core target-data fee", async () => {
  const { accounts, contracts, publicClient, viem, taggingFee, targetDataFee } = await loadETSCoreFixture();
  const caller = contracts.ChannelCaller.address as `0x${string}`;
  const channel = contracts.ETSChannel.address as `0x${string}`;
  const channelOwner = accounts.ETSPlatform.account;
  const tagger = accounts.User2.account.address;
  const combinedAbi = [...contracts.ETS.abi, ...contracts.ETSChannel.abi, ...contracts.ChannelApiPolicyPlugin.abi];
  const ENVELOPE = { targetDataVersion: 1, targetData: genericWebTargetMetadataBytes } as const;
  const EMPTY = { targetDataVersion: 0, targetData: "0x" } as const;

  let uriCounter = 0;
  function freshInput(envelope: { targetDataVersion: number; targetData: `0x${string}` } = EMPTY) {
    uriCounter += 1;
    return {
      targetURI: `https://ets.xyz/target-data-fee/${uriCounter}`,
      tagStrings: [`#TdFee${uriCounter}`],
      recordType: "bookmark",
      ...envelope,
    };
  }

  async function treasury() {
    return (await contracts.ETSAccessControls.read.getPlatformAddress()) as `0x${string}`;
  }

  async function core(functionName: string, input: ReturnType<typeof freshInput>, value: bigint) {
    const hash = await coreAsChannel({
      contracts,
      functionName,
      args: [input, tagger, caller],
      account: accounts.User1.account,
      value,
    });
    return publicClient.waitForTransactionReceipt({ hash });
  }

  function feeEvents(receipt: any) {
    return {
      tagFees: parseEventLogs({ abi: contracts.ETS.abi, logs: receipt.logs, eventName: "TaggingFeesAccrued" }) as any[],
      dataFees: parseEventLogs({
        abi: contracts.ETS.abi,
        logs: receipt.logs,
        eventName: "TargetDataFeeAccrued",
      }) as any[],
    };
  }

  /// Creates a record (one new tag, empty envelope) through the mock channel.
  async function createRecord() {
    const input = freshInput();
    await core("applyTagsWithRawInput", input, taggingFee);
    return input;
  }

  describe("admin parameter", () => {
    it("is initialized from the deploy parameters", async () => {
      assert.equal(targetDataFee, parseEther("0.01"));
    });

    it("is settable by admin only and emits TargetDataFeeSet", async () => {
      await expectCustomError(
        () => contracts.ETS.write.setTargetDataFee([1n], { account: accounts.User1.account }),
        "CallerNotAdministrator",
        combinedAbi,
      );

      const hash = await contracts.ETS.write.setTargetDataFee([123n], { account: accounts.ETSPlatform.account });
      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      const events = parseEventLogs({ abi: contracts.ETS.abi, logs: receipt.logs, eventName: "TargetDataFeeSet" });
      assert.equal(events.length, 1);
      assert.equal((events[0].args as any).newTargetDataFee, 123n);
      assert.equal(await contracts.ETS.read.targetDataFee(), 123n);

      await contracts.ETS.write.setTargetDataFee([targetDataFee], { account: accounts.ETSPlatform.account });
      assert.equal(await contracts.ETS.read.targetDataFee(), targetDataFee);
    });
  });

  describe("charging on raw-input write paths", () => {
    it("charges tag fees plus the target-data fee on record creation and accrues both to the treasury", async () => {
      const recipient = await treasury();
      const before = await contracts.ETS.read.accrued([recipient]);
      const receipt = await core("applyTagsWithRawInput", freshInput(ENVELOPE), taggingFee + targetDataFee);
      assert.equal(await contracts.ETS.read.accrued([recipient]), before + taggingFee + targetDataFee);

      const { tagFees, dataFees } = feeEvents(receipt);
      assert.equal(tagFees.length, 1);
      assert.equal(tagFees[0].args.amount, taggingFee);
      assert.equal(dataFees.length, 1);
      assert.equal(dataFees[0].args.treasury.toLowerCase(), recipient.toLowerCase());
      assert.equal(dataFees[0].args.channel.toLowerCase(), caller.toLowerCase());
      assert.equal(dataFees[0].args.tagger.toLowerCase(), tagger.toLowerCase());
      assert.equal(dataFees[0].args.amount, targetDataFee);
    });

    it("charges the target-data fee on a no-op APPEND carrying an envelope", async () => {
      const input = await createRecord();
      const recipient = await treasury();
      const before = await contracts.ETS.read.accrued([recipient]);
      const receipt = await core("applyTagsWithRawInput", { ...input, ...ENVELOPE }, targetDataFee);
      assert.equal(await contracts.ETS.read.accrued([recipient]), before + targetDataFee);
      const { tagFees, dataFees } = feeEvents(receipt);
      assert.equal(tagFees.length, 0);
      assert.equal(dataFees.length, 1);
      assert.equal(dataFees[0].args.amount, targetDataFee);
    });

    it("charges new-tag fees plus the target-data fee on a real APPEND carrying an envelope", async () => {
      const input = await createRecord();
      const appended = { ...input, tagStrings: [...input.tagStrings, `${input.tagStrings[0]}More`], ...ENVELOPE };
      const recipient = await treasury();
      const before = await contracts.ETS.read.accrued([recipient]);
      const receipt = await core("applyTagsWithRawInput", appended, taggingFee + targetDataFee);
      assert.equal(await contracts.ETS.read.accrued([recipient]), before + taggingFee + targetDataFee);
      const { tagFees, dataFees } = feeEvents(receipt);
      assert.equal(tagFees[0].args.tagCount, 1n);
      assert.equal(dataFees[0].args.amount, targetDataFee);
    });

    it("charges the target-data fee on REPLACE and REMOVE carrying an envelope", async () => {
      const input = await createRecord();
      const recipient = await treasury();

      let before = await contracts.ETS.read.accrued([recipient]);
      let receipt = await core("replaceTagsWithRawInput", { ...input, ...ENVELOPE }, targetDataFee);
      assert.equal(await contracts.ETS.read.accrued([recipient]), before + targetDataFee);
      assert.equal(feeEvents(receipt).dataFees.length, 1);

      before = await contracts.ETS.read.accrued([recipient]);
      receipt = await core("removeTagsWithRawInput", { ...input, ...ENVELOPE }, targetDataFee);
      assert.equal(await contracts.ETS.read.accrued([recipient]), before + targetDataFee);
      const { tagFees, dataFees } = feeEvents(receipt);
      assert.equal(tagFees.length, 0);
      assert.equal(dataFees.length, 1);
      assert.equal(dataFees[0].args.amount, targetDataFee);
    });

    it("charges no target-data fee for an empty envelope", async () => {
      const input = await createRecord();
      const recipient = await treasury();
      const before = await contracts.ETS.read.accrued([recipient]);
      for (const fn of ["applyTagsWithRawInput", "replaceTagsWithRawInput", "removeTagsWithRawInput"]) {
        const receipt = await core(fn, input, 0n);
        assert.equal(feeEvents(receipt).dataFees.length, 0, fn);
      }
      assert.equal(await contracts.ETS.read.accrued([recipient]), before);
    });

    it("reverts any msg.value mismatch on every raw-input path, including formerly stranded no-op ETH", async () => {
      const input = await createRecord();
      const withData = { ...input, ...ENVELOPE };
      const cases: [string, typeof input, bigint][] = [
        // Envelope present: exactly targetDataFee is owed (no new tags).
        ["applyTagsWithRawInput", withData, 0n],
        ["applyTagsWithRawInput", withData, targetDataFee + 1n],
        ["replaceTagsWithRawInput", withData, targetDataFee - 1n],
        ["removeTagsWithRawInput", withData, 0n],
        ["removeTagsWithRawInput", withData, targetDataFee + taggingFee],
        // Empty envelope no-ops: ETH sent used to be retained unaccrued.
        ["applyTagsWithRawInput", input, 1n],
        ["replaceTagsWithRawInput", input, taggingFee],
        ["removeTagsWithRawInput", input, 1n],
        // Creation: tag fee alone no longer covers an envelope.
        ["applyTagsWithRawInput", freshInput(ENVELOPE), taggingFee],
      ];
      for (const [fn, rawInput, value] of cases) {
        await expectCustomError(() => core(fn, rawInput, value), "WrongFeeSupplied", combinedAbi);
      }
    });

    it("reverts the AndMode variants on a fee mismatch too", async () => {
      const input = await createRecord();
      for (const fn of [
        "applyTagsWithRawInputAndMode",
        "replaceTagsWithRawInputAndMode",
        "removeTagsWithRawInputAndMode",
      ]) {
        await expectCustomError(
          () =>
            coreAsChannel({
              contracts,
              functionName: fn,
              args: [{ ...input, ...ENVELOPE }, tagger, caller, 0],
              account: accounts.User1.account,
              value: 0n,
            }),
          "WrongFeeSupplied",
          combinedAbi,
        );
      }
    });
  });

  describe("precomputed-ID paths (no envelope)", () => {
    it("charge no target-data fee and reject ETH sent with a no-op", async () => {
      const input = await createRecord();
      const targetId = await contracts.ETSTarget.read.computeTargetId([input.targetURI]);
      const recordId = await contracts.ETS.read.computeTaggingRecordIdFromCompositeKey([
        targetId,
        input.recordType,
        caller,
        tagger,
      ]);
      const tagId = await contracts.ETSToken.read.getTagIdByString([input.tagStrings[0]]);

      for (const functionName of ["appendTags", "replaceTags"]) {
        await expectCustomError(
          () =>
            coreAsChannel({
              contracts,
              functionName,
              args: [recordId, [tagId], tagger],
              account: accounts.User1.account,
              value: targetDataFee,
            }),
          "WrongFeeSupplied",
          combinedAbi,
        );
        const hash = await coreAsChannel({
          contracts,
          functionName,
          args: [recordId, [tagId], tagger],
          account: accounts.User1.account,
          value: 0n,
        });
        const receipt = await publicClient.waitForTransactionReceipt({ hash });
        assert.equal(feeEvents(receipt).dataFees.length, 0, functionName);
      }

      // Creation by composite key pays the tag fee only.
      const otherTarget = freshInput();
      await contracts.ETSTarget.write.getOrCreateTargetId([otherTarget.targetURI], {
        account: accounts.User2.account,
      });
      const otherTargetId = await contracts.ETSTarget.read.computeTargetId([otherTarget.targetURI]);
      const hash = await coreAsChannel({
        contracts,
        functionName: "applyTagsWithCompositeKey",
        args: [[tagId], otherTargetId, "bookmark", tagger, caller],
        account: accounts.User1.account,
        value: taggingFee,
      });
      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      const { tagFees, dataFees } = feeEvents(receipt);
      assert.equal(tagFees.length, 1);
      assert.equal(dataFees.length, 0);
    });
  });

  describe("quotes", () => {
    it("computeTaggingFeeFromRawInput adds the target-data fee for every action when an envelope is present", async () => {
      const input = await createRecord();
      for (const action of [0, 1, 2]) {
        const [withData] = await contracts.ETS.read.computeTaggingFeeFromRawInput([
          { ...input, ...ENVELOPE },
          caller,
          tagger,
          action,
        ]);
        const [without] = await contracts.ETS.read.computeTaggingFeeFromRawInput([input, caller, tagger, action]);
        assert.equal(withData, without + targetDataFee, `action ${action}`);
        assert.equal(without, 0n, `action ${action}: no new tags`);
      }
    });

    it("quoteTaggingRequestFromRawInput charges each envelope-carrying input once", async () => {
      const input = await createRecord();
      const fresh = freshInput(ENVELOPE);
      const [fee] = await contracts.ETS.read.quoteTaggingRequestFromRawInput([
        [{ ...input, ...ENVELOPE }, fresh, { ...fresh, targetDataVersion: 0, targetData: "0x" }],
        caller,
        tagger,
        0,
        0,
      ]);
      // input: no-op + envelope; fresh: 1 new tag + envelope; repeat of fresh: no-op, empty.
      assert.equal(fee, targetDataFee + taggingFee + targetDataFee);

      const [removeFee] = await contracts.ETS.read.quoteTaggingRequestFromRawInput([
        [{ ...input, ...ENVELOPE }],
        caller,
        tagger,
        2,
        0,
      ]);
      assert.equal(removeFee, targetDataFee);
    });
  });

  describe("through ETSChannel", () => {
    const emptyDelegation = {
      version: 0,
      tagger: zeroAddress,
      channel: zeroAddress,
      validUntil: 0n,
      epoch: 0n,
      chainId: 0n,
    } as const;
    let clientRequestCounter = 0x9900n;

    /// Fresh policy with SELF attribution and the given funding mode bit
    /// (1 = ROUTER with User4 as submitter, 2 = SPONSORED).
    async function installPolicy(fundingMode: 1 | 2) {
      const policy = await viem.deployContract("ChannelApiPolicyPlugin", []);
      await contracts.ETSChannel.write.setChannelApiPolicy([policy.address], { account: channelOwner });
      await policy.write.setApiEnabled([channel, true], { account: channelOwner });
      await policy.write.setFundingMode([channel, fundingMode, true], { account: channelOwner });
      await policy.write.setAttributionMode([channel, 2, true], { account: channelOwner });
      if (fundingMode === 1) {
        const validUntil = Number((await publicClient.getBlock()).timestamp + 3600n);
        await policy.write.addRouterSubmitter([channel, accounts.User4.account.address, validUntil], {
          account: channelOwner,
        });
      }
      return policy;
    }

    async function submitSigned(policy: any, inputs: any[], action: number, submitter: any) {
      const payload = { inputs: extendInputs(inputs) };
      const block = await publicClient.getBlock();
      const chainId = await publicClient.getChainId();
      clientRequestCounter += 1n;
      const policyRevision = await policy.read.policyRevision([channel]);
      const typed: ChannelApiAuthorizedTagRequest = {
        requestVersion: 1,
        channel,
        action,
        attributionModeClaim: 2,
        tagger,
        inputsHash: hashExtendedTagExecutionPayload(payload),
        maxTotalFeeWei: (2n ** 128n).toString(),
        deadline: Number(block.timestamp + 3600n),
        chainId,
        clientRequestId: `0x${clientRequestCounter.toString(16).padStart(64, "0")}` as `0x${string}`,
        policyRevision: policyRevision.toString(),
      };
      const args = {
        ...typed,
        maxTotalFeeWei: 2n ** 128n,
        deadline: BigInt(typed.deadline),
        chainId: BigInt(chainId),
        policyRevision,
      };
      const requestSignature = await accounts.User2.signTypedData({
        account: accounts.User2.account,
        ...toAuthorizedTagRequestTypedData(typed),
      });
      const quote = await contracts.ETSChannel.read.quoteAuthorizedRequest([args, payload]);
      if (quote.totalFeeWei > 0n) {
        await contracts.ETSChannel.write.deposit({ account: channelOwner, value: quote.totalFeeWei });
      }
      const method = action === 1 ? "replaceTags" : action === 2 ? "removeTags" : "applyTags";
      const send = () =>
        contracts.ETSChannel.write[method](
          [args, payload, { requestSignature, delegation: emptyDelegation, delegationSignature: "0x" }],
          { account: submitter.account },
        );
      return { quote, send };
    }

    async function run(policy: any, inputs: any[], action: number, submitter: any) {
      const { quote, send } = await submitSigned(policy, inputs, action, submitter);
      const receipt = await publicClient.waitForTransactionReceipt({ hash: await send() });
      return { quote, receipt };
    }

    for (const [label, mode, submitter] of [
      ["SPONSORED", 2, accounts.User3],
      ["ROUTER", 1, accounts.User4],
    ] as const) {
      it(`${label}: the channel pays the fee on no-op APPEND, REPLACE, and REMOVE, and the policy budget consumes it`, async () => {
        const policy = await installPolicy(mode);
        const input = freshInput();
        const created = await run(policy, [input], 0, submitter);
        assert.equal(created.quote.totalFeeWei, taggingFee);

        const recipient = await treasury();
        for (const action of [0, 1, 2]) {
          const spentBefore = await policy.read.spentInCurrentWindow([channel]);
          const accruedBefore = await contracts.ETS.read.accrued([recipient]);
          const { quote, receipt } = await run(policy, [{ ...input, ...ENVELOPE }], action, submitter);
          assert.equal(quote.protocolFeeWei, targetDataFee, `${label} action ${action} quote`);
          assert.equal(
            await policy.read.spentInCurrentWindow([channel]),
            spentBefore + targetDataFee,
            `${label} action ${action} budget`,
          );
          assert.equal(await contracts.ETS.read.accrued([recipient]), accruedBefore + targetDataFee);
          const { dataFees } = feeEvents(receipt);
          assert.equal(dataFees.length, 1);
          assert.equal(dataFees[0].args.channel.toLowerCase(), channel.toLowerCase());
          assert.equal(dataFees[0].args.tagger.toLowerCase(), tagger.toLowerCase());
        }
        await contracts.ETSChannel.write.setChannelApiPolicy([contracts.ChannelApiPolicyPlugin.address], {
          account: channelOwner,
        });
      });
    }

    it("the channel spend cap now bounds no-op observations", async () => {
      const policy = await installPolicy(2);
      const input = freshInput();
      await run(policy, [input], 0, accounts.User3);
      await policy.write.setRiskCaps([channel, 2n ** 128n, targetDataFee * 2n, 3600n], { account: channelOwner });

      for (let i = 0; i < 2; i += 1) {
        await run(policy, [{ ...input, ...ENVELOPE }], 0, accounts.User3);
      }
      const third = await submitSigned(policy, [{ ...input, ...ENVELOPE }], 0, accounts.User3);
      await expectCustomError(third.send, "SpendCapExceeded", combinedAbi);

      // Empty-envelope no-ops cost no fee and stay under the cap.
      await run(policy, [input], 0, accounts.User3);
      await contracts.ETSChannel.write.setChannelApiPolicy([contracts.ChannelApiPolicyPlugin.address], {
        account: channelOwner,
      });
    });
  });
});
