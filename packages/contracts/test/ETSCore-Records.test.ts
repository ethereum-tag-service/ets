import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { hashExtendedTagExecutionPayload } from "@ethereum-tag-service/channel-api-types";
import { decodeErrorResult, zeroAddress } from "viem";
import { loadETSCoreFixture } from "./fixtures/etsCoreFixture.js";
import { coreAsChannel, toExtendedPayload, writeImplicitSelfTags } from "./helpers/channelApi.js";
import { expectCustomError } from "./helpers/customErrors.js";

describe("ETS Core Records Management", async () => {
  const {
    accounts,
    contracts,
    publicClient,
    tagStrings,
    tagIds,
    testTarget,
    taggingFee: originalTaggingFee,
  } = await loadETSCoreFixture();
  const { tagstring1, tagstring2 } = tagStrings;
  const { etsTagId1, etsTagId2, etsTagId3, userTagId1 } = tagIds;
  const { targetURI, targetId } = testTarget;

  // Reset tagging fee to original value for this test suite
  await contracts.ETS.write.setTaggingFee([originalTaggingFee], { account: accounts.ETSPlatform.account });
  const taggingFee = originalTaggingFee;

  // Spec §5.4: ETS Core tagging entry points admit only registered, unpaused
  // channel CONTRACTS. Direct-core tests route through the registered
  // ChannelCallerMock, so the mock contract (msg.sender) is the channel
  // identity on every record created this way.
  const mockChannelAddress = contracts.ChannelCaller.address;

  // Spec §3.1 empty ("no observation") target-data envelope for rawInput structs.
  const emptyEnvelope = { targetDataVersion: 0, targetData: "0x" } as const;

  let _taggingRecordId: bigint;

  const emptyDelegation = {
    version: 0,
    tagger: zeroAddress,
    channel: zeroAddress,
    validUntil: 0n,
    epoch: 0n,
    chainId: 0n,
  } as const;

  const emptyAuth = {
    requestSignature: "0x",
    delegation: emptyDelegation,
    delegationSignature: "0x",
  } as const;

  let clientRequestCounter = 0n;

  function nextClientRequestId() {
    clientRequestCounter += 1n;
    return `0x${clientRequestCounter.toString(16).padStart(64, "0")}` as `0x${string}`;
  }

  function toPayload(inputs: any[]) {
    return toExtendedPayload(
      inputs.map(({ targetURI, tagStrings, recordType }) => ({ targetURI, tagStrings, recordType })),
    );
  }

  async function writeImplicitSelfApply(inputs: any[], account: typeof accounts.User1.account) {
    const payload = toPayload(inputs);
    const block = await publicClient.getBlock();
    const chainId = await publicClient.getChainId();
    const request = {
      requestVersion: 1,
      channel: contracts.ETSChannel.address,
      action: 0,
      attributionModeClaim: 3,
      tagger: account.address,
      inputsHash: hashExtendedTagExecutionPayload(payload),
      maxTotalFeeWei: 2n ** 128n,
      deadline: block.timestamp + 3600n,
      chainId: BigInt(chainId),
      clientRequestId: nextClientRequestId(),
      policyRevision: await contracts.ChannelApiPolicyPlugin.read.policyRevision([contracts.ETSChannel.address]),
    };
    const quote = await contracts.ETSChannel.read.quoteAuthorizedRequest([request, payload]);

    return contracts.ETSChannel.write.applyTags([request, payload, emptyAuth], {
      account,
      value: quote.totalFeeWei,
    });
  }

  describe("Creating new tagging records", async () => {
    it("should revert when non-channel calls applyTagsWithRawInput", async () => {
      const rawInput = {
        targetURI: "https://google.com",
        tagStrings: ["#love"],
        recordType: "bookmark",
        ...emptyEnvelope,
      };
      try {
        await contracts.ETS.write.applyTagsWithRawInput(
          [rawInput, accounts.User2.account.address, accounts.ETSPlatform.account.address],
          { account: accounts.User2.account },
        );
        assert.fail("Should have reverted");
      } catch (error: any) {
        assert.ok(error.message.includes("revert") || error.message.includes("CallerNotChannel"));
      }
    });

    it("should revert when caller is not an enabled Channel", async () => {
      try {
        await contracts.ETS.write.applyTagsWithCompositeKey(
          [[etsTagId1], targetId, "bookmark", accounts.User2.account.address, accounts.ETSPlatform.account.address],
          { account: accounts.User2.account },
        );
        assert.fail("Should have reverted");
      } catch (error: any) {
        assert.ok(error.message.includes("revert") || error.message.includes("CallerNotChannel"));
      }
    });

    it("should revert when platform calls core directly without a channel contract", async () => {
      // Spec §5.4 flip: a bare CHANNEL_ADMIN (the platform account) may no
      // longer call core tagging entry points directly.
      try {
        await contracts.ETS.write.applyTagsWithCompositeKey(
          [[etsTagId1], targetId, "bookmark", accounts.User2.account.address, accounts.ETSPlatform.account.address],
          {
            value: taggingFee,
            account: accounts.ETSPlatform.account,
          },
        );
        assert.fail("Should have reverted");
      } catch (error: any) {
        assert.ok(error.message.includes("revert") || error.message.includes("CallerNotChannel"));
      }
    });

    it("should revert when no tags are supplied", async () => {
      try {
        await coreAsChannel({
          contracts,
          functionName: "applyTagsWithCompositeKey",
          args: [[], targetId, "bookmark", accounts.User2.account.address, mockChannelAddress],
          account: accounts.ETSPlatform.account,
        });
        assert.fail("Should have reverted");
      } catch (error: any) {
        assert.ok(error.message.includes("revert") || error.message.includes("NoTagsSupplied"));
      }
    });

    it("should revert when record type is too long", async () => {
      try {
        await coreAsChannel({
          contracts,
          functionName: "applyTagsWithCompositeKey",
          args: [
            [etsTagId1],
            targetId,
            "reallyReallyreallyReallyreallyReallyreallyReallyreallyReallyreallyReallyLongRecordType",
            accounts.User2.account.address,
            mockChannelAddress,
          ],
          account: accounts.ETSPlatform.account,
          value: taggingFee,
        });
        assert.fail("Should have reverted");
      } catch (error: any) {
        assert.ok(error.message.includes("revert") || error.message.includes("RecordTypeTooLong"));
      }
    });

    it("should revert when insufficient tagging fee is supplied", async () => {
      try {
        await coreAsChannel({
          contracts,
          functionName: "applyTagsWithCompositeKey",
          args: [[etsTagId1, userTagId1], targetId, "bookmark", accounts.User2.account.address, mockChannelAddress],
          account: accounts.ETSPlatform.account,
          value: taggingFee, // Need 2x fee for 2 tags
        });
        assert.fail("Should have reverted");
      } catch (error: any) {
        assert.ok(error.message.includes("revert") || error.message.includes("WrongFeeSupplied"));
      }
    });

    it("should emit TaggingRecordCreated when new Tagging Record is created", async () => {
      const tags = [etsTagId1];
      // TODO: Event testing needs to be implemented with viem
      await coreAsChannel({
        contracts,
        functionName: "applyTagsWithCompositeKey",
        args: [tags, targetId, "bookmark", accounts.User2.account.address, mockChannelAddress],
        account: accounts.ETSPlatform.account,
        value: taggingFee,
      });
      // await expect(tx).to.emit(contracts.ETS, "TaggingRecordCreated");
    });

    it("should not require value sent when tagging fee set to zero", async () => {
      await contracts.ETS.write.setTaggingFee([0n], { account: accounts.ETSPlatform.account });
      const tags = [etsTagId1];
      // TODO: Event testing needs to be implemented with viem
      await coreAsChannel({
        contracts,
        functionName: "applyTagsWithCompositeKey",
        args: [tags, targetId, "bookmark-zero-fee", accounts.User2.account.address, mockChannelAddress],
        account: accounts.ETSPlatform.account,
      });
      // await expect(tx).to.emit(contracts.ETS, "TaggingRecordCreated");
    });

    it("should have the correct number of tags", async () => {
      // Create completely new tags to avoid conflicts
      await contracts.ETSChannel.write.getOrCreateTagIds([["#MultiTag1", "#MultiTag2", "#MultiTag3"]], {
        account: accounts.User4.account,
      });

      const multiTag1 = await contracts.ETSToken.read.getTagIdByString(["#MultiTag1"]);
      const multiTag2 = await contracts.ETSToken.read.getTagIdByString(["#MultiTag2"]);
      const multiTag3 = await contracts.ETSToken.read.getTagIdByString(["#MultiTag3"]);

      const tags = [multiTag1, multiTag2, multiTag3];

      // First compute the expected fee to ensure we're sending the right amount
      const [expectedFee, tagCount] = await contracts.ETS.read.computeTaggingFeeFromCompositeKey([
        tags,
        targetId,
        "bookmark-multi-tag",
        mockChannelAddress,
        accounts.User2.account.address,
        0, // APPLY action
      ]);

      console.log(`Expected fee: ${expectedFee}, Tag count: ${tagCount}, Sending: ${taggingFee * BigInt(3)}`);

      await coreAsChannel({
        contracts,
        functionName: "applyTagsWithCompositeKey",
        args: [tags, targetId, "bookmark-multi-tag", accounts.User2.account.address, mockChannelAddress],
        account: accounts.ETSPlatform.account,
        value: expectedFee, // Use computed fee instead of hardcoded
      });

      // First verify the record was created by computing its ID
      const recordId = await contracts.ETS.read.computeTaggingRecordIdFromCompositeKey([
        targetId,
        "bookmark-multi-tag",
        mockChannelAddress,
        accounts.User2.account.address,
      ]);

      // Try to get the record by ID first
      const taggingRecordById = await contracts.ETS.read.getTaggingRecordFromId([recordId]);

      if (!taggingRecordById) {
        assert.fail(`Failed to retrieve multi-tag tagging record by ID. Record ID: ${recordId}`);
      }

      // viem returns struct as array tuple: [tagIds, targetId, recordType, channel, tagger]
      const [tagIdsById, _targetIdById, _recordTypeById, _channelById, _taggerById] = taggingRecordById;

      if (!tagIdsById || !Array.isArray(tagIdsById)) {
        assert.fail(`Retrieved record but tagIds is not valid array: ${tagIdsById}`);
      }

      // Also try composite key method
      const taggingRecord = await contracts.ETS.read.getTaggingRecordFromCompositeKey([
        targetId,
        "bookmark-multi-tag",
        mockChannelAddress,
        accounts.User2.account.address,
      ]);

      if (!taggingRecord) {
        assert.fail("Failed to retrieve multi-tag tagging record by composite key");
      }

      // Extract from composite key result
      const [tagIds, , , ,] = taggingRecord;

      if (!tagIds || !Array.isArray(tagIds)) {
        assert.fail(`Composite key record tagIds is not valid array: ${tagIds}`);
      }

      assert.equal(tagIds.length, 3);
      assert.equal(tagIdsById.length, 3);
    });
  });

  describe("Appending tags to existing tagging record", async () => {
    // Set up existing record for append tests
    const appendTags = [etsTagId1];
    await coreAsChannel({
      contracts,
      functionName: "applyTagsWithCompositeKey",
      args: [appendTags, targetId, "bookmark-append", accounts.User2.account.address, mockChannelAddress],
      account: accounts.ETSPlatform.account,
      value: taggingFee,
    });

    const appendTaggingRecordId = await contracts.ETS.read.computeTaggingRecordIdFromCompositeKey([
      targetId,
      "bookmark-append",
      mockChannelAddress,
      accounts.User2.account.address,
    ]);

    describe("using tagging record raw input", async () => {
      it("should revert when insufficient tagging fee is supplied", async () => {
        const rawInput = {
          targetURI: targetURI,
          tagStrings: ["#newTag1", "#newTag2", "#newTag3"], // Use completely new tags
          recordType: "bookmark-append",
          ...emptyEnvelope,
        };
        try {
          await coreAsChannel({
            contracts,
            functionName: "applyTagsWithRawInput",
            args: [rawInput, accounts.User2.account.address, mockChannelAddress],
            account: accounts.ETSPlatform.account,
            value: taggingFee, // Insufficient fee - should be 3x for 3 new tags
          });
          assert.fail("Should have reverted");
        } catch (error: any) {
          assert.ok(error.message.includes("revert") || error.message.includes("WrongFeeSupplied"));
        }
      });

      it("should emit TaggingRecordUpdated", async () => {
        // Append to the existing "bookmark-append" record that was created in the setup
        const rawInput = {
          targetURI: targetURI, // Use the same targetURI as the existing record
          tagStrings: ["#newAppendTag1", "#newAppendTag2"], // Two completely new tags to append
          recordType: "bookmark-append", // Use the same record type as the existing record
          ...emptyEnvelope,
        };

        // First compute the expected fee for appending to existing record
        const [expectedFee, _tagCount] = await contracts.ETS.read.computeTaggingFeeFromRawInput([
          rawInput,
          mockChannelAddress,
          accounts.User2.account.address,
          0, // APPLY action
        ]);

        // TODO: Event testing needs to be implemented with viem
        await coreAsChannel({
          contracts,
          functionName: "applyTagsWithRawInput",
          args: [rawInput, accounts.User2.account.address, mockChannelAddress],
          account: accounts.ETSPlatform.account,
          value: expectedFee, // Use computed fee
        });
        // await expect(tx).to.emit(contracts.ETS, "TaggingRecordUpdated").withArgs(appendTaggingRecordId, 0);
      });

      it("should increase the tag count when new tag is supplied", async () => {
        let taggingRecord = await contracts.ETS.read.getTaggingRecordFromId([appendTaggingRecordId]);
        if (!taggingRecord) {
          assert.fail("Failed to retrieve tagging record");
        }

        // viem returns struct as array tuple: [tagIds, targetId, recordType, channel, tagger]
        const [tagIds] = taggingRecord;
        if (!tagIds || !Array.isArray(tagIds)) {
          assert.fail("Failed to retrieve tagIds from tagging record");
        }
        const initialCount = tagIds.length;

        const rawInput = {
          targetURI: targetURI,
          tagStrings: ["#append1", "#append2"], // Only add new tags, avoid duplicates
          recordType: "bookmark-append",
          ...emptyEnvelope,
        };

        // Compute the expected fee
        const [expectedFee, _tagCount] = await contracts.ETS.read.computeTaggingFeeFromRawInput([
          rawInput,
          mockChannelAddress,
          accounts.User2.account.address,
          0, // APPLY action
        ]);

        await coreAsChannel({
          contracts,
          functionName: "applyTagsWithRawInput",
          args: [rawInput, accounts.User2.account.address, mockChannelAddress],
          account: accounts.ETSPlatform.account,
          value: expectedFee, // Use computed fee
        });

        taggingRecord = await contracts.ETS.read.getTaggingRecordFromId([appendTaggingRecordId]);
        if (!taggingRecord) {
          assert.fail("Failed to retrieve updated tagging record");
        }

        const [updatedCoinAddresses] = taggingRecord;
        if (!updatedCoinAddresses || !Array.isArray(updatedCoinAddresses)) {
          assert.fail("Failed to retrieve updated tagIds from tagging record");
        }
        assert.equal(updatedCoinAddresses.length, initialCount + 2);
      });
    });

    describe("using taggingRecord composite key", async () => {
      it("should revert when insufficient tagging fee is supplied", async () => {
        // Create new unique tags for this test
        await contracts.ETSChannel.write.getOrCreateTagIds([["#uniqueTag1", "#uniqueTag2"]], {
          account: accounts.User4.account,
        });
        const uniqueTag1 = await contracts.ETSToken.read.getTagIdByString(["#uniqueTag1"]);
        const uniqueTag2 = await contracts.ETSToken.read.getTagIdByString(["#uniqueTag2"]);

        const tags = [uniqueTag1, uniqueTag2];
        try {
          await coreAsChannel({
            contracts,
            functionName: "applyTagsWithCompositeKey",
            args: [tags, targetId, "bookmark-append", accounts.User2.account.address, mockChannelAddress],
            account: accounts.ETSPlatform.account,
            value: taggingFee, // Insufficient fee - should be 2x for 2 new tags
          });
          assert.fail("Should have reverted");
        } catch (error: any) {
          assert.ok(error.message.includes("revert") || error.message.includes("WrongFeeSupplied"));
        }
      });

      it("should emit TaggingRecordUpdated", async () => {
        // Create new unique tags for this test
        await contracts.ETSChannel.write.getOrCreateTagIds([["#compKeyTag1", "#compKeyTag2"]], {
          account: accounts.User4.account,
        });
        const compKeyTag1 = await contracts.ETSToken.read.getTagIdByString(["#compKeyTag1"]);
        const compKeyTag2 = await contracts.ETSToken.read.getTagIdByString(["#compKeyTag2"]);

        // Compute the expected fee for appending these tags to existing record
        const [expectedFee, _tagCount] = await contracts.ETS.read.computeTaggingFeeFromCompositeKey([
          [compKeyTag1, compKeyTag2],
          targetId,
          "bookmark-append",
          mockChannelAddress,
          accounts.User2.account.address,
          0, // APPLY action
        ]);

        // TODO: Event testing needs to be implemented with viem
        await coreAsChannel({
          contracts,
          functionName: "applyTagsWithCompositeKey",
          args: [
            [compKeyTag1, compKeyTag2],
            targetId,
            "bookmark-append",
            accounts.User2.account.address,
            mockChannelAddress,
          ],
          account: accounts.ETSPlatform.account,
          value: expectedFee, // Use computed fee
        });
        // await expect(tx).to.emit(contracts.ETS, "TaggingRecordUpdated");
      });
    });

    describe("using taggingRecordId", async () => {
      it("should revert when insufficient tagging fee is supplied", async () => {
        // Create completely new tags to avoid fee conflicts
        await contracts.ETSChannel.write.getOrCreateTagIds([["#appendTag1", "#appendTag2", "#appendTag3"]], {
          account: accounts.User4.account,
        });
        const appendTag1 = await contracts.ETSToken.read.getTagIdByString(["#appendTag1"]);
        const appendTag2 = await contracts.ETSToken.read.getTagIdByString(["#appendTag2"]);
        const appendTag3 = await contracts.ETSToken.read.getTagIdByString(["#appendTag3"]);

        const tagsToAppend = [appendTag1, appendTag2, appendTag3];
        try {
          await coreAsChannel({
            contracts,
            functionName: "appendTags",
            args: [appendTaggingRecordId, tagsToAppend, accounts.User2.account.address],
            account: accounts.ETSPlatform.account,
            value: taggingFee, // Insufficient fee - should be 3x for 3 new tags
          });
          assert.fail("Should have reverted");
        } catch (error: any) {
          assert.ok(error.message.includes("revert") || error.message.includes("WrongFeeSupplied"));
        }
      });

      it("can be done with taggingRecordId", async () => {
        let taggingRecord = await contracts.ETS.read.getTaggingRecordFromId([appendTaggingRecordId]);
        if (!taggingRecord) {
          assert.fail("Failed to retrieve tagging record");
        }

        // viem returns struct as array tuple: [tagIds, targetId, recordType, channel, tagger]
        const [tagIds] = taggingRecord;
        if (!tagIds || !Array.isArray(tagIds)) {
          assert.fail("Failed to retrieve tagIds from tagging record");
        }
        const initialCount = tagIds.length;

        // Create completely new tags to avoid fee conflicts
        await contracts.ETSChannel.write.getOrCreateTagIds([["#recordIdTag1", "#recordIdTag2"]], {
          account: accounts.User4.account,
        });
        const recordIdTag1 = await contracts.ETSToken.read.getTagIdByString(["#recordIdTag1"]);
        const recordIdTag2 = await contracts.ETSToken.read.getTagIdByString(["#recordIdTag2"]);

        const tagsToAppend = [recordIdTag1, recordIdTag2];

        // Compute the expected fee for appending these specific tags to the existing record
        const [expectedFee] = await contracts.ETS.read.computeTaggingFee([
          appendTaggingRecordId,
          tagsToAppend,
          0, // APPLY action
        ]);

        // TODO: Event testing needs to be implemented with viem
        await coreAsChannel({
          contracts,
          functionName: "appendTags",
          args: [appendTaggingRecordId, tagsToAppend, accounts.User2.account.address],
          account: accounts.ETSPlatform.account,
          value: expectedFee, // Use computed fee
        });

        taggingRecord = await contracts.ETS.read.getTaggingRecordFromId([appendTaggingRecordId]);
        if (!taggingRecord) {
          assert.fail("Failed to retrieve updated tagging record");
        }

        const [updatedCoinAddresses] = taggingRecord;
        if (!updatedCoinAddresses || !Array.isArray(updatedCoinAddresses)) {
          assert.fail("Failed to retrieve updated tagIds from tagging record");
        }
        assert.equal(updatedCoinAddresses.length, initialCount + 2); // 2 new tags added
      });

      it("must be performed by the original tagger", async () => {
        // Create new tags to avoid fee conflicts
        await contracts.ETSChannel.write.getOrCreateTagIds([["#authTag1", "#authTag2"]], {
          account: accounts.User4.account,
        });
        const authTag1 = await contracts.ETSToken.read.getTagIdByString(["#authTag1"]);
        const authTag2 = await contracts.ETSToken.read.getTagIdByString(["#authTag2"]);

        const tagsToAppend = [authTag1, authTag2];
        try {
          await coreAsChannel({
            contracts,
            functionName: "appendTags",
            args: [
              appendTaggingRecordId,
              tagsToAppend,
              accounts.User3.account.address, // different tagger
            ],
            account: accounts.ETSPlatform.account,
            value: taggingFee * 2n,
          });
          assert.fail("Should have reverted");
        } catch (error: any) {
          assert.ok(error.message.includes("revert") || error.message.includes("NotAuthorized"));
        }
      });
    });
  });

  describe("Removing tags", async () => {
    // Set up record with multiple tags for removal tests
    const removeTags = [etsTagId1, etsTagId2, etsTagId3, userTagId1];
    await coreAsChannel({
      contracts,
      functionName: "applyTagsWithCompositeKey",
      args: [removeTags, targetId, "bookmark-remove", accounts.User2.account.address, mockChannelAddress],
      account: accounts.ETSPlatform.account,
      value: taggingFee * BigInt(4),
    });

    const removeTaggingRecordId = await contracts.ETS.read.computeTaggingRecordIdFromCompositeKey([
      targetId,
      "bookmark-remove",
      mockChannelAddress,
      accounts.User2.account.address,
    ]);

    describe("using taggingRecord raw input", async () => {
      it("should revert if tagging record not found", async () => {
        const rawInput = {
          targetURI: targetURI,
          tagStrings: ["#love", "#beatles", "#water"],
          recordType: "discovery", // Non-existent record type
          ...emptyEnvelope,
        };
        try {
          await coreAsChannel({
            contracts,
            functionName: "removeTagsWithRawInput",
            args: [rawInput, accounts.User2.account.address, mockChannelAddress],
            account: accounts.ETSPlatform.account,
          });
          assert.fail("Should have reverted");
        } catch (error: any) {
          assert.ok(error.message.includes("revert") || error.message.includes("NotAuthorized"));
        }
      });

      it("should revert if no tags supplied", async () => {
        const rawInput = {
          targetURI: targetURI,
          tagStrings: [],
          recordType: "bookmark-remove",
          ...emptyEnvelope,
        };
        try {
          await coreAsChannel({
            contracts,
            functionName: "removeTagsWithRawInput",
            args: [rawInput, accounts.User2.account.address, mockChannelAddress],
            account: accounts.ETSPlatform.account,
          });
          assert.fail("Should have reverted");
        } catch (error: any) {
          assert.ok(error.message.includes("revert") || error.message.includes("NoTagsSupplied"));
        }
      });

      it("should decrease tag count when tags are removed", async () => {
        let taggingRecord = await contracts.ETS.read.getTaggingRecordFromId([removeTaggingRecordId]);
        if (!taggingRecord) {
          assert.fail("Failed to retrieve tagging record");
        }

        // viem returns struct as array tuple: [tagIds, targetId, recordType, channel, tagger]
        const [tagIds] = taggingRecord;
        if (!tagIds || !Array.isArray(tagIds)) {
          assert.fail("Failed to retrieve tagIds from tagging record");
        }
        const initialCount = tagIds.length;

        const rawInput = {
          targetURI: targetURI,
          tagStrings: [tagstring1, tagstring2],
          recordType: "bookmark-remove",
          ...emptyEnvelope,
        };
        // TODO: Event testing needs to be implemented with viem
        await coreAsChannel({
          contracts,
          functionName: "removeTagsWithRawInput",
          args: [rawInput, accounts.User2.account.address, mockChannelAddress],
          account: accounts.ETSPlatform.account,
        });

        taggingRecord = await contracts.ETS.read.getTaggingRecordFromId([removeTaggingRecordId]);
        if (!taggingRecord) {
          assert.fail("Failed to retrieve updated tagging record");
        }

        const [updatedCoinAddresses] = taggingRecord;
        if (!updatedCoinAddresses || !Array.isArray(updatedCoinAddresses)) {
          assert.fail("Failed to retrieve updated tagIds from tagging record");
        }
        assert.equal(updatedCoinAddresses.length, initialCount - 2);
      });
    });

    describe("using taggingRecord composite key", async () => {
      it("should revert if no tags supplied", async () => {
        try {
          await coreAsChannel({
            contracts,
            functionName: "removeTagsWithCompositeKey",
            args: [[], targetId, "bookmark-remove", accounts.User2.account.address, mockChannelAddress],
            account: accounts.ETSPlatform.account,
          });
          assert.fail("Should have reverted");
        } catch (error: any) {
          assert.ok(error.message.includes("revert") || error.message.includes("NoTagsSupplied"));
        }
      });

      it("should decrease tag count when tags are removed", async () => {
        let taggingRecord = await contracts.ETS.read.getTaggingRecordFromId([removeTaggingRecordId]);
        if (!taggingRecord) {
          assert.fail("Failed to retrieve tagging record");
        }

        // viem returns struct as array tuple: [tagIds, targetId, recordType, channel, tagger]
        const [tagIds] = taggingRecord;
        if (!tagIds || !Array.isArray(tagIds)) {
          assert.fail("Failed to retrieve tagIds from tagging record");
        }
        const initialCount = tagIds.length;

        const removeTags = [etsTagId3, userTagId1]; // etsTagId3 and userTagId1 should still be in record after previous test
        // TODO: Event testing needs to be implemented with viem
        await coreAsChannel({
          contracts,
          functionName: "removeTagsWithCompositeKey",
          args: [removeTags, targetId, "bookmark-remove", accounts.User2.account.address, mockChannelAddress],
          account: accounts.ETSPlatform.account,
        });

        taggingRecord = await contracts.ETS.read.getTaggingRecordFromId([removeTaggingRecordId]);
        if (!taggingRecord) {
          assert.fail("Failed to retrieve updated tagging record");
        }

        const [updatedCoinAddresses] = taggingRecord;
        if (!updatedCoinAddresses || !Array.isArray(updatedCoinAddresses)) {
          assert.fail("Failed to retrieve updated tagIds from tagging record");
        }
        assert.equal(updatedCoinAddresses.length, initialCount - 2);
      });
    });

    describe("using taggingRecordId", async () => {
      it("can be done with taggingRecordId", async () => {
        // Create a fresh record with unique record type for this test
        const freshRecordTags = [etsTagId1]; // Use just one tag to keep it simple

        // Compute the expected fee for this specific record
        const [freshRecordFee] = await contracts.ETS.read.computeTaggingFeeFromCompositeKey([
          freshRecordTags, // tagIds first
          targetId,
          "bookmark-remove-fresh",
          mockChannelAddress, // channel
          accounts.User2.account.address, // tagger
          0, // APPLY action
        ]);

        await coreAsChannel({
          contracts,
          functionName: "applyTagsWithCompositeKey",
          args: [
            freshRecordTags,
            targetId,
            "bookmark-remove-fresh",
            accounts.User2.account.address,
            mockChannelAddress,
          ],
          account: accounts.ETSPlatform.account,
          value: freshRecordFee,
        });

        const freshRecordId = await contracts.ETS.read.computeTaggingRecordIdFromCompositeKey([
          targetId,
          "bookmark-remove-fresh",
          mockChannelAddress,
          accounts.User2.account.address,
        ]);

        let taggingRecord = await contracts.ETS.read.getTaggingRecordFromId([freshRecordId]);
        if (!taggingRecord) {
          assert.fail("Failed to retrieve fresh tagging record");
        }

        // viem returns struct as array tuple: [tagIds, targetId, recordType, channel, tagger]
        const [tagIds] = taggingRecord;
        if (!tagIds || !Array.isArray(tagIds)) {
          assert.fail("Failed to retrieve tagIds from tagging record");
        }
        const initialCount = tagIds.length;

        // TODO: Event testing needs to be implemented with viem
        await coreAsChannel({
          contracts,
          functionName: "removeTags",
          args: [
            freshRecordId,
            [etsTagId1], // Remove etsTagId1 which should be there
            accounts.User2.account.address,
          ],
          account: accounts.ETSPlatform.account,
        });

        taggingRecord = await contracts.ETS.read.getTaggingRecordFromId([freshRecordId]);
        if (!taggingRecord) {
          assert.fail("Failed to retrieve updated tagging record");
        }

        const [updatedCoinAddresses] = taggingRecord;
        if (!updatedCoinAddresses || !Array.isArray(updatedCoinAddresses)) {
          assert.fail("Failed to retrieve updated tagIds from tagging record");
        }
        assert.equal(updatedCoinAddresses.length, initialCount - 1);
      });

      it("must be performed by original tagger", async () => {
        try {
          await coreAsChannel({
            contracts,
            functionName: "removeTags",
            args: [
              removeTaggingRecordId,
              [etsTagId1], // Try to remove a tag that exists
              accounts.User3.account.address, // Different tagger
            ],
            account: accounts.ETSPlatform.account,
          });
          assert.fail("Should have reverted");
        } catch (error: any) {
          assert.ok(error.message.includes("revert") || error.message.includes("NotAuthorized"));
        }
      });
    });
  });

  describe("Replacing (overwrite) tags", async () => {
    // Set up record for replace tests
    const replaceTags = [etsTagId1];
    await coreAsChannel({
      contracts,
      functionName: "applyTagsWithCompositeKey",
      args: [replaceTags, targetId, "bookmark-replace", accounts.User2.account.address, mockChannelAddress],
      account: accounts.ETSPlatform.account,
      value: taggingFee,
    });

    const replaceTaggingRecordId = await contracts.ETS.read.computeTaggingRecordIdFromCompositeKey([
      targetId,
      "bookmark-replace",
      mockChannelAddress,
      accounts.User2.account.address,
    ]);

    describe("using taggingRecord raw input", async () => {
      it("should revert when insufficient tagging fee is supplied", async () => {
        const replacementRawInput = {
          targetURI: targetURI,
          tagStrings: ["#ReplaceTag1", "#ReplaceTag2", "#ReplaceTag3"], // Use new unique tags
          recordType: "bookmark-replace",
          ...emptyEnvelope,
        };
        try {
          await coreAsChannel({
            contracts,
            functionName: "replaceTagsWithRawInput",
            args: [replacementRawInput, accounts.User2.account.address, mockChannelAddress],
            account: accounts.ETSPlatform.account,
            value: taggingFee, // Insufficient fee - should be 3x for 3 new tags
          });
          assert.fail("Should have reverted");
        } catch (error: any) {
          assert.ok(error.message.includes("revert") || error.message.includes("WrongFeeSupplied"));
        }
      });

      it("should replace rather than append", async () => {
        let taggingRecord = await contracts.ETS.read.getTaggingRecordFromId([replaceTaggingRecordId]);
        if (!taggingRecord) {
          assert.fail("Failed to retrieve tagging record");
        }

        // viem returns struct as array tuple: [tagIds, targetId, recordType, channel, tagger]
        const [tagIds] = taggingRecord;
        if (!tagIds || !Array.isArray(tagIds)) {
          assert.fail("Failed to retrieve tagIds from tagging record");
        }
        assert.equal(tagIds.length, 1);

        const replacementRawInput = {
          targetURI: targetURI,
          tagStrings: ["#Bears", "#Beatles", "#Water"], // Replacing 1 tag with 3 new ones.
          recordType: "bookmark-replace",
          ...emptyEnvelope,
        };
        // Compute the expected fee for replacing with these new tags
        const [expectedFee] = await contracts.ETS.read.computeTaggingFeeFromRawInput([
          replacementRawInput,
          mockChannelAddress,
          accounts.User2.account.address,
          1, // REPLACE action
        ]);

        // TODO: Event testing needs to be implemented with viem
        await coreAsChannel({
          contracts,
          functionName: "replaceTagsWithRawInput",
          args: [replacementRawInput, accounts.User2.account.address, mockChannelAddress],
          account: accounts.ETSPlatform.account,
          value: expectedFee, // Use computed fee
        });

        taggingRecord = await contracts.ETS.read.getTaggingRecordFromId([replaceTaggingRecordId]);
        if (!taggingRecord) {
          assert.fail("Failed to retrieve updated tagging record");
        }

        const [updatedCoinAddresses] = taggingRecord;
        if (!updatedCoinAddresses || !Array.isArray(updatedCoinAddresses)) {
          assert.fail("Failed to retrieve updated tagIds from tagging record");
        }
        assert.equal(updatedCoinAddresses.length, 3);
      });
    });

    describe("using taggingRecord composite key", async () => {
      it("should replace rather than append", async () => {
        let taggingRecord = await contracts.ETS.read.getTaggingRecordFromId([replaceTaggingRecordId]);
        if (!taggingRecord) {
          assert.fail("Failed to retrieve tagging record");
        }

        // viem returns struct as array tuple: [tagIds, targetId, recordType, channel, tagger]
        const [tagIds] = taggingRecord;
        if (!tagIds || !Array.isArray(tagIds)) {
          assert.fail("Failed to retrieve tagIds from tagging record");
        }
        const _initialCount = tagIds.length;

        const newTags = [etsTagId2, etsTagId3, userTagId1]; // Replacing with 3 new ones.
        // Compute the expected fee for replacing with these new tags
        const [expectedFee] = await contracts.ETS.read.computeTaggingFeeFromCompositeKey([
          newTags,
          targetId,
          "bookmark-replace",
          mockChannelAddress,
          accounts.User2.account.address,
          1, // REPLACE action
        ]);

        // TODO: Event testing needs to be implemented with viem
        await coreAsChannel({
          contracts,
          functionName: "replaceTagsWithCompositeKey",
          args: [newTags, targetId, "bookmark-replace", accounts.User2.account.address, mockChannelAddress],
          account: accounts.ETSPlatform.account,
          value: expectedFee, // Use computed fee
        });

        taggingRecord = await contracts.ETS.read.getTaggingRecordFromId([replaceTaggingRecordId]);
        if (!taggingRecord) {
          assert.fail("Failed to retrieve updated tagging record");
        }

        const [updatedCoinAddresses] = taggingRecord;
        if (!updatedCoinAddresses || !Array.isArray(updatedCoinAddresses)) {
          assert.fail("Failed to retrieve updated tagIds from tagging record");
        }
        assert.equal(updatedCoinAddresses.length, 3);
      });
    });

    describe("using taggingRecordId", async () => {
      it("should emit TaggingRecordUpdated", async () => {
        let taggingRecord = await contracts.ETS.read.getTaggingRecordFromId([replaceTaggingRecordId]);
        if (!taggingRecord) {
          assert.fail("Failed to retrieve tagging record");
        }

        // viem returns struct as array tuple: [tagIds, targetId, recordType, channel, tagger]
        const [tagIds] = taggingRecord;
        if (!tagIds || !Array.isArray(tagIds)) {
          assert.fail("Failed to retrieve tagIds from tagging record");
        }
        assert.equal(tagIds.length, 3); // From previous test

        const replacementTags = [etsTagId2, userTagId1];
        // Compute the expected fee for replacing with these specific tags
        const [expectedFee] = await contracts.ETS.read.computeTaggingFee([
          replaceTaggingRecordId,
          replacementTags,
          1, // REPLACE action
        ]);

        // TODO: Event testing needs to be implemented with viem
        await coreAsChannel({
          contracts,
          functionName: "replaceTags",
          args: [replaceTaggingRecordId, replacementTags, accounts.User2.account.address],
          account: accounts.ETSPlatform.account,
          value: expectedFee, // Use computed fee
        });

        taggingRecord = await contracts.ETS.read.getTaggingRecordFromId([replaceTaggingRecordId]);
        if (!taggingRecord) {
          assert.fail("Failed to retrieve updated tagging record");
        }

        const [updatedCoinAddresses] = taggingRecord;
        if (!updatedCoinAddresses || !Array.isArray(updatedCoinAddresses)) {
          assert.fail("Failed to retrieve updated tagIds from tagging record");
        }
        assert.equal(updatedCoinAddresses.length, 2);
      });

      it("must be performed by original tagger", async () => {
        const replacementTags = [etsTagId1, etsTagId2, userTagId1];
        try {
          await coreAsChannel({
            contracts,
            functionName: "replaceTags",
            args: [
              replaceTaggingRecordId,
              replacementTags,
              accounts.User3.account.address, // Different tagger
            ],
            account: accounts.ETSPlatform.account,
            value: taggingFee * 3n, // Correct fee for 3 tags
          });
          assert.fail("Should have reverted");
        } catch (error: any) {
          assert.ok(error.message.includes("revert") || error.message.includes("NotAuthorized"));
        }
      });
    });
  });

  describe("A tagging record", async () => {
    // Create a tagging record for retrieval tests
    const recordTagParams = {
      targetURI: "https://example.com/record-test",
      tagStrings: ["#dex", "#ethereum"],
      recordType: "bookmark",
      ...emptyEnvelope,
    };

    await coreAsChannel({
      contracts,
      functionName: "applyTagsWithRawInput",
      args: [recordTagParams, accounts.User2.account.address, mockChannelAddress],
      account: accounts.ETSPlatform.account,
      value: taggingFee * 2n,
    });

    const recordTestTargetId = await contracts.ETSTarget.read.computeTargetId([recordTagParams.targetURI]);
    const recordTestTaggingRecordId = await contracts.ETS.read.computeTaggingRecordIdFromCompositeKey([
      recordTestTargetId,
      "bookmark",
      mockChannelAddress,
      accounts.User2.account.address,
    ]);

    it("should be retrievable by it's unique composite key", async () => {
      const taggingRecord = await contracts.ETS.read.getTaggingRecordFromCompositeKey([
        recordTestTargetId,
        "bookmark",
        mockChannelAddress,
        accounts.User2.account.address,
      ]);

      if (!taggingRecord) {
        assert.fail("Failed to retrieve tagging record by composite key");
      }

      // viem returns struct as array tuple: [tagIds, targetId, recordType, channel, tagger]
      const [, targetId] = taggingRecord;
      if (!targetId) {
        assert.fail("Failed to retrieve targetId from tagging record");
      }
      assert.equal(targetId.toString(), recordTestTargetId.toString());
    });

    it("should be retrievable by tagging record id", async () => {
      const taggingRecord = await contracts.ETS.read.getTaggingRecordFromId([recordTestTaggingRecordId]);
      if (!taggingRecord) {
        assert.fail("Failed to retrieve tagging record by id");
      }

      // viem returns struct as array tuple: [tagIds, targetId, recordType, channel, tagger]
      const [, targetId] = taggingRecord;
      if (!targetId) {
        assert.fail("Failed to retrieve targetId from tagging record");
      }
      assert.equal(targetId.toString(), recordTestTargetId.toString());
    });

    it("will reuse existing tags and targets", async () => {
      const existingTargetId = recordTestTargetId;
      const tag1Id = await contracts.ETSToken.read.getTagIdByString(["#dex"]);
      const tag2Id = await contracts.ETSToken.read.getTagIdByString(["#ethereum"]);
      const reusedTagIds = [tag1Id, tag2Id];

      // Create new tagging record with same inputs except with different tagger.
      // this will yield a new tagging record.
      const taggingRecordInputParams = {
        targetURI: recordTagParams.targetURI,
        tagStrings: ["#dex", "#ethereum"],
        recordType: "bookmark",
        ...emptyEnvelope,
      };

      // Compute the expected fee for applying these specific tags
      const [expectedFee] = await contracts.ETS.read.computeTaggingFeeFromRawInput([
        taggingRecordInputParams,
        mockChannelAddress, // channel
        accounts.User3.account.address, // tagger
        0, // APPLY action
      ]);

      // RandomTwo is tagger, the registered mock channel is channel.
      await coreAsChannel({
        contracts,
        functionName: "applyTagsWithRawInput",
        args: [taggingRecordInputParams, accounts.User3.account.address, mockChannelAddress],
        account: accounts.ETSPlatform.account,
        value: expectedFee,
      });

      // Get tagging record id from composite key.
      // Parameters: targetId, recordType, channel, tagger
      const newTaggingRecordId = await contracts.ETS.read.computeTaggingRecordIdFromCompositeKey([
        existingTargetId,
        "bookmark",
        mockChannelAddress, // channel
        accounts.User3.account.address, // tagger
      ]);

      assert.notEqual(newTaggingRecordId.toString(), recordTestTaggingRecordId.toString());

      const newTaggingRecord = await contracts.ETS.read.getTaggingRecordFromId([newTaggingRecordId]);
      if (!newTaggingRecord) {
        assert.fail("Failed to retrieve new tagging record");
      }

      // viem returns struct as array tuple: [tagIds, targetId, recordType, channel, tagger]
      const [tagIds, targetId, recordType, channel, tagger] = newTaggingRecord;
      if (!tagIds || !targetId) {
        assert.fail("Failed to retrieve new tagging record data");
      }

      assert.equal(targetId.toString(), existingTargetId.toString());
      assert.equal(recordType, "bookmark");
      assert.equal(tagger.toLowerCase(), accounts.User3.account.address.toLowerCase());
      assert.equal(channel.toLowerCase(), mockChannelAddress.toLowerCase());

      for (let i = 0; i < tagIds.length; i++) {
        assert.ok(reusedTagIds.includes(tagIds[i]));
      }
    });
  });

  describe("Record creation never overwrites (ets-sg96)", async () => {
    const coreErrorAbi = [...contracts.ETS.abi, ...contracts.ETSTarget.abi, ...contracts.ETSToken.abi];
    const SELF = 2;
    let overwriteCounter = 0;

    // Earlier cases zero the fee; a nonzero fee makes a re-charge observable.
    beforeEach(async () => {
      await contracts.ETS.write.setTaggingFee([taggingFee], { account: accounts.ETSPlatform.account });
    });

    // A record (SELF unless told otherwise) hosted by the registered mock
    // channel, plus a second tag that is not on it, so an overwrite would be
    // visible in tagIds, attributionMode, and the usage counters at once.
    async function createSelfRecord(mode: number = SELF) {
      overwriteCounter += 1;
      const input = {
        targetURI: `https://example.com/sg96-${overwriteCounter}`,
        tagStrings: [`#sg96self${overwriteCounter}`],
        recordType: "bookmark",
        ...emptyEnvelope,
      };
      await coreAsChannel({
        contracts,
        functionName: "applyTagsWithRawInputAndMode",
        args: [input, accounts.User2.account.address, mockChannelAddress, mode],
        account: accounts.ETSPlatform.account,
        value: taggingFee,
      });
      await contracts.ETSChannel.write.getOrCreateTagIds([[`#sg96other${overwriteCounter}`]], {
        account: accounts.User4.account,
      });

      const recordTargetId = await contracts.ETSTarget.read.computeTargetId([input.targetURI]);
      const recordId = await contracts.ETS.read.computeTaggingRecordIdFromCompositeKey([
        recordTargetId,
        input.recordType,
        mockChannelAddress,
        accounts.User2.account.address,
      ]);
      const recordTagId = await contracts.ETSToken.read.getTagIdByString([input.tagStrings[0]]);
      const otherTagId = await contracts.ETSToken.read.getTagIdByString([`#sg96other${overwriteCounter}`]);
      return { input, recordTargetId, recordId, recordTagId, otherTagId };
    }

    async function snapshot(recordId: bigint, tagIdsToCount: bigint[]) {
      const [tagIds] = await contracts.ETS.read.getTaggingRecordFromId([recordId]);
      return {
        tagIds: [...tagIds],
        mode: await contracts.ETS.read.getTaggingRecordAttributionMode([recordId]),
        counters: await Promise.all(tagIdsToCount.map((id) => contracts.ETS.read.tagAppliedInTaggingRecord([id]))),
        treasuryAccrued: await contracts.ETS.read.accrued([accounts.ETSPlatform.account.address]),
      };
    }

    it("reverts createTaggingRecord for an existing record and leaves it untouched", async () => {
      const { recordTargetId, recordId, recordTagId, otherTagId } = await createSelfRecord();
      const before = await snapshot(recordId, [recordTagId, otherTagId]);
      assert.equal(before.mode, SELF);
      assert.deepEqual(before.tagIds, [recordTagId]);

      for (const tags of [[otherTagId], [recordTagId], [recordTagId, otherTagId]]) {
        await expectCustomError(
          () =>
            coreAsChannel({
              contracts,
              functionName: "createTaggingRecord",
              args: [tags, recordTargetId, "bookmark", accounts.User2.account.address],
              account: accounts.ETSPlatform.account,
              value: taggingFee * BigInt(tags.length),
            }),
          "TaggingRecordAlreadyExists",
          coreErrorAbi,
        );
      }

      assert.deepEqual(await snapshot(recordId, [recordTagId, otherTagId]), before);
    });

    it("still creates a fresh record through createTaggingRecord", async () => {
      const { recordTargetId, recordTagId } = await createSelfRecord();
      const freshRecordId = await contracts.ETS.read.computeTaggingRecordIdFromCompositeKey([
        recordTargetId,
        "bookmark",
        mockChannelAddress,
        accounts.User3.account.address,
      ]);
      const counterBefore = await contracts.ETS.read.tagAppliedInTaggingRecord([recordTagId]);

      await coreAsChannel({
        contracts,
        functionName: "createTaggingRecord",
        args: [[recordTagId], recordTargetId, "bookmark", accounts.User3.account.address],
        account: accounts.ETSPlatform.account,
        value: taggingFee,
      });

      assert.equal(await contracts.ETS.read.taggingRecordExists([freshRecordId]), true);
      assert.equal(await contracts.ETS.read.getTaggingRecordAttributionMode([freshRecordId]), 0);
      assert.equal(await contracts.ETS.read.tagAppliedInTaggingRecord([recordTagId]), counterBefore + 1n);
    });

    it("rejects a caller-supplied _channel that is not msg.sender on every write entry point", async () => {
      const { input, recordTargetId, recordId, recordTagId, otherTagId } = await createSelfRecord();
      const before = await snapshot(recordId, [recordTagId, otherTagId]);
      const tagger = accounts.User2.account.address;
      // Any address other than the executing channel: the real ETSChannel is
      // the sharpest case, since it is itself a registered channel.
      const foreignChannel = contracts.ETSChannel.address;
      const rawInput = { ...input, tagStrings: [`#sg96other${overwriteCounter}`] };

      const calls = [
        { functionName: "applyTagsWithRawInput", args: [rawInput, tagger, foreignChannel], value: taggingFee },
        {
          functionName: "applyTagsWithRawInputAndMode",
          args: [rawInput, tagger, foreignChannel, 0],
          value: taggingFee,
        },
        {
          functionName: "applyTagsWithCompositeKey",
          args: [[otherTagId], recordTargetId, "bookmark", tagger, foreignChannel],
          value: taggingFee,
        },
        { functionName: "replaceTagsWithRawInput", args: [rawInput, tagger, foreignChannel], value: taggingFee },
        {
          functionName: "replaceTagsWithRawInputAndMode",
          args: [rawInput, tagger, foreignChannel, SELF],
          value: taggingFee,
        },
        {
          functionName: "replaceTagsWithCompositeKey",
          args: [[otherTagId], recordTargetId, "bookmark", tagger, foreignChannel],
          value: taggingFee,
        },
        { functionName: "removeTagsWithRawInput", args: [input, tagger, foreignChannel], value: undefined },
        {
          functionName: "removeTagsWithRawInputAndMode",
          args: [input, tagger, foreignChannel, SELF],
          value: undefined,
        },
        {
          functionName: "removeTagsWithCompositeKey",
          args: [[recordTagId], recordTargetId, "bookmark", tagger, foreignChannel],
          value: undefined,
        },
      ] as const;

      for (const call of calls) {
        await expectCustomError(
          () =>
            coreAsChannel({
              contracts,
              functionName: call.functionName,
              args: call.args,
              account: accounts.ETSPlatform.account,
              value: call.value,
            }),
          "ChannelNotCaller",
          coreErrorAbi,
        );
      }

      // The hosted SELF record was neither rewritten to ASSERTED nor
      // double-counted, and no record appeared under the foreign key.
      assert.deepEqual(await snapshot(recordId, [recordTagId, otherTagId]), before);
      assert.equal(
        await contracts.ETS.read.taggingRecordExistsByCompositeKey([
          recordTargetId,
          "bookmark",
          foreignChannel,
          tagger,
        ]),
        false,
      );
    });

    // The id- and composite-key entry points carry no attribution mode, so
    // they act with ASSERTED authority and must meet the Provenance Floor.
    type RecordFixture = Awaited<ReturnType<typeof createSelfRecord>>;
    const tagger = accounts.User2.account.address;
    const modeLessModifications: {
      name: string;
      call: (r: RecordFixture) => { functionName: string; args: readonly unknown[]; value?: bigint };
    }[] = [
      {
        name: "appendTags",
        call: (r) => ({ functionName: "appendTags", args: [r.recordId, [r.otherTagId], tagger], value: taggingFee }),
      },
      {
        name: "replaceTags",
        call: (r) => ({ functionName: "replaceTags", args: [r.recordId, [r.otherTagId], tagger], value: taggingFee }),
      },
      {
        name: "removeTags",
        call: (r) => ({ functionName: "removeTags", args: [r.recordId, [r.recordTagId], tagger] }),
      },
      {
        name: "applyTagsWithCompositeKey (append branch)",
        call: (r) => ({
          functionName: "applyTagsWithCompositeKey",
          args: [[r.otherTagId], r.recordTargetId, "bookmark", tagger, mockChannelAddress],
          value: taggingFee,
        }),
      },
      {
        name: "replaceTagsWithCompositeKey",
        call: (r) => ({
          functionName: "replaceTagsWithCompositeKey",
          args: [[r.otherTagId], r.recordTargetId, "bookmark", tagger, mockChannelAddress],
          value: taggingFee,
        }),
      },
      {
        name: "removeTagsWithCompositeKey",
        call: (r) => ({
          functionName: "removeTagsWithCompositeKey",
          args: [[r.recordTagId], r.recordTargetId, "bookmark", tagger, mockChannelAddress],
        }),
      },
    ];

    for (const { name, call } of modeLessModifications) {
      it(`${name} reverts ProvenanceFloorViolated on a SELF record and leaves it untouched`, async () => {
        const record = await createSelfRecord();
        const before = await snapshot(record.recordId, [record.recordTagId, record.otherTagId]);
        const { functionName, args, value } = call(record);

        await expectCustomError(
          () => coreAsChannel({ contracts, functionName, args, account: accounts.ETSPlatform.account, value }),
          "ProvenanceFloorViolated",
          coreErrorAbi,
        );

        assert.deepEqual(await snapshot(record.recordId, [record.recordTagId, record.otherTagId]), before);
      });

      it(`${name} still modifies an ASSERTED record`, async () => {
        const record = await createSelfRecord(0);
        const [tagsBefore] = await contracts.ETS.read.getTaggingRecordFromId([record.recordId]);
        const { functionName, args, value } = call(record);

        await coreAsChannel({ contracts, functionName, args, account: accounts.ETSPlatform.account, value });

        const [tagsAfter] = await contracts.ETS.read.getTaggingRecordFromId([record.recordId]);
        assert.notDeepEqual([...tagsAfter], [...tagsBefore]);
        assert.equal(await contracts.ETS.read.getTaggingRecordAttributionMode([record.recordId]), 0);
      });
    }
  });

  describe("Duplicate tags in one input revert (ets-ahrv)", async () => {
    const coreErrorAbi = [
      ...contracts.ETS.abi,
      ...contracts.ETSTarget.abi,
      ...contracts.ETSToken.abi,
      ...contracts.ETSChannel.abi,
    ];
    const tagger = accounts.User2.account.address;
    const otherTagger = accounts.User3.account.address;
    let duplicateCounter = 0;

    beforeEach(async () => {
      await contracts.ETS.write.setTaggingFee([taggingFee], { account: accounts.ETSPlatform.account });
    });

    // An ASSERTED record hosted by the mock channel holding tag A, plus an
    // existing tag B that is not on it. ASSERTED keeps the mode-less entry
    // points clear of the Provenance Floor, so only the duplicate check fires.
    async function createRecord() {
      duplicateCounter += 1;
      const tagA = `#ahrvA${duplicateCounter}`;
      const tagB = `#ahrvB${duplicateCounter}`;
      const input = {
        targetURI: `https://example.com/ahrv-${duplicateCounter}`,
        tagStrings: [tagA],
        recordType: "bookmark",
        ...emptyEnvelope,
      };
      await coreAsChannel({
        contracts,
        functionName: "applyTagsWithRawInputAndMode",
        args: [input, tagger, mockChannelAddress, 0],
        account: accounts.ETSPlatform.account,
        value: taggingFee,
      });
      await contracts.ETSChannel.write.getOrCreateTagIds([[tagB]], { account: accounts.User4.account });

      const recordTargetId = await contracts.ETSTarget.read.computeTargetId([input.targetURI]);
      const recordId = await contracts.ETS.read.computeTaggingRecordIdFromCompositeKey([
        recordTargetId,
        input.recordType,
        mockChannelAddress,
        tagger,
      ]);
      const tagIdA = await contracts.ETSToken.read.getTagIdByString([tagA]);
      const tagIdB = await contracts.ETSToken.read.getTagIdByString([tagB]);
      return { input, tagA, tagB, recordTargetId, recordId, tagIdA, tagIdB };
    }

    type DuplicateRecord = Awaited<ReturnType<typeof createRecord>>;

    async function snapshot(record: DuplicateRecord) {
      const [recordTagIds] = await contracts.ETS.read.getTaggingRecordFromId([record.recordId]);
      const otherRecordId = await contracts.ETS.read.computeTaggingRecordIdFromCompositeKey([
        record.recordTargetId,
        "bookmark",
        mockChannelAddress,
        otherTagger,
      ]);
      return {
        tagIds: [...recordTagIds],
        counters: await Promise.all(
          [record.tagIdA, record.tagIdB].map((id) => contracts.ETS.read.tagAppliedInTaggingRecord([id])),
        ),
        treasuryAccrued: await contracts.ETS.read.accrued([accounts.ETSPlatform.account.address]),
        otherRecordExists: await contracts.ETS.read.taggingRecordExists([otherRecordId]),
        tagsCreated: await contracts.ETSToken.read.totalTagsCreated(),
      };
    }

    // Each case names one tag twice in a single input. Raw-input cases use
    // case variants of one string: duplicates are judged on derived tag IDs.
    const channelCases: {
      name: string;
      call: (r: DuplicateRecord) => { functionName: string; args: readonly unknown[]; value?: bigint };
    }[] = [
      {
        name: "createTaggingRecord",
        call: (r) => ({
          functionName: "createTaggingRecord",
          args: [[r.tagIdB, r.tagIdB], r.recordTargetId, "bookmark", otherTagger],
          value: taggingFee * 2n,
        }),
      },
      {
        name: "applyTagsWithCompositeKey (create branch)",
        call: (r) => ({
          functionName: "applyTagsWithCompositeKey",
          args: [[r.tagIdB, r.tagIdB], r.recordTargetId, "bookmark", otherTagger, mockChannelAddress],
          value: taggingFee * 2n,
        }),
      },
      {
        name: "applyTagsWithRawInput (create branch, new tag)",
        call: (r) => ({
          functionName: "applyTagsWithRawInput",
          args: [
            { ...r.input, tagStrings: [`#ahrvNew${duplicateCounter}`, `#AHRVNEW${duplicateCounter}`] },
            otherTagger,
            mockChannelAddress,
          ],
          value: taggingFee * 2n,
        }),
      },
      {
        name: "applyTagsWithRawInputAndMode (create branch)",
        call: (r) => ({
          functionName: "applyTagsWithRawInputAndMode",
          args: [{ ...r.input, tagStrings: [r.tagB, r.tagB.toUpperCase()] }, otherTagger, mockChannelAddress, 0],
          value: taggingFee * 2n,
        }),
      },
      {
        name: "appendTags",
        call: (r) => ({
          functionName: "appendTags",
          args: [r.recordId, [r.tagIdB, r.tagIdB], tagger],
          value: taggingFee * 2n,
        }),
      },
      {
        name: "appendTags (non-adjacent duplicate)",
        call: (r) => ({
          functionName: "appendTags",
          args: [r.recordId, [r.tagIdB, r.tagIdA, r.tagIdB], tagger],
          value: taggingFee * 2n,
        }),
      },
      {
        name: "replaceTags",
        call: (r) => ({
          functionName: "replaceTags",
          args: [r.recordId, [r.tagIdB, r.tagIdB], tagger],
          value: taggingFee * 2n,
        }),
      },
      {
        name: "removeTags",
        call: (r) => ({ functionName: "removeTags", args: [r.recordId, [r.tagIdA, r.tagIdA], tagger] }),
      },
      {
        name: "applyTagsWithCompositeKey (append branch)",
        call: (r) => ({
          functionName: "applyTagsWithCompositeKey",
          args: [[r.tagIdB, r.tagIdB], r.recordTargetId, "bookmark", tagger, mockChannelAddress],
          value: taggingFee * 2n,
        }),
      },
      {
        name: "replaceTagsWithCompositeKey",
        call: (r) => ({
          functionName: "replaceTagsWithCompositeKey",
          args: [[r.tagIdB, r.tagIdB], r.recordTargetId, "bookmark", tagger, mockChannelAddress],
          value: taggingFee * 2n,
        }),
      },
      {
        name: "removeTagsWithCompositeKey",
        call: (r) => ({
          functionName: "removeTagsWithCompositeKey",
          args: [[r.tagIdA, r.tagIdA], r.recordTargetId, "bookmark", tagger, mockChannelAddress],
        }),
      },
      {
        name: "applyTagsWithRawInput (append branch)",
        call: (r) => ({
          functionName: "applyTagsWithRawInput",
          args: [{ ...r.input, tagStrings: [r.tagB, r.tagB.toUpperCase()] }, tagger, mockChannelAddress],
          value: taggingFee * 2n,
        }),
      },
      {
        name: "applyTagsWithRawInputAndMode (append branch)",
        call: (r) => ({
          functionName: "applyTagsWithRawInputAndMode",
          args: [{ ...r.input, tagStrings: [r.tagB, r.tagB] }, tagger, mockChannelAddress, 0],
          value: taggingFee * 2n,
        }),
      },
      {
        name: "replaceTagsWithRawInput",
        call: (r) => ({
          functionName: "replaceTagsWithRawInput",
          args: [{ ...r.input, tagStrings: [r.tagB, r.tagB.toUpperCase()] }, tagger, mockChannelAddress],
          value: taggingFee * 2n,
        }),
      },
      {
        name: "replaceTagsWithRawInputAndMode",
        call: (r) => ({
          functionName: "replaceTagsWithRawInputAndMode",
          args: [{ ...r.input, tagStrings: [r.tagB, r.tagB] }, tagger, mockChannelAddress, 0],
          value: taggingFee * 2n,
        }),
      },
      {
        name: "removeTagsWithRawInput",
        call: (r) => ({
          functionName: "removeTagsWithRawInput",
          args: [{ ...r.input, tagStrings: [r.tagA, r.tagA.toUpperCase()] }, tagger, mockChannelAddress],
        }),
      },
      {
        name: "removeTagsWithRawInputAndMode",
        call: (r) => ({
          functionName: "removeTagsWithRawInputAndMode",
          args: [{ ...r.input, tagStrings: [r.tagA, r.tagA] }, tagger, mockChannelAddress, 0],
        }),
      },
    ];

    for (const { name, call } of channelCases) {
      it(`${name} reverts DuplicateTagInInput and changes no state`, async () => {
        const record = await createRecord();
        const before = await snapshot(record);
        const { functionName, args, value } = call(record);

        await expectCustomError(
          () => coreAsChannel({ contracts, functionName, args, account: accounts.ETSPlatform.account, value }),
          "DuplicateTagInInput",
          coreErrorAbi,
        );

        assert.deepEqual(await snapshot(record), before);
      });
    }

    for (const [action, actionName] of [
      [0, "APPEND"],
      [1, "REPLACE"],
      [2, "REMOVE"],
    ] as const) {
      it(`taggerModifyTags ${actionName} reverts DuplicateTagInInput and changes no state`, async () => {
        const record = await createRecord();
        const before = await snapshot(record);
        const duplicateId = action === 2 ? record.tagIdA : record.tagIdB;

        await expectCustomError(
          () =>
            contracts.ETS.write.taggerModifyTags([record.recordId, [duplicateId, duplicateId], action], {
              account: accounts.User2.account,
              value: action === 2 ? 0n : taggingFee * 2n,
            }),
          "DuplicateTagInInput",
          coreErrorAbi,
        );

        assert.deepEqual(await snapshot(record), before);
      });
    }

    // Precomputed-ID paths that add tags must name existing tags (absorbs
    // ets-qens): id 0 and unminted ids revert InvalidTagId before any write.
    const idAddingCases: {
      name: string;
      call: (r: DuplicateRecord, ids: bigint[]) => { functionName: string; args: readonly unknown[] };
    }[] = [
      {
        name: "applyTagsWithCompositeKey (create branch)",
        call: (r, ids) => ({
          functionName: "applyTagsWithCompositeKey",
          args: [ids, r.recordTargetId, "bookmark", otherTagger, mockChannelAddress],
        }),
      },
      {
        name: "applyTagsWithCompositeKey (append branch)",
        call: (r, ids) => ({
          functionName: "applyTagsWithCompositeKey",
          args: [ids, r.recordTargetId, "bookmark", tagger, mockChannelAddress],
        }),
      },
      { name: "appendTags", call: (r, ids) => ({ functionName: "appendTags", args: [r.recordId, ids, tagger] }) },
      { name: "replaceTags", call: (r, ids) => ({ functionName: "replaceTags", args: [r.recordId, ids, tagger] }) },
      {
        name: "replaceTagsWithCompositeKey",
        call: (r, ids) => ({
          functionName: "replaceTagsWithCompositeKey",
          args: [ids, r.recordTargetId, "bookmark", tagger, mockChannelAddress],
        }),
      },
    ];

    for (const { name, call } of idAddingCases) {
      it(`${name} reverts InvalidTagId for id 0 and unminted ids and changes no state`, async () => {
        const record = await createRecord();
        const before = await snapshot(record);
        const unminted = (await contracts.ETSToken.read.totalTagsCreated()) + 1000n;

        for (const ids of [[0n, 0n], [0n], [unminted], [record.tagIdB, unminted]]) {
          const { functionName, args } = call(record, ids);
          await expectCustomError(
            () =>
              coreAsChannel({
                contracts,
                functionName,
                args,
                account: accounts.ETSPlatform.account,
                value: taggingFee * BigInt(ids.length),
              }),
            "InvalidTagId",
            coreErrorAbi,
          );
        }

        assert.deepEqual(await snapshot(record), before);
        assert.equal(await contracts.ETS.read.tagAppliedInTaggingRecord([0n]), 0n);
      });

      it(`${name} still accepts an existing tag`, async () => {
        const record = await createRecord();
        const before = await snapshot(record);
        const { functionName, args } = call(record, [record.tagIdB]);

        await coreAsChannel({
          contracts,
          functionName,
          args,
          account: accounts.ETSPlatform.account,
          value: taggingFee,
        });

        const after = await snapshot(record);
        assert.equal(after.counters[1], before.counters[1] + 1n);
        assert.equal(after.treasuryAccrued, before.treasuryAccrued + taggingFee);
      });
    }

    it("reports the duplicated tag id", async () => {
      const record = await createRecord();
      let caught: any;
      try {
        await contracts.ETS.simulate.taggerModifyTags([record.recordId, [record.tagIdB, record.tagIdB], 0], {
          account: accounts.User2.account,
          value: taggingFee * 2n,
        });
      } catch (error) {
        caught = error;
      }
      assert.ok(caught instanceof Error, "Expected DuplicateTagInInput, but the call succeeded");
      let decoded: { errorName: string; args?: readonly unknown[] } | undefined;
      for (let current = caught; current && !decoded; current = current.cause) {
        for (const candidate of [current.raw, current.data, current.data?.data]) {
          if (typeof candidate !== "string" || !candidate.startsWith("0x") || candidate.length < 10) continue;
          try {
            decoded = decodeErrorResult({ abi: contracts.ETS.abi, data: candidate as `0x${string}` });
            break;
          } catch {
            // Not an ETS custom error; keep walking the cause chain.
          }
        }
      }
      assert.equal(decoded?.errorName, "DuplicateTagInInput");
      assert.deepEqual(decoded?.args, [record.tagIdB]);
    });

    it("rejects a duplicate end to end through ETSChannel", async () => {
      duplicateCounter += 1;
      const uri = `https://example.com/ahrv-channel-${duplicateCounter}`;
      await expectCustomError(
        () =>
          writeImplicitSelfTags({
            contracts,
            publicClient,
            method: "applyTags",
            inputs: [{ targetURI: uri, tagStrings: ["#ahrvChannel", "#AHRVCHANNEL"], recordType: "bookmark" }],
            account: accounts.User2.account,
          }),
        "DuplicateTagInInput",
        coreErrorAbi,
      );
      assert.equal(await contracts.ETSToken.read.tagExistsByString(["#ahrvChannel"]), false);
    });

    it("still accepts distinct tags on every path family", async () => {
      const record = await createRecord();
      const [countA, countB] = (await snapshot(record)).counters;

      await coreAsChannel({
        contracts,
        functionName: "appendTags",
        args: [record.recordId, [record.tagIdA, record.tagIdB], tagger],
        account: accounts.ETSPlatform.account,
        value: taggingFee,
      });
      let after = await snapshot(record);
      assert.deepEqual(after.tagIds, [record.tagIdA, record.tagIdB]);
      assert.deepEqual(after.counters, [countA, countB + 1n]);

      await coreAsChannel({
        contracts,
        functionName: "removeTagsWithRawInput",
        args: [{ ...record.input, tagStrings: [record.tagA, record.tagB] }, tagger, mockChannelAddress],
        account: accounts.ETSPlatform.account,
      });
      after = await snapshot(record);
      assert.deepEqual(after.tagIds, []);

      await coreAsChannel({
        contracts,
        functionName: "createTaggingRecord",
        args: [[record.tagIdA, record.tagIdB], record.recordTargetId, "bookmark", otherTagger],
        account: accounts.ETSPlatform.account,
        value: taggingFee * 2n,
      });
      assert.equal((await snapshot(record)).otherRecordExists, true);
    });

    it("lets a raw-input REMOVE name two distinct unknown tags (both derive tag id 0)", async () => {
      const record = await createRecord();
      const before = await snapshot(record);

      await coreAsChannel({
        contracts,
        functionName: "removeTagsWithRawInput",
        args: [
          { ...record.input, tagStrings: [`#ahrvUnknown${duplicateCounter}x`, `#ahrvUnknown${duplicateCounter}y`] },
          tagger,
          mockChannelAddress,
        ],
        account: accounts.ETSPlatform.account,
      });

      assert.deepEqual((await snapshot(record)).tagIds, before.tagIds);
    });
  });

  describe("Writing a tagging record via a Channel contract", async () => {
    it("should revert when Channel is paused", async () => {
      assert.equal(await contracts.ETSAccessControls.read.isChannelAndNotPaused([contracts.ETSChannel.address]), true);

      // Pause ETSChannel
      await contracts.ETSAccessControls.write.toggleChannelLock([contracts.ETSChannel.address], {
        account: accounts.ETSPlatform.account,
      });

      const tagParams = {
        targetURI: targetURI,
        tagStrings: ["#love", "#hate"],
        recordType: "bookmark",
        enrich: false,
      };
      const taggingRecords = [tagParams];

      try {
        await writeImplicitSelfApply(taggingRecords, accounts.User2.account);
        assert.fail("Should have reverted");
      } catch (error: any) {
        assert.ok(error.message.includes("revert") || error.message.includes("CallerNotChannel"));
      }
    });

    it('should emit "TaggingRecordCreated" when successful', async () => {
      // Unpause the channel first
      await contracts.ETSAccessControls.write.toggleChannelLock([contracts.ETSChannel.address], {
        account: accounts.ETSPlatform.account,
      });

      const tagParams = {
        targetURI: "https://channel-test.com",
        tagStrings: ["#love", "#hate"],
        recordType: "bookmark",
        enrich: false,
      };
      const taggingRecords = [tagParams];

      // TODO: Event testing needs to be implemented with viem
      await writeImplicitSelfApply(taggingRecords, accounts.User2.account);
      // await expect(tx).to.emit(contracts.ETS, "TaggingRecordCreated");
    });
  });
});
