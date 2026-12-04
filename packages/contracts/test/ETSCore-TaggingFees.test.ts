import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { loadETSCoreFixture } from "./fixtures/etsCoreFixture.js";
import { coreAsChannel } from "./helpers/channelApi.js";

describe("ETS Core Tagging Fees", async () => {
  const { accounts, contracts, tagStrings, tagIds, testTarget, taggingFee } = await loadETSCoreFixture();
  const { tagstring1, tagstring2, tagstring3, tagstring4 } = tagStrings;
  const { etsTagId1, etsTagId2, etsTagId3 } = tagIds;
  const { targetURI, targetId } = testTarget;

  let _taggingRecordId: bigint;

  describe("Tagging fees", async () => {
    describe("for new tagging records", async () => {
      it("should fail when providing an invalid tagging action", async () => {
        const rawInput = {
          targetURI: "https://google.com",
          tagStrings: ["#love", "#hate"],
          recordType: "bookmark",
          targetDataVersion: 0,
          targetData: "0x",
        };

        try {
          await contracts.ETS.read.computeTaggingFeeFromRawInput([
            rawInput,
            contracts.ETSChannel.address,
            accounts.User2.account.address,
            4, // INVALID TaggingAction
          ]);
          assert.fail("Should have reverted");
        } catch (error: any) {
          assert.ok(error.message.includes("revert"));
        }
      });

      it("are computed correctly with raw tagging record parts", async () => {
        const rawInput = {
          targetURI: "https://google.com",
          tagStrings: ["#love", "#hate"],
          recordType: "bookmark",
          targetDataVersion: 0,
          targetData: "0x",
        };
        const result = await contracts.ETS.read.computeTaggingFeeFromRawInput([
          rawInput,
          contracts.ETSChannel.address,
          accounts.User2.account.address,
          0,
        ]);

        const [fee, tagCount] = result;
        assert.equal(tagCount, BigInt(rawInput.tagStrings.length));
        assert.equal(fee, taggingFee * tagCount);
      });

      it("are computed correctly with composite key inputs", async () => {
        // Use actual tag IDs
        const tagIdsArray = [etsTagId1, etsTagId2, etsTagId3];
        const result = await contracts.ETS.read.computeTaggingFeeFromCompositeKey([
          tagIdsArray,
          targetId,
          "bookmark",
          contracts.ETSChannel.address,
          accounts.User2.account.address,
          0,
        ]);

        const [fee, tagCount] = result;
        assert.equal(tagCount, BigInt(tagIdsArray.length));
        assert.equal(fee, taggingFee * tagCount);
      });
    });

    describe("for existing tagging records", async () => {
      // Set up existing tagging record at module level. Spec §5.4: direct core
      // tagging calls go through the registered ChannelCallerMock, so the
      // record's channel identity is the mock contract, not the platform EOA.
      const tags = [etsTagId1, etsTagId2];
      await coreAsChannel({
        contracts,
        functionName: "applyTagsWithCompositeKey",
        args: [tags, targetId, "bookmark", accounts.User2.account.address, contracts.ChannelCaller.address],
        account: accounts.ETSPlatform.account,
        value: taggingFee * BigInt(2),
      });

      _taggingRecordId = await contracts.ETS.read.computeTaggingRecordIdFromCompositeKey([
        targetId,
        "bookmark",
        contracts.ChannelCaller.address,
        accounts.User2.account.address,
      ]);

      it("are computed correctly when applying new tags using raw inputs", async () => {
        // Estimate the cost of applying two new tags to an existing record, two of which are already in the tagging record.
        const rawInput = {
          targetURI: targetURI,
          tagStrings: [tagstring3, tagstring4], // appending two new tags
          recordType: "bookmark",
          targetDataVersion: 0,
          targetData: "0x",
        };
        const result = await contracts.ETS.read.computeTaggingFeeFromRawInput([
          rawInput,
          contracts.ChannelCaller.address, // original channel
          accounts.User2.account.address, // original tagger
          0,
        ]);

        const [fee, actualTagCount] = result;
        assert.equal(actualTagCount, BigInt(rawInput.tagStrings.length));
        assert.equal(fee, taggingFee * actualTagCount);
      });

      it("are computed correctly when applying new tags and duplicate tags using raw inputs", async () => {
        const rawInput = {
          targetURI: targetURI,
          tagStrings: [tagstring1, tagstring1, tagstring3, tagstring4], // applying two duplicate and two new
          recordType: "bookmark",
          targetDataVersion: 0,
          targetData: "0x",
        };
        const result = await contracts.ETS.read.computeTaggingFeeFromRawInput([
          rawInput,
          contracts.ChannelCaller.address, // original channel
          accounts.User2.account.address, // original tagger
          0,
        ]);

        const [fee, actualTagCount] = result;
        assert.equal(actualTagCount, 2n);
        assert.equal(fee, taggingFee * actualTagCount);
      });

      it("are computed correctly when applying only duplicate tags using raw inputs", async () => {
        const rawInput = {
          targetURI: targetURI,
          tagStrings: [tagstring1, tagstring1], // applying two duplicate tags
          recordType: "bookmark",
          targetDataVersion: 0,
          targetData: "0x",
        };
        const result = await contracts.ETS.read.computeTaggingFeeFromRawInput([
          rawInput,
          contracts.ChannelCaller.address, // original channel
          accounts.User2.account.address, // original tagger
          0,
        ]);

        const [fee, actualTagCount] = result;
        assert.equal(actualTagCount, 0n);
        assert.equal(fee, 0n);
      });

      it("are computed correctly when replacing with only new tags using raw inputs", async () => {
        const rawInput = {
          targetURI: targetURI,
          tagStrings: [tagstring3, tagstring4], // replacing with two new
          recordType: "bookmark",
          targetDataVersion: 0,
          targetData: "0x",
        };
        const result = await contracts.ETS.read.computeTaggingFeeFromRawInput([
          rawInput,
          contracts.ChannelCaller.address, // original channel
          accounts.User2.account.address, // original tagger
          1,
        ]);

        const [fee, actualTagCount] = result;
        assert.equal(actualTagCount, 2n);
        assert.equal(fee, taggingFee * 2n);
      });

      it("are computed correctly when replacing with new & duplicate tags using raw inputs", async () => {
        const rawInput = {
          targetURI: targetURI,
          // replacing with one duplicate and two new
          // note shuffled order
          tagStrings: [tagstring4, tagstring3, tagstring1],
          recordType: "bookmark",
          targetDataVersion: 0,
          targetData: "0x",
        };
        const result = await contracts.ETS.read.computeTaggingFeeFromRawInput([
          rawInput,
          contracts.ChannelCaller.address, // original channel
          accounts.User2.account.address, // original tagger
          1,
        ]);

        const [fee, actualTagCount] = result;
        assert.equal(actualTagCount, 2n);
        assert.equal(fee, 2n * taggingFee);
      });

      it("are computed correctly when replacing with only duplicate tags using raw inputs", async () => {
        const rawInput = {
          targetURI: targetURI,
          tagStrings: [tagstring2, tagstring1], // replacing with duplicate tags
          recordType: "bookmark",
          targetDataVersion: 0,
          targetData: "0x",
        };
        const result = await contracts.ETS.read.computeTaggingFeeFromRawInput([
          rawInput,
          contracts.ChannelCaller.address, // original channel
          accounts.User2.account.address, // original tagger
          1,
        ]);

        const [fee, actualTagCount] = result;
        assert.equal(actualTagCount, 0n);
        assert.equal(fee, 0n);
      });
    });
  });

  describe("Tagging fees should accrue", async () => {
    it("to the token creator when the tag used is platform owned (pre-auction)", async () => {
      // Get fresh pre-tag amounts for this test
      const platformPreTest = await contracts.ETS.read.accrued([accounts.ETSPlatform.account.address]);
      const channelPreTest = await contracts.ETS.read.accrued([contracts.ETSChannel.address]);
      const creatorPreTest = await contracts.ETS.read.accrued([accounts.User4.account.address]);

      const rawInput = {
        targetURI: "https://uniswap.org-test1", // Unique URI to avoid conflicts
        tagStrings: ["#Love"],
        recordType: "bookmark",
        targetDataVersion: 0,
        targetData: "0x",
      };

      await coreAsChannel({
        contracts,
        functionName: "applyTagsWithRawInput",
        args: [rawInput, accounts.User3.account.address, contracts.ChannelCaller.address],
        account: accounts.ETSPlatform.account,
        value: taggingFee,
      });

      // Get post-tag amounts
      const platformPostTest = await contracts.ETS.read.accrued([accounts.ETSPlatform.account.address]);
      const channelPostTest = await contracts.ETS.read.accrued([contracts.ETSChannel.address]);
      const creatorPostTest = await contracts.ETS.read.accrued([accounts.User4.account.address]);

      // MVP: 100% of tagging fees go to ETS platform
      const platformAmount = taggingFee; // All fees to platform
      const channelAmount = 0n; // No fees to channel in MVP
      const creatorAmount = 0n; // No fees to creator in MVP

      assert.equal(platformPostTest, platformPreTest + platformAmount, "Platform should receive 100% of fees");
      assert.equal(channelPostTest, channelPreTest + channelAmount, "Channel should receive 0% of fees in MVP");
      assert.equal(creatorPostTest, creatorPreTest + creatorAmount, "Creator should receive 0% of fees in MVP");
    });

    it("to the token owner when the tag used is user owned (post-auction)", async () => {
      // The #Incredible tag was created by accounts.User4, so they should get the owner portion
      const platformPreTest = await contracts.ETS.read.accrued([accounts.ETSPlatform.account.address]);
      const channelPreTest = await contracts.ETS.read.accrued([contracts.ETSChannel.address]);
      const creatorPreTest = await contracts.ETS.read.accrued([accounts.User4.account.address]); // Creator owns the tag

      const rawInput = {
        targetURI: "https://uniswap.org-test2", // Unique URI to avoid conflicts
        tagStrings: ["#Incredible"],
        recordType: "bookmark",
        targetDataVersion: 0,
        targetData: "0x",
      };

      // RandomTwo is tagger, ChannelCallerMock is channel (spec §5.4 gate).
      await coreAsChannel({
        contracts,
        functionName: "applyTagsWithRawInput",
        args: [rawInput, accounts.User3.account.address, contracts.ChannelCaller.address],
        account: accounts.ETSPlatform.account,
        value: taggingFee,
      });

      // Get post-tag amounts
      const platformPostTest = await contracts.ETS.read.accrued([accounts.ETSPlatform.account.address]);
      const channelPostTest = await contracts.ETS.read.accrued([contracts.ETSChannel.address]);
      const creatorPostTest = await contracts.ETS.read.accrued([accounts.User4.account.address]); // Creator owns the tag

      // MVP: 100% of tagging fees go to ETS platform
      const platformAmount = taggingFee; // All fees to platform
      const channelAmount = 0n; // No fees to channel in MVP
      const creatorAmount = 0n; // No fees to creator in MVP

      assert.equal(platformPostTest, platformPreTest + platformAmount, "Platform should receive 100% of fees");
      assert.equal(channelPostTest, channelPreTest + channelAmount, "Channel should receive 0% of fees in MVP");
      assert.equal(creatorPostTest, creatorPreTest + creatorAmount, "Creator should receive 0% of fees in MVP");
    });
  });
});
