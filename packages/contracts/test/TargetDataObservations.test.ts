import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  type AuthorizedTagRequest as ChannelApiAuthorizedTagRequest,
  encodeTargetMetadataV0,
  extendedInputsHashFixtures,
  genericWebTargetMetadataBytes,
  hashExtendedTagExecutionPayload,
  hashTargetData,
  maxSizeTargetMetadataBytes,
  targetDataByteLength,
  targetDataClassificationFixtures,
  targetDataEnvelopeRejectionFixtures,
  toAuthorizedTagRequestTypedData,
} from "@ethereum-tag-service/channel-api-types";
import { encodeFunctionData, parseEventLogs, stringToHex, zeroAddress } from "viem";
import { loadETSCoreFixture } from "./fixtures/etsCoreFixture.js";
import { coreAsChannel, extendInputs, writeImplicitSelfTags } from "./helpers/channelApi.js";
import { expectCustomError } from "./helpers/customErrors.js";

/**
 * Autonomous target data (ets-ount.5): envelope validation, §9 caps including
 * the transaction-scope transient accumulator, §5.4 write-path gating, the
 * frozen TargetDataObserved event, and the onchain gas budget matrix.
 * Spec: docs/architecture/AUTONOMOUS-TARGET-DATA-SPEC.md.
 */
describe("Target data observations", async () => {
  const { accounts, contracts, publicClient, viem, taggingFee, targetDataFee } = await loadETSCoreFixture();
  const channel = contracts.ETSChannel.address as `0x${string}`;
  const channelOwner = accounts.ETSPlatform.account;

  const combinedAbi = [...contracts.ETS.abi, ...contracts.ETSTarget.abi, ...contracts.ETSChannel.abi];

  // The default policy caps requests at 1 record; the spec §9 scenarios need
  // the full 10-input protocol surface.
  await contracts.ChannelApiPolicyPlugin.write.setRequestSizeLimits([channel, 10, 10, 100], {
    account: accounts.ETSPlatform.account,
  });

  const EMPTY = { targetDataVersion: 0, targetData: "0x" } as const;

  const emptyDelegation = {
    version: 0,
    tagger: zeroAddress,
    channel: zeroAddress,
    validUntil: 0n,
    epoch: 0n,
    chainId: 0n,
  } as const;

  let uriCounter = 0;
  function freshInput(envelope: { targetDataVersion: number; targetData: `0x${string}` } = EMPTY) {
    uriCounter += 1;
    return {
      targetURI: `https://ets.xyz/target-data/${uriCounter}`,
      tagStrings: [`#TargetData${uriCounter}`],
      recordType: "bookmark",
      ...envelope,
    };
  }

  let clientRequestCounter = 0x7000n;
  function nextClientRequestId() {
    clientRequestCounter += 1n;
    return `0x${clientRequestCounter.toString(16).padStart(64, "0")}` as `0x${string}`;
  }

  function observedEvents(receipt: any) {
    return parseEventLogs({
      abi: contracts.ETSTarget.abi,
      logs: receipt.logs,
      eventName: "TargetDataObserved",
    }) as any[];
  }

  async function prepareRequest({
    action,
    attributionModeClaim,
    tagger,
    payload,
    policyRevision,
  }: {
    action: number;
    attributionModeClaim: number;
    tagger: `0x${string}`;
    payload: { inputs: any[] };
    policyRevision: bigint;
  }) {
    const block = await publicClient.getBlock();
    const chainId = await publicClient.getChainId();
    const deadline = Number(block.timestamp + 3600n);
    const typed: ChannelApiAuthorizedTagRequest = {
      requestVersion: 1,
      channel,
      action,
      attributionModeClaim,
      tagger,
      inputsHash: hashExtendedTagExecutionPayload(payload),
      maxTotalFeeWei: (2n ** 128n).toString(),
      deadline,
      chainId,
      clientRequestId: nextClientRequestId(),
      policyRevision: policyRevision.toString(),
    };
    const args = {
      ...typed,
      maxTotalFeeWei: 2n ** 128n,
      deadline: BigInt(deadline),
      chainId: BigInt(chainId),
      policyRevision,
    };
    return { typed, args };
  }

  async function signRequest(signer: any, request: ChannelApiAuthorizedTagRequest) {
    return signer.signTypedData({
      account: signer.account,
      ...toAuthorizedTagRequestTypedData(request),
    });
  }

  /// Fresh policy configured for sponsored SELF submissions (spec §15.1 path).
  async function installSelfPolicy() {
    const policy = await viem.deployContract("ChannelApiPolicyPlugin", []);
    await contracts.ETSChannel.write.setChannelApiPolicy([policy.address], { account: channelOwner });
    await policy.write.setApiEnabled([channel, true], { account: channelOwner });
    await policy.write.setFundingMode([channel, 2, true], { account: channelOwner });
    await policy.write.setAttributionMode([channel, 2, true], { account: channelOwner });
    await policy.write.setRequestSizeLimits([channel, 10, 10, 100], { account: channelOwner });
    return policy;
  }

  async function submitSignedSelf(policy: any, inputs: any[], action = 0) {
    const payload = { inputs: extendInputs(inputs) };
    const prepared = await prepareRequest({
      action,
      attributionModeClaim: 2,
      tagger: accounts.User2.account.address,
      payload,
      policyRevision: await policy.read.policyRevision([channel]),
    });
    const requestSignature = await signRequest(accounts.User2, prepared.typed);
    const quote = await contracts.ETSChannel.read.quoteAuthorizedRequest([prepared.args, payload]);
    if (quote.totalFeeWei > 0n) {
      await contracts.ETSChannel.write.deposit({ account: channelOwner, value: quote.totalFeeWei });
    }
    const method = action === 1 ? "replaceTags" : action === 2 ? "removeTags" : "applyTags";
    const txHash = await contracts.ETSChannel.write[method](
      [prepared.args, payload, { requestSignature, delegation: emptyDelegation, delegationSignature: "0x" }],
      { account: accounts.User3.account },
    );
    return publicClient.waitForTransactionReceipt({ hash: txHash });
  }

  describe("observation emission (spec §5, §8)", () => {
    it("emits the frozen TargetDataObserved event for an IMPLICIT_SELF apply with a v1 envelope", async () => {
      const input = freshInput({ targetDataVersion: 1, targetData: genericWebTargetMetadataBytes });
      const txHash = await writeImplicitSelfTags({
        contracts,
        publicClient,
        method: "applyTags",
        inputs: [input],
        account: accounts.User2.account,
      });
      const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
      const events = observedEvents(receipt);
      assert.equal(events.length, 1);

      const targetId = await contracts.ETSTarget.read.computeTargetId([input.targetURI]);
      assert.equal(events[0].args.targetId, targetId);
      assert.equal(events[0].args.tagger.toLowerCase(), accounts.User2.account.address.toLowerCase());
      assert.equal(events[0].args.channel.toLowerCase(), channel.toLowerCase());
      assert.equal(Number(events[0].args.attributionMode), 3); // IMPLICIT_SELF
      assert.equal(Number(events[0].args.targetDataVersion), 1);
      assert.equal(events[0].args.targetDataHash, hashTargetData(genericWebTargetMetadataBytes));
      assert.equal(events[0].args.targetData, genericWebTargetMetadataBytes);
    });

    it("emits nothing for a version-0 (empty) envelope", async () => {
      const txHash = await writeImplicitSelfTags({
        contracts,
        publicClient,
        method: "applyTags",
        inputs: [freshInput()],
        account: accounts.User2.account,
      });
      const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
      assert.equal(observedEvents(receipt).length, 0);
    });

    it("reproduces the pinned extended inputsHash end to end through the live channel", async () => {
      // The live ETSChannel recompute must accept exactly the payload whose
      // pinned spec-§4.1 hash the shared fixtures carry.
      const fixture = extendedInputsHashFixtures.find((entry) => entry.name === "metadata-v0-generic-web");
      assert.ok(fixture);
      const input = { ...fixture.payload.inputs[0], targetURI: freshInput().targetURI };
      // Hash parity with the pinned fixture for the exact fixture payload:
      assert.equal(hashExtendedTagExecutionPayload(fixture.payload), fixture.expected.inputsHash);

      const txHash = await writeImplicitSelfTags({
        contracts,
        publicClient,
        method: "applyTags",
        inputs: [input],
        account: accounts.User2.account,
      });
      const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
      const events = observedEvents(receipt);
      assert.equal(events.length, 1);
      assert.equal(events[0].args.targetDataHash, fixture.expected.targetDataHashes[0]);
    });

    it("emits one observation per input, including two inputs naming the same target in one transaction", async () => {
      const shared = freshInput();
      const inputA = { ...shared, targetDataVersion: 1, targetData: genericWebTargetMetadataBytes };
      const inputB = {
        ...shared,
        tagStrings: [`${shared.tagStrings[0]}B`],
        recordType: "source",
        targetDataVersion: 1,
        targetData: maxSizeTargetMetadataBytes,
      };
      const txHash = await writeImplicitSelfTags({
        contracts,
        publicClient,
        method: "applyTags",
        inputs: [inputA, inputB],
        account: accounts.User2.account,
      });
      const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
      const events = observedEvents(receipt);
      assert.equal(events.length, 2);
      const targetId = await contracts.ETSTarget.read.computeTargetId([shared.targetURI]);
      assert.ok(events.every((event) => event.args.targetId === targetId));
      assert.equal(events[0].args.targetDataHash, hashTargetData(genericWebTargetMetadataBytes));
      assert.equal(events[1].args.targetDataHash, hashTargetData(maxSizeTargetMetadataBytes));
    });

    it("keeps ids unchanged by metadata and keeps repeated observations distinct (spec §5.2)", async () => {
      const input = freshInput({ targetDataVersion: 1, targetData: genericWebTargetMetadataBytes });
      const firstTx = await writeImplicitSelfTags({
        contracts,
        publicClient,
        method: "applyTags",
        inputs: [input],
        account: accounts.User2.account,
      });
      const firstReceipt = await publicClient.waitForTransactionReceipt({ hash: firstTx });

      // Same record coordinates, different metadata bytes: ids must not move.
      const differentData = { ...input, targetDataVersion: 1, targetData: maxSizeTargetMetadataBytes };
      const secondTx = await writeImplicitSelfTags({
        contracts,
        publicClient,
        method: "applyTags",
        inputs: [differentData],
        account: accounts.User2.account,
        value: targetDataFee, // no new tags on append; the envelope still pays
      });
      const secondReceipt = await publicClient.waitForTransactionReceipt({ hash: secondTx });

      const targetId = await contracts.ETSTarget.read.computeTargetId([input.targetURI]);
      const recordId = await contracts.ETS.read.computeTaggingRecordIdFromCompositeKey([
        targetId,
        input.recordType,
        channel,
        accounts.User2.account.address,
      ]);
      assert.ok(await contracts.ETS.read.taggingRecordExists([recordId]));

      const firstEvents = observedEvents(firstReceipt);
      const secondEvents = observedEvents(secondReceipt);
      assert.equal(firstEvents.length, 1);
      assert.equal(secondEvents.length, 1);
      assert.equal(firstEvents[0].args.targetId, targetId);
      assert.equal(secondEvents[0].args.targetId, targetId);
      // Identity is positional: distinct transactions, distinct observations,
      // even for the same target; no overwrite and no dedup at the protocol.
      assert.notEqual(firstEvents[0].transactionHash, secondEvents[0].transactionHash);
    });

    it("emits uniformly for REPLACE and REMOVE carrying fresh target data (spec §8)", async () => {
      const input = freshInput();
      await publicClient.waitForTransactionReceipt({
        hash: await writeImplicitSelfTags({
          contracts,
          publicClient,
          method: "applyTags",
          inputs: [input],
          account: accounts.User2.account,
        }),
      });

      const replaceInput = { ...input, targetDataVersion: 1, targetData: genericWebTargetMetadataBytes };
      const replaceReceipt = await publicClient.waitForTransactionReceipt({
        hash: await writeImplicitSelfTags({
          contracts,
          publicClient,
          method: "replaceTags",
          inputs: [replaceInput],
          account: accounts.User2.account,
        }),
      });
      assert.equal(observedEvents(replaceReceipt).length, 1);

      const removeInput = { ...input, targetDataVersion: 1, targetData: maxSizeTargetMetadataBytes };
      const removeReceipt = await publicClient.waitForTransactionReceipt({
        hash: await writeImplicitSelfTags({
          contracts,
          publicClient,
          method: "removeTags",
          inputs: [removeInput],
          account: accounts.User2.account,
          value: targetDataFee, // removing is free; the envelope is not
        }),
      });
      const removeEvents = observedEvents(removeReceipt);
      assert.equal(removeEvents.length, 1);
      assert.equal(removeEvents[0].args.targetDataHash, hashTargetData(maxSizeTargetMetadataBytes));
    });

    it("carries the resolved SELF attribution mode on signed-request observations (spec §6)", async () => {
      const policy = await installSelfPolicy();
      const receipt = await submitSignedSelf(policy, [
        freshInput({ targetDataVersion: 1, targetData: genericWebTargetMetadataBytes }),
      ]);
      const events = observedEvents(receipt);
      assert.equal(events.length, 1);
      assert.equal(Number(events[0].args.attributionMode), 2); // SELF
      assert.equal(events[0].args.tagger.toLowerCase(), accounts.User2.account.address.toLowerCase());
    });

    it("carries channel-resolved modes passed by a direct channel into core (ASSERTED and DELEGATED)", async () => {
      // ETSChannel's resolution of these modes is covered by the authorized
      // path tests; here the registered mock channel supplies the resolved
      // mode and the observation must carry it verbatim.
      for (const [mode, expected] of [
        [0, 0],
        [1, 1],
      ] as const) {
        const input = freshInput({ targetDataVersion: 1, targetData: genericWebTargetMetadataBytes });
        const txHash = await coreAsChannel({
          contracts,
          functionName: "applyTagsWithRawInputAndMode",
          args: [input, accounts.User2.account.address, contracts.ChannelCaller.address, mode],
          account: accounts.User1.account,
          value: taggingFee + targetDataFee,
        });
        const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
        const events = observedEvents(receipt);
        assert.equal(events.length, 1);
        assert.equal(Number(events[0].args.attributionMode), expected);
        assert.equal(events[0].args.channel.toLowerCase(), contracts.ChannelCaller.address.toLowerCase());
      }
    });
  });

  describe("envelope validation and caps (spec §3.2, §9, §10)", () => {
    it("rejects the shared envelope-rejection fixtures on the channel quote path", async () => {
      for (const fixture of targetDataEnvelopeRejectionFixtures) {
        const payload = {
          inputs: [
            {
              ...freshInput(),
              targetDataVersion: fixture.targetDataVersion,
              targetData: fixture.targetData,
            },
          ],
        };
        const prepared = await prepareRequest({
          action: 0,
          attributionModeClaim: 3,
          tagger: accounts.User2.account.address,
          payload,
          policyRevision: await contracts.ChannelApiPolicyPlugin.read.policyRevision([channel]),
        });
        await expectCustomError(
          () => contracts.ETSChannel.read.quoteAuthorizedRequest([prepared.args, payload]),
          fixture.expectedError,
          combinedAbi,
        );
      }
    });

    it("rejects the shared envelope-rejection fixtures in ETS Core on the direct write path", async () => {
      for (const fixture of targetDataEnvelopeRejectionFixtures) {
        const input = {
          ...freshInput(),
          targetDataVersion: fixture.targetDataVersion,
          targetData: fixture.targetData,
        };
        await expectCustomError(
          () =>
            coreAsChannel({
              contracts,
              functionName: "applyTagsWithRawInput",
              args: [input, accounts.User2.account.address, contracts.ChannelCaller.address],
              account: accounts.User1.account,
              value: taggingFee,
            }),
          fixture.expectedError,
          combinedAbi,
        );
      }
    });

    it("rejects more than 10 inputs in one channel payload", async () => {
      const payload = { inputs: Array.from({ length: 11 }, () => freshInput()) };
      const prepared = await prepareRequest({
        action: 0,
        attributionModeClaim: 3,
        tagger: accounts.User2.account.address,
        payload,
        policyRevision: await contracts.ChannelApiPolicyPlugin.read.policyRevision([channel]),
      });
      await expectCustomError(
        () => contracts.ETSChannel.read.quoteAuthorizedRequest([prepared.args, payload]),
        "TooManyTaggingInputs",
        combinedAbi,
      );
    });

    it("rejects a channel payload whose summed target data exceeds 16,384 bytes", async () => {
      const payload = {
        inputs: Array.from({ length: 9 }, () =>
          freshInput({ targetDataVersion: 1, targetData: maxSizeTargetMetadataBytes }),
        ),
      };
      const prepared = await prepareRequest({
        action: 0,
        attributionModeClaim: 3,
        tagger: accounts.User2.account.address,
        payload,
        policyRevision: await contracts.ChannelApiPolicyPlugin.read.policyRevision([channel]),
      });
      await expectCustomError(
        () => contracts.ETSChannel.read.quoteAuthorizedRequest([prepared.args, payload]),
        "TargetDataBatchSizeExceeded",
        combinedAbi,
      );
    });

    it("enforces the 10-input cap across separate envelope executions in one transaction (spec §9 accumulator)", async () => {
      const calls = Array.from({ length: 11 }, () =>
        encodeFunctionData({
          abi: contracts.ETS.abi,
          functionName: "applyTagsWithRawInput",
          args: [freshInput(), accounts.User2.account.address, contracts.ChannelCaller.address],
        }),
      );
      const values = calls.map(() => taggingFee);
      await expectCustomError(
        () =>
          contracts.ChannelCaller.write.executeBatch([contracts.ETS.address, calls, values], {
            account: accounts.User1.account,
            value: taggingFee * 11n,
          }),
        "TooManyTaggingInputs",
        combinedAbi,
      );

      // Exactly 10 single-input executions in one transaction succeed, and the
      // accumulator resets for the next transaction.
      for (let round = 0; round < 2; round += 1) {
        const okCalls = Array.from({ length: 10 }, () =>
          encodeFunctionData({
            abi: contracts.ETS.abi,
            functionName: "applyTagsWithRawInput",
            args: [freshInput(), accounts.User2.account.address, contracts.ChannelCaller.address],
          }),
        );
        const okValues = okCalls.map(() => taggingFee);
        const txHash = await contracts.ChannelCaller.write.executeBatch([contracts.ETS.address, okCalls, okValues], {
          account: accounts.User1.account,
          value: taggingFee * 10n,
        });
        await publicClient.waitForTransactionReceipt({ hash: txHash });
      }
    });

    it("enforces the 16,384-byte cap across separate envelope executions in one transaction (spec §9 accumulator)", async () => {
      // 8 x 2,048 bytes fills the cap; the 9th execution crosses it.
      const calls = Array.from({ length: 9 }, () =>
        encodeFunctionData({
          abi: contracts.ETS.abi,
          functionName: "applyTagsWithRawInput",
          args: [
            freshInput({ targetDataVersion: 1, targetData: maxSizeTargetMetadataBytes }),
            accounts.User2.account.address,
            contracts.ChannelCaller.address,
          ],
        }),
      );
      const values = calls.map(() => taggingFee + targetDataFee);
      await expectCustomError(
        () =>
          contracts.ChannelCaller.write.executeBatch([contracts.ETS.address, calls, values], {
            account: accounts.User1.account,
            value: (taggingFee + targetDataFee) * 9n,
          }),
        "TargetDataBatchSizeExceeded",
        combinedAbi,
      );
    });

    it("counts precomputed-ID entry points as version-0 inputs against the 10-input cap (spec §3.3)", async () => {
      // Create a record through the mock channel, then append to it by id 11
      // times in one transaction: the 11th registered input must revert.
      const input = freshInput();
      await publicClient.waitForTransactionReceipt({
        hash: await coreAsChannel({
          contracts,
          functionName: "applyTagsWithRawInput",
          args: [input, accounts.User2.account.address, contracts.ChannelCaller.address],
          account: accounts.User1.account,
          value: taggingFee,
        }),
      });
      const targetId = await contracts.ETSTarget.read.computeTargetId([input.targetURI]);
      const recordId = await contracts.ETS.read.computeTaggingRecordIdFromCompositeKey([
        targetId,
        input.recordType,
        contracts.ChannelCaller.address,
        accounts.User2.account.address,
      ]);
      const tagId = await contracts.ETSToken.read.getTagIdByString([input.tagStrings[0]]);

      const calls = Array.from({ length: 11 }, () =>
        encodeFunctionData({
          abi: contracts.ETS.abi,
          functionName: "appendTags",
          args: [recordId, [tagId], accounts.User2.account.address],
        }),
      );
      const values = calls.map(() => 0n); // appending an existing tag charges nothing
      await expectCustomError(
        () =>
          contracts.ChannelCaller.write.executeBatch([contracts.ETS.address, calls, values], {
            account: accounts.User1.account,
          }),
        "TooManyTaggingInputs",
        combinedAbi,
      );
    });
  });

  describe("signature and hash binding (spec §4)", () => {
    it("invalidates the exact-request signature and quote when any target-data byte moves", async () => {
      const input = freshInput({ targetDataVersion: 1, targetData: genericWebTargetMetadataBytes });
      const payload = { inputs: [input] };
      const prepared = await prepareRequest({
        action: 0,
        attributionModeClaim: 3,
        tagger: accounts.User2.account.address,
        payload,
        policyRevision: await contracts.ChannelApiPolicyPlugin.read.policyRevision([channel]),
      });

      // Flip one byte of the envelope in the submitted payload.
      const tampered = {
        inputs: [
          {
            ...input,
            targetData: (genericWebTargetMetadataBytes.slice(0, -2) +
              (genericWebTargetMetadataBytes.endsWith("00") ? "01" : "00")) as `0x${string}`,
          },
        ],
      };
      assert.notEqual(hashExtendedTagExecutionPayload(tampered), prepared.typed.inputsHash);

      await expectCustomError(
        () => contracts.ETSChannel.read.quoteAuthorizedRequest([prepared.args, tampered]),
        "InputsHashMismatch",
        combinedAbi,
      );
      await expectCustomError(
        () =>
          contracts.ETSChannel.write.applyTags(
            [
              prepared.args,
              tampered,
              { requestSignature: "0x", delegation: emptyDelegation, delegationSignature: "0x" },
            ],
            { account: accounts.User2.account },
          ),
        "InputsHashMismatch",
        combinedAbi,
      );
    });
  });

  describe("write-path gating (spec §5.4)", () => {
    it("rejects bare CHANNEL_ADMIN_ROLE callers on every tagging entry point", async () => {
      const input = freshInput();
      const platform = accounts.ETSPlatform.account;
      const address = platform.address;

      await expectCustomError(
        () =>
          contracts.ETS.write.applyTagsWithRawInput([input, address, address], {
            account: platform,
            value: taggingFee,
          }),
        "CallerNotChannel",
        combinedAbi,
      );
      await expectCustomError(
        () =>
          contracts.ETS.write.applyTagsWithRawInputAndMode([input, address, address, 2], {
            account: platform,
            value: taggingFee,
          }),
        "CallerNotChannel",
        combinedAbi,
      );
      await expectCustomError(
        () => contracts.ETS.write.replaceTagsWithRawInput([input, address, address], { account: platform }),
        "CallerNotChannel",
        combinedAbi,
      );
      await expectCustomError(
        () => contracts.ETS.write.removeTagsWithRawInput([input, address, address], { account: platform }),
        "CallerNotChannel",
        combinedAbi,
      );
      await expectCustomError(
        () =>
          contracts.ETS.write.applyTagsWithCompositeKey([[1n], 1n, "bookmark", address, address], {
            account: platform,
          }),
        "CallerNotChannel",
        combinedAbi,
      );
      await expectCustomError(
        () => contracts.ETS.write.createTaggingRecord([[1n], 1n, "bookmark", address], { account: platform }),
        "CallerNotChannel",
        combinedAbi,
      );
      await expectCustomError(
        () => contracts.ETS.write.appendTags([1n, [1n], address], { account: platform }),
        "CallerNotChannel",
        combinedAbi,
      );
      await expectCustomError(
        () => contracts.ETS.write.replaceTags([1n, [1n], address], { account: platform }),
        "CallerNotChannel",
        combinedAbi,
      );
      await expectCustomError(
        () => contracts.ETS.write.removeTags([1n, [1n], address], { account: platform }),
        "CallerNotChannel",
        combinedAbi,
      );
    });

    it("rejects a registered but paused channel", async () => {
      await contracts.ChannelCaller.write.setPaused([true], { account: accounts.User1.account });
      try {
        await expectCustomError(
          () =>
            coreAsChannel({
              contracts,
              functionName: "applyTagsWithRawInput",
              args: [freshInput(), accounts.User2.account.address, contracts.ChannelCaller.address],
              account: accounts.User1.account,
              value: taggingFee,
            }),
          "CallerNotChannel",
          combinedAbi,
        );
      } finally {
        await contracts.ChannelCaller.write.setPaused([false], { account: accounts.User1.account });
      }
    });
  });

  describe("observation emitter restriction (spec §5.1)", () => {
    it("rejects every caller of observeTargetData except ETS Core", async () => {
      for (const account of [accounts.ETSPlatform.account, accounts.User1.account]) {
        await expectCustomError(
          () =>
            contracts.ETSTarget.write.observeTargetData(
              [1n, account.address, account.address, 2, 1, genericWebTargetMetadataBytes],
              { account },
            ),
          "CallerIsNotETSCore",
          combinedAbi,
        );
      }
    });
  });

  describe("contract-opaque bytes and failed transactions (spec §3.2, §5.3, §10)", () => {
    const xssShapedBytes = stringToHex(
      '{"description":"<img src=x onerror=alert(1)>","image":"javascript:alert(1)","title":"<script>alert(1)</script>"}',
    );

    /// Earlier SELF scenarios swap in a fresh policy plugin; the IMPLICIT_SELF
    /// helper reads its revision from the fixture's plugin, so re-wire it.
    async function restoreFixturePolicy() {
      await contracts.ETSChannel.write.setChannelApiPolicy([contracts.ChannelApiPolicyPlugin.address], {
        account: channelOwner,
      });
    }

    it("emits every bounded payload's exact bytes, whatever a consumer will classify it as", async () => {
      await restoreFixturePolicy();
      // Malformed, unknown-version, Unicode, duplicate-key, and XSS-shaped
      // bytes are all contract-valid: the contract never parses (spec §10).
      const payloads = [
        ...targetDataClassificationFixtures.map((fixture) => ({
          name: fixture.name,
          targetDataVersion: fixture.targetDataVersion,
          targetData: fixture.targetData,
        })),
        { name: "xss-shaped-strings", targetDataVersion: 1, targetData: xssShapedBytes },
      ];
      for (const payload of payloads) {
        const input = freshInput({ targetDataVersion: payload.targetDataVersion, targetData: payload.targetData });
        const receipt = await publicClient.waitForTransactionReceipt({
          hash: await writeImplicitSelfTags({
            contracts,
            publicClient,
            method: "applyTags",
            inputs: [input],
            account: accounts.User2.account,
          }),
        });
        const events = observedEvents(receipt);
        assert.equal(events.length, 1, payload.name);
        assert.equal(Number(events[0].args.targetDataVersion), payload.targetDataVersion, payload.name);
        assert.equal(events[0].args.targetData, payload.targetData, payload.name);
        assert.equal(events[0].args.targetDataHash, hashTargetData(payload.targetData), payload.name);
      }
    });

    it("rolls back an observation already emitted when a later input in the same transaction reverts", async () => {
      // ETSChannel quotes the whole payload before executing any input, so an
      // oversize input there reverts before input 0 runs. ETS Core's per-input
      // path validates per call, so two calls batched in one transaction by
      // the registered mock channel put the failure AFTER input 0 has emitted.
      // Each input adds one new tag and carries a v1 envelope.
      const perInputFee = taggingFee + targetDataFee;
      const applyCall = (input: ReturnType<typeof freshInput>) =>
        encodeFunctionData({
          abi: contracts.ETS.abi,
          functionName: "applyTagsWithRawInput",
          args: [input, accounts.User2.account.address, contracts.ChannelCaller.address],
        });

      // Control: the same two-call shape with two valid inputs emits twice,
      // proving input 0 emits before input 1 executes on this path.
      const controlReceipt = await publicClient.waitForTransactionReceipt({
        hash: await contracts.ChannelCaller.write.executeBatch(
          [
            contracts.ETS.address,
            [
              applyCall(freshInput({ targetDataVersion: 1, targetData: genericWebTargetMetadataBytes })),
              applyCall(freshInput({ targetDataVersion: 1, targetData: maxSizeTargetMetadataBytes })),
            ],
            [perInputFee, perInputFee],
          ],
          { account: accounts.User1.account, value: perInputFee * 2n },
        ),
      });
      assert.equal(observedEvents(controlReceipt).length, 2);

      // Failure: input 0 is valid and emits; input 1 is one byte over the
      // per-input cap and reverts in ETS Core (spec §10).
      const valid = freshInput({ targetDataVersion: 1, targetData: genericWebTargetMetadataBytes });
      const oversize = freshInput({
        targetDataVersion: 1,
        targetData: `${maxSizeTargetMetadataBytes}7b` as `0x${string}`,
      });
      const batchArgs = [
        contracts.ETS.address,
        [applyCall(valid), applyCall(oversize)],
        [perInputFee, perInputFee],
      ] as const;
      await expectCustomError(
        () =>
          contracts.ChannelCaller.simulate.executeBatch(batchArgs, {
            account: accounts.User1.account,
            value: perInputFee * 2n,
          }),
        "TargetDataSizeExceeded",
        combinedAbi,
      );

      // Mine the reverting transaction and inspect its receipt. With automine
      // on, the node rejects a reverting send instead of returning its hash, so
      // queue it with automine off (explicit gas skips estimation) and mine.
      await publicClient.request({ method: "evm_setAutomine", params: [false] } as any);
      let hash: `0x${string}`;
      try {
        hash = await accounts.User1.sendTransaction({
          account: accounts.User1.account,
          to: contracts.ChannelCaller.address,
          data: encodeFunctionData({ abi: contracts.ChannelCaller.abi, functionName: "executeBatch", args: batchArgs }),
          value: perInputFee * 2n,
          gas: 5_000_000n,
        });
        await publicClient.request({ method: "evm_mine", params: [] } as any);
      } finally {
        await publicClient.request({ method: "evm_setAutomine", params: [true] } as any);
      }
      const receipt = await publicClient.getTransactionReceipt({ hash });
      assert.equal(receipt.status, "reverted");
      assert.equal(receipt.logs.length, 0);

      const targetId = await contracts.ETSTarget.read.computeTargetId([valid.targetURI]);
      assert.equal(await contracts.ETSTarget.read.targetExistsById([targetId]), false);
      const recordId = await contracts.ETS.read.computeTaggingRecordIdFromCompositeKey([
        targetId,
        valid.recordType,
        contracts.ChannelCaller.address,
        accounts.User2.account.address,
      ]);
      assert.equal(await contracts.ETS.read.taggingRecordExists([recordId]), false);
    });
  });

  describe("onchain gas budget: 1/5/10-record SELF matrix (ADR-002 regression gate)", () => {
    const BUDGETS = {
      typicalPayloadBytes: 512,
      tenRecordTypicalGas: 7_000_000,
      largestLegalGas: 8_000_000,
      largestLegalCalldataBytes: 24 * 1024,
      // Emission/byte cost, measured with targetDataFee = 0 (ADR-002).
      incrementalGasPer2KiB: 75_000,
      // ets-yxy3: per-input cost of collecting targetDataFee, measured as the
      // fee-on minus fee-off gas of the same matrix cell (ADR-002).
      feeCollectionOverheadPerInput: 25_000,
    };

    const typicalMetadataBytes = (() => {
      const make = (pad: string) => ({
        title: "Typical observation",
        extensions: { "https://ets.xyz/fixtures/pad/v1": { pad } },
      });
      const empty = encodeTargetMetadataV0(make(""));
      return encodeTargetMetadataV0(
        make("a".repeat(BUDGETS.typicalPayloadBytes - targetDataByteLength(empty))),
      ) as `0x${string}`;
    })();

    type Envelope = readonly [number, `0x${string}`];
    const envelopes: Record<string, (i: number) => Envelope> = {
      empty: () => [0, "0x"],
      "typical-512B": () => [1, typicalMetadataBytes],
      "max-2048B": () => [1, maxSizeTargetMetadataBytes],
      // 8 x 2,048 bytes fills the 16,384-byte transaction cap exactly.
      "largest-legal-16384B": (i) => (i < 8 ? [1, maxSizeTargetMetadataBytes] : [0, "0x"]),
    };
    const matrix: Array<{ records: number; metadata: string }> = [
      { records: 1, metadata: "empty" },
      { records: 1, metadata: "typical-512B" },
      { records: 1, metadata: "max-2048B" },
      { records: 5, metadata: "empty" },
      { records: 5, metadata: "typical-512B" },
      { records: 5, metadata: "max-2048B" },
      { records: 10, metadata: "empty" },
      { records: 10, metadata: "typical-512B" },
      { records: 10, metadata: "largest-legal-16384B" },
    ];

    /**
     * Target/tag state the measured inputs land on:
     * - fresh: new Target, Tag, and Record per input (the ADR baseline shape);
     * - existing-target-tag: Target and Tag exist, a new Record is created;
     * - existing-record: Target, Tag, and Record exist; APPLY appends nothing
     *   new, so the transaction carries only the observation and bookkeeping.
     */
    type TargetState = "fresh" | "existing-target-tag" | "existing-record";
    type Row = {
      state: TargetState;
      records: number;
      metadata: string;
      targetDataBytes: number;
      calldataBytes: number;
      gasUsed: number;
    };

    async function measure(policy: any, state: TargetState): Promise<Row[]> {
      const rows: Row[] = [];
      for (const scenario of matrix) {
        const base = Array.from({ length: scenario.records }, () => freshInput());
        if (state !== "fresh") {
          await submitSignedSelf(policy, base);
        }
        const inputs = base.map((input, i) => {
          const [targetDataVersion, targetData] = envelopes[scenario.metadata](i);
          const recordType = state === "existing-target-tag" ? "source" : input.recordType;
          return { ...input, recordType, targetDataVersion, targetData };
        });
        const receipt = await submitSignedSelf(policy, inputs);
        assert.equal(receipt.status, "success");
        assert.equal(observedEvents(receipt).length, inputs.filter((input) => input.targetDataVersion !== 0).length);
        const tx = await publicClient.getTransaction({ hash: receipt.transactionHash });
        rows.push({
          state,
          records: scenario.records,
          metadata: scenario.metadata,
          targetDataBytes: inputs.reduce((sum, input) => sum + targetDataByteLength(input.targetData), 0),
          calldataBytes: (tx.input.length - 2) / 2,
          gasUsed: Number(receipt.gasUsed),
        });
      }
      return rows;
    }

    const states = ["fresh", "existing-target-tag", "existing-record"] as const;

    async function measureAll(policy: any, label: string): Promise<Row[]> {
      const rows: Row[] = [];
      for (const state of states) rows.push(...(await measure(policy, state)));
      console.log(`\n${label}`);
      console.log("| state | records | metadata | target-data bytes | calldata bytes | gas used | gas / record |");
      console.log("|---|---:|---|---:|---:|---:|---:|");
      for (const row of rows) {
        console.log(
          `| ${row.state} | ${row.records} | ${row.metadata} | ${row.targetDataBytes.toLocaleString("en-US")} | ${row.calldataBytes.toLocaleString("en-US")} | ${row.gasUsed.toLocaleString("en-US")} | ${Math.round(row.gasUsed / row.records).toLocaleString("en-US")} |`,
        );
      }
      return rows;
    }

    function finder(rows: Row[]) {
      return (state: TargetState, records: number, metadata: string) => {
        const row = rows.find((r) => r.state === state && r.records === records && r.metadata === metadata);
        assert.ok(row, `${state} ${records} ${metadata}`);
        return row;
      };
    }

    function assertAbsoluteBudgets(rows: Row[], label: string) {
      const find = finder(rows);
      for (const state of states) {
        assert.ok(
          find(state, 10, "typical-512B").gasUsed <= BUDGETS.tenRecordTypicalGas,
          `${label} ${state} 10 typical gas`,
        );
        const largest = find(state, 10, "largest-legal-16384B");
        assert.ok(largest.gasUsed <= BUDGETS.largestLegalGas, `${label} ${state} largest-legal gas`);
        assert.ok(
          largest.calldataBytes <= BUDGETS.largestLegalCalldataBytes,
          `${label} ${state} largest-legal calldata`,
        );
      }
    }

    async function setTargetDataFee(fee: bigint) {
      await contracts.ETS.write.setTargetDataFee([fee], { account: accounts.ETSPlatform.account });
    }

    it("measures fresh and existing target/tag states onchain and holds every ADR budget", async () => {
      assert.equal(targetDataByteLength(typicalMetadataBytes), BUDGETS.typicalPayloadBytes);
      assert.ok(targetDataFee > 0n, "fixture must deploy a non-zero targetDataFee");
      const policy = await installSelfPolicy();

      // Emission/byte cost: targetDataFee = 0, so a no-metadata input and a
      // metadata input run the same fee path and the delta is the bytes and
      // the TargetDataObserved log only.
      await setTargetDataFee(0n);
      let feeOff: Row[];
      try {
        feeOff = await measureAll(policy, "targetDataFee = 0");
      } finally {
        await setTargetDataFee(targetDataFee);
      }
      assertAbsoluteBudgets(feeOff, "fee off");
      const findOff = finder(feeOff);
      for (const state of states) {
        // Incremental cost of one 2 KiB observation against the otherwise
        // identical no-metadata fixture, per record, at every batch size.
        for (const records of [1, 5, 10]) {
          const metadata = records === 10 ? "largest-legal-16384B" : "max-2048B";
          const observations = records === 10 ? 8 : records;
          const delta =
            (findOff(state, records, metadata).gasUsed - findOff(state, records, "empty").gasUsed) / observations;
          console.log(`${state} ${records}-record incremental gas per 2 KiB observation: ${Math.round(delta)}`);
          assert.ok(delta <= BUDGETS.incrementalGasPer2KiB, `${state} ${records}-record incremental ${delta}`);
        }
      }

      // Fee collection (ets-yxy3): the same matrix with the deployed fee on.
      // Every fee-paying input now runs the full fee path, which a formerly
      // fee-free no-op APPEND (existing-record) did not run at all.
      const feeOn = await measureAll(policy, `targetDataFee = ${targetDataFee} wei`);
      assertAbsoluteBudgets(feeOn, "fee on");
      const findOn = finder(feeOn);
      for (const state of states) {
        for (const { records, metadata } of matrix) {
          if (metadata === "empty") continue; // no fee-paying input
          const feePaying = metadata === "largest-legal-16384B" ? 8 : records;
          const overhead =
            (findOn(state, records, metadata).gasUsed - findOff(state, records, metadata).gasUsed) / feePaying;
          console.log(
            `${state} ${records}-record ${metadata} fee-collection overhead per input: ${Math.round(overhead)}`,
          );
          assert.ok(
            overhead <= BUDGETS.feeCollectionOverheadPerInput,
            `${state} ${records}-record ${metadata} fee overhead ${overhead}`,
          );
        }
      }
    });
  });
});
