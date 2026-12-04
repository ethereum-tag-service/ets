import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { loadETSCoreFixture } from "./fixtures/etsCoreFixture.js";
import { coreAsChannel } from "./helpers/channelApi.js";

describe("ETS Core Usage Counter", async () => {
  const { accounts, contracts, tagIds, testTarget, taggingFee } = await loadETSCoreFixture();
  const { etsTagId1, etsTagId2 } = tagIds;
  const { targetId } = testTarget;

  // Reset tagging fee
  await contracts.ETS.write.setTaggingFee([taggingFee], { account: accounts.ETSPlatform.account });

  describe("Counter increments on createTaggingRecord", async () => {
    it("should increment counter for each tag in a new tagging record", async () => {
      // Check initial counts are zero
      const initialCount1 = await contracts.ETS.read.tagAppliedInTaggingRecord([etsTagId1]);
      const initialCount2 = await contracts.ETS.read.tagAppliedInTaggingRecord([etsTagId2]);

      const tags = [etsTagId1, etsTagId2];
      await coreAsChannel({
        contracts,
        functionName: "applyTagsWithCompositeKey",
        args: [tags, targetId, "counter-test-create", accounts.User2.account.address, contracts.ChannelCaller.address],
        account: accounts.ETSPlatform.account,
        value: taggingFee * BigInt(tags.length),
      });

      const count1 = await contracts.ETS.read.tagAppliedInTaggingRecord([etsTagId1]);
      const count2 = await contracts.ETS.read.tagAppliedInTaggingRecord([etsTagId2]);

      assert.equal(count1, initialCount1 + 1n);
      assert.equal(count2, initialCount2 + 1n);
    });

    it("should increment counter for N tags (each gets +1)", async () => {
      // Create fresh tags to start from zero
      await contracts.ETSChannel.write.getOrCreateTagIds([["#CountA", "#CountB", "#CountC"]], {
        account: accounts.User4.account,
      });
      const countA = await contracts.ETSToken.read.getTagIdByString(["#CountA"]);
      const countB = await contracts.ETSToken.read.getTagIdByString(["#CountB"]);
      const countC = await contracts.ETSToken.read.getTagIdByString(["#CountC"]);

      const tags = [countA, countB, countC];
      await coreAsChannel({
        contracts,
        functionName: "applyTagsWithCompositeKey",
        args: [tags, targetId, "counter-test-n-tags", accounts.User2.account.address, contracts.ChannelCaller.address],
        account: accounts.ETSPlatform.account,
        value: taggingFee * BigInt(tags.length),
      });

      assert.equal(await contracts.ETS.read.tagAppliedInTaggingRecord([countA]), 1n);
      assert.equal(await contracts.ETS.read.tagAppliedInTaggingRecord([countB]), 1n);
      assert.equal(await contracts.ETS.read.tagAppliedInTaggingRecord([countC]), 1n);
    });
  });

  describe("Counter increments on appendTags", async () => {
    it("should increment counter when tags are appended to existing record", async () => {
      // Create initial record
      await contracts.ETSChannel.write.getOrCreateTagIds([["#AppendBase"]], {
        account: accounts.User4.account,
      });
      const appendBase = await contracts.ETSToken.read.getTagIdByString(["#AppendBase"]);

      await coreAsChannel({
        contracts,
        functionName: "applyTagsWithCompositeKey",
        args: [
          [appendBase],
          targetId,
          "counter-test-append",
          accounts.User2.account.address,
          contracts.ChannelCaller.address,
        ],
        account: accounts.ETSPlatform.account,
        value: taggingFee,
      });

      // Now append new tags
      await contracts.ETSChannel.write.getOrCreateTagIds([["#AppendNew1", "#AppendNew2"]], {
        account: accounts.User4.account,
      });
      const appendNew1 = await contracts.ETSToken.read.getTagIdByString(["#AppendNew1"]);
      const appendNew2 = await contracts.ETSToken.read.getTagIdByString(["#AppendNew2"]);

      const recordId = await contracts.ETS.read.computeTaggingRecordIdFromCompositeKey([
        targetId,
        "counter-test-append",
        contracts.ChannelCaller.address,
        accounts.User2.account.address,
      ]);

      const [expectedFee] = await contracts.ETS.read.computeTaggingFee([
        recordId,
        [appendNew1, appendNew2],
        0, // APPEND
      ]);

      await coreAsChannel({
        contracts,
        functionName: "appendTags",
        args: [recordId, [appendNew1, appendNew2], accounts.User2.account.address],
        account: accounts.ETSPlatform.account,
        value: expectedFee,
      });

      assert.equal(await contracts.ETS.read.tagAppliedInTaggingRecord([appendNew1]), 1n);
      assert.equal(await contracts.ETS.read.tagAppliedInTaggingRecord([appendNew2]), 1n);
    });
  });

  describe("Counter does NOT decrement on removeTags", async () => {
    it("should not change counter when tags are removed", async () => {
      // Create record with tags
      await contracts.ETSChannel.write.getOrCreateTagIds([["#RemoveTest1", "#RemoveTest2"]], {
        account: accounts.User4.account,
      });
      const removeTest1 = await contracts.ETSToken.read.getTagIdByString(["#RemoveTest1"]);
      const removeTest2 = await contracts.ETSToken.read.getTagIdByString(["#RemoveTest2"]);

      await coreAsChannel({
        contracts,
        functionName: "applyTagsWithCompositeKey",
        args: [
          [removeTest1, removeTest2],
          targetId,
          "counter-test-remove",
          accounts.User2.account.address,
          contracts.ChannelCaller.address,
        ],
        account: accounts.ETSPlatform.account,
        value: taggingFee * 2n,
      });

      // Counter should be 1 for each
      assert.equal(await contracts.ETS.read.tagAppliedInTaggingRecord([removeTest1]), 1n);
      assert.equal(await contracts.ETS.read.tagAppliedInTaggingRecord([removeTest2]), 1n);

      // Remove one tag
      const recordId = await contracts.ETS.read.computeTaggingRecordIdFromCompositeKey([
        targetId,
        "counter-test-remove",
        contracts.ChannelCaller.address,
        accounts.User2.account.address,
      ]);

      await coreAsChannel({
        contracts,
        functionName: "removeTags",
        args: [recordId, [removeTest1], accounts.User2.account.address],
        account: accounts.ETSPlatform.account,
      });

      // Counter should STILL be 1 (monotonic, no decrement)
      assert.equal(await contracts.ETS.read.tagAppliedInTaggingRecord([removeTest1]), 1n);
      assert.equal(await contracts.ETS.read.tagAppliedInTaggingRecord([removeTest2]), 1n);
    });
  });

  describe("Counter accumulates across multiple records", async () => {
    it("should accumulate usage count across different tagging records", async () => {
      await contracts.ETSChannel.write.getOrCreateTagIds([["#AccumTag"]], {
        account: accounts.User4.account,
      });
      const accumTag = await contracts.ETSToken.read.getTagIdByString(["#AccumTag"]);

      // Create first record with this tag
      await coreAsChannel({
        contracts,
        functionName: "applyTagsWithCompositeKey",
        args: [
          [accumTag],
          targetId,
          "counter-accum-1",
          accounts.User2.account.address,
          contracts.ChannelCaller.address,
        ],
        account: accounts.ETSPlatform.account,
        value: taggingFee,
      });

      assert.equal(await contracts.ETS.read.tagAppliedInTaggingRecord([accumTag]), 1n);

      // Create second record with same tag (different record type)
      await coreAsChannel({
        contracts,
        functionName: "applyTagsWithCompositeKey",
        args: [
          [accumTag],
          targetId,
          "counter-accum-2",
          accounts.User2.account.address,
          contracts.ChannelCaller.address,
        ],
        account: accounts.ETSPlatform.account,
        value: taggingFee,
      });

      assert.equal(await contracts.ETS.read.tagAppliedInTaggingRecord([accumTag]), 2n);

      // Create third record with same tag (different tagger)
      await coreAsChannel({
        contracts,
        functionName: "applyTagsWithCompositeKey",
        args: [
          [accumTag],
          targetId,
          "counter-accum-1",
          accounts.User3.account.address,
          contracts.ChannelCaller.address,
        ],
        account: accounts.ETSPlatform.account,
        value: taggingFee,
      });

      assert.equal(await contracts.ETS.read.tagAppliedInTaggingRecord([accumTag]), 3n);
    });
  });

  describe("Public getter", async () => {
    it("should return correct value via getTagAppliedInTaggingRecord", async () => {
      await contracts.ETSChannel.write.getOrCreateTagIds([["#GetterTest"]], {
        account: accounts.User4.account,
      });
      const getterTag = await contracts.ETSToken.read.getTagIdByString(["#GetterTest"]);

      // Initially zero
      assert.equal(await contracts.ETS.read.getTagAppliedInTaggingRecord([getterTag]), 0n);

      // Create a record
      await coreAsChannel({
        contracts,
        functionName: "applyTagsWithCompositeKey",
        args: [
          [getterTag],
          targetId,
          "counter-getter-test",
          accounts.User2.account.address,
          contracts.ChannelCaller.address,
        ],
        account: accounts.ETSPlatform.account,
        value: taggingFee,
      });

      // Should return 1
      assert.equal(await contracts.ETS.read.getTagAppliedInTaggingRecord([getterTag]), 1n);
    });

    it("should return zero for non-existent tag", async () => {
      assert.equal(await contracts.ETS.read.getTagAppliedInTaggingRecord([999999n]), 0n);
    });
  });

  describe("Admin batchSetTagUsageCounts", async () => {
    it("should allow admin to set usage counts in batch", async () => {
      await contracts.ETSChannel.write.getOrCreateTagIds([["#BatchSet1", "#BatchSet2"]], {
        account: accounts.User4.account,
      });
      const batchSet1 = await contracts.ETSToken.read.getTagIdByString(["#BatchSet1"]);
      const batchSet2 = await contracts.ETSToken.read.getTagIdByString(["#BatchSet2"]);

      await contracts.ETS.write.batchSetTagUsageCounts(
        [
          [batchSet1, batchSet2],
          [10n, 20n],
        ],
        { account: accounts.ETSPlatform.account },
      );

      assert.equal(await contracts.ETS.read.tagAppliedInTaggingRecord([batchSet1]), 10n);
      assert.equal(await contracts.ETS.read.tagAppliedInTaggingRecord([batchSet2]), 20n);
    });

    it("should revert when called by non-admin", async () => {
      try {
        await contracts.ETS.write.batchSetTagUsageCounts([[etsTagId1], [100n]], { account: accounts.User3.account });
        assert.fail("Should have reverted");
      } catch (error: any) {
        assert.ok(error.message.includes("revert") || error.message.includes("CallerNotAdministrator"));
      }
    });

    it("should revert when arrays have mismatched lengths", async () => {
      try {
        await contracts.ETS.write.batchSetTagUsageCounts([[etsTagId1, etsTagId2], [100n]], {
          account: accounts.ETSPlatform.account,
        });
        assert.fail("Should have reverted");
      } catch (error: any) {
        assert.ok(error.message.includes("revert") || error.message.includes("ArrayLengthMismatch"));
      }
    });
  });

  describe("Counter with replaceTags (via _appendTags)", async () => {
    it("should increment counter for new tags added during replace", async () => {
      await contracts.ETSChannel.write.getOrCreateTagIds([["#ReplOld", "#ReplNew1", "#ReplNew2"]], {
        account: accounts.User4.account,
      });
      const replOld = await contracts.ETSToken.read.getTagIdByString(["#ReplOld"]);
      const replNew1 = await contracts.ETSToken.read.getTagIdByString(["#ReplNew1"]);
      const replNew2 = await contracts.ETSToken.read.getTagIdByString(["#ReplNew2"]);

      // Create record with old tag
      await coreAsChannel({
        contracts,
        functionName: "applyTagsWithCompositeKey",
        args: [
          [replOld],
          targetId,
          "counter-replace-test",
          accounts.User2.account.address,
          contracts.ChannelCaller.address,
        ],
        account: accounts.ETSPlatform.account,
        value: taggingFee,
      });

      assert.equal(await contracts.ETS.read.tagAppliedInTaggingRecord([replOld]), 1n);

      // Replace with new tags
      const recordId = await contracts.ETS.read.computeTaggingRecordIdFromCompositeKey([
        targetId,
        "counter-replace-test",
        contracts.ChannelCaller.address,
        accounts.User2.account.address,
      ]);

      const [expectedFee] = await contracts.ETS.read.computeTaggingFee([
        recordId,
        [replNew1, replNew2],
        1, // REPLACE
      ]);

      await coreAsChannel({
        contracts,
        functionName: "replaceTags",
        args: [recordId, [replNew1, replNew2], accounts.User2.account.address],
        account: accounts.ETSPlatform.account,
        value: expectedFee,
      });

      // Old tag counter stays at 1 (no decrement)
      assert.equal(await contracts.ETS.read.tagAppliedInTaggingRecord([replOld]), 1n);
      // New tags get incremented
      assert.equal(await contracts.ETS.read.tagAppliedInTaggingRecord([replNew1]), 1n);
      assert.equal(await contracts.ETS.read.tagAppliedInTaggingRecord([replNew2]), 1n);
    });
  });
});
