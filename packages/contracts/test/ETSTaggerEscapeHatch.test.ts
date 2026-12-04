import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseEventLogs } from "viem";
import { loadETSCoreFixture } from "./fixtures/etsCoreFixture.js";
import { writeImplicitSelfTags } from "./helpers/channelApi.js";

/**
 * Tests for taggerModifyTags — the tagger sovereignty escape hatch in ETS Core.
 *
 * Taggers can directly modify tags on their own tagging records without going
 * through a channel. Fees are charged for APPEND/REPLACE, free for REMOVE.
 */
describe("ETS Tagger Escape Hatch (taggerModifyTags)", async () => {
  const { accounts, contracts, tagIds, taggingFee, publicClient } = await loadETSCoreFixture();
  const { etsTagId1, etsTagId3, userTagId1 } = tagIds;

  const TaggingAction = { APPEND: 0, REPLACE: 1, REMOVE: 2 } as const;

  // Helper to create a fresh tagging record for each test
  async function createFreshRecord(): Promise<{ taggingRecordId: bigint; uri: string }> {
    const uri = `https://escape-hatch-${Date.now()}-${Math.random().toString(36).slice(2)}.com`;
    const rawInput = {
      targetURI: uri,
      tagStrings: ["#Love", "#Hate"],
      recordType: "bookmark",
      targetDataVersion: 0,
      targetData: "0x" as const,
    };

    await writeImplicitSelfTags({
      contracts,
      publicClient,
      method: "applyTags",
      inputs: [rawInput],
      account: accounts.User2.account,
    });

    const recordId = await contracts.ETS.read.computeTaggingRecordIdFromRawInput([
      rawInput,
      contracts.ETSChannel.address,
      accounts.User2.account.address,
    ]);

    return { taggingRecordId: recordId, uri };
  }

  // Helper to assert a call reverts with a specific error
  async function expectRevert(fn: () => Promise<unknown>, errorName: string): Promise<void> {
    try {
      await fn();
      assert.fail(`Should have reverted with ${errorName}`);
    } catch (error: any) {
      assert.ok(error.message.includes(errorName), `Expected ${errorName} but got: ${error.message.slice(0, 200)}`);
    }
  }

  describe("APPEND action", () => {
    it("should allow tagger to append tags to own record with correct fee", async () => {
      const { taggingRecordId } = await createFreshRecord();

      const recordBefore = await contracts.ETS.read.getTaggingRecordFromId([taggingRecordId]);
      const tagCountBefore = recordBefore[0].length;

      await contracts.ETS.write.taggerModifyTags([taggingRecordId, [etsTagId3], TaggingAction.APPEND], {
        value: taggingFee,
        account: accounts.User2.account,
      });

      const recordAfter = await contracts.ETS.read.getTaggingRecordFromId([taggingRecordId]);
      assert.equal(recordAfter[0].length, tagCountBefore + 1, "Should have one more tag");
    });

    it("should append multiple new tags in a single call", async () => {
      const { taggingRecordId } = await createFreshRecord();

      await contracts.ETS.write.taggerModifyTags([taggingRecordId, [etsTagId3, userTagId1], TaggingAction.APPEND], {
        value: taggingFee * 2n,
        account: accounts.User2.account,
      });

      const record = await contracts.ETS.read.getTaggingRecordFromId([taggingRecordId]);
      assert.equal(record[0].length, 4, "Should have 4 tags after appending 2 new ones");
    });

    it("should be a no-op for duplicate tags (no extra fee)", async () => {
      const { taggingRecordId } = await createFreshRecord();

      await contracts.ETS.write.taggerModifyTags([taggingRecordId, [etsTagId1], TaggingAction.APPEND], {
        value: 0n,
        account: accounts.User2.account,
      });

      const record = await contracts.ETS.read.getTaggingRecordFromId([taggingRecordId]);
      assert.equal(record[0].length, 2, "Tag count should remain 2");
    });

    it("should revert when APPEND with only duplicates sends non-zero msg.value", async () => {
      const { taggingRecordId } = await createFreshRecord();

      await expectRevert(
        () =>
          contracts.ETS.write.taggerModifyTags([taggingRecordId, [etsTagId1], TaggingAction.APPEND], {
            value: taggingFee,
            account: accounts.User2.account,
          }),
        "WrongFeeSupplied",
      );
    });
  });

  describe("REPLACE action", () => {
    it("should allow tagger to replace tags on own record", async () => {
      const { taggingRecordId } = await createFreshRecord();

      // Replace [#Love, #Hate] with [#Fear, #Incredible]
      await contracts.ETS.write.taggerModifyTags([taggingRecordId, [etsTagId3, userTagId1], TaggingAction.REPLACE], {
        value: taggingFee * 2n,
        account: accounts.User2.account,
      });

      const record = await contracts.ETS.read.getTaggingRecordFromId([taggingRecordId]);
      assert.equal(record[0].length, 2, "Should have 2 tags after replacement");

      const tagIdSet = new Set(record[0].map((id: bigint) => id));
      assert.ok(tagIdSet.has(etsTagId3), "Should contain #Fear tag");
      assert.ok(tagIdSet.has(userTagId1), "Should contain #Incredible tag");
    });

    it("should only charge for new tags in replacement (not existing ones)", async () => {
      const { taggingRecordId } = await createFreshRecord();

      // Replace [#Love, #Hate] with [#Love, #Fear] — keeps #Love, removes #Hate, adds #Fear
      await contracts.ETS.write.taggerModifyTags([taggingRecordId, [etsTagId1, etsTagId3], TaggingAction.REPLACE], {
        value: taggingFee,
        account: accounts.User2.account,
      });

      const record = await contracts.ETS.read.getTaggingRecordFromId([taggingRecordId]);
      assert.equal(record[0].length, 2, "Should have 2 tags after partial replacement");
    });

    it("should allow zero-fee REPLACE that only removes tags (subset)", async () => {
      const { taggingRecordId } = await createFreshRecord();

      // Replace [#Love, #Hate] with [#Love] — only removing #Hate, no new tags
      await contracts.ETS.write.taggerModifyTags([taggingRecordId, [etsTagId1], TaggingAction.REPLACE], {
        value: 0n,
        account: accounts.User2.account,
      });

      const record = await contracts.ETS.read.getTaggingRecordFromId([taggingRecordId]);
      assert.equal(record[0].length, 1, "Should have 1 tag after subset replacement");

      const tagIdSet = new Set(record[0].map((id: bigint) => id));
      assert.ok(tagIdSet.has(etsTagId1), "Should still contain #Love tag");
    });

    it("should revert when REPLACE with only removals sends non-zero msg.value", async () => {
      const { taggingRecordId } = await createFreshRecord();

      await expectRevert(
        () =>
          contracts.ETS.write.taggerModifyTags([taggingRecordId, [etsTagId1], TaggingAction.REPLACE], {
            value: taggingFee,
            account: accounts.User2.account,
          }),
        "WrongFeeSupplied",
      );
    });
  });

  describe("REMOVE action", () => {
    it("should allow tagger to remove tags from own record (no fee)", async () => {
      const { taggingRecordId } = await createFreshRecord();

      await contracts.ETS.write.taggerModifyTags([taggingRecordId, [etsTagId1], TaggingAction.REMOVE], {
        value: 0n,
        account: accounts.User2.account,
      });

      const record = await contracts.ETS.read.getTaggingRecordFromId([taggingRecordId]);
      assert.equal(record[0].length, 1, "Should have 1 tag after removal");
    });

    it("should revert when REMOVE sends non-zero msg.value", async () => {
      const { taggingRecordId } = await createFreshRecord();

      await expectRevert(
        () =>
          contracts.ETS.write.taggerModifyTags([taggingRecordId, [etsTagId1], TaggingAction.REMOVE], {
            value: taggingFee,
            account: accounts.User2.account,
          }),
        "WrongFeeSupplied",
      );
    });

    it("should be no-op when removing tags not in record", async () => {
      const { taggingRecordId } = await createFreshRecord();

      await contracts.ETS.write.taggerModifyTags([taggingRecordId, [etsTagId3], TaggingAction.REMOVE], {
        value: 0n,
        account: accounts.User2.account,
      });

      const record = await contracts.ETS.read.getTaggingRecordFromId([taggingRecordId]);
      assert.equal(record[0].length, 2, "Tag count should remain 2");
    });
  });

  describe("Access control", () => {
    it("should reject non-tagger (CallerNotRecordTagger)", async () => {
      const { taggingRecordId } = await createFreshRecord();

      await expectRevert(
        () =>
          contracts.ETS.write.taggerModifyTags([taggingRecordId, [etsTagId3], TaggingAction.APPEND], {
            value: taggingFee,
            account: accounts.User3.account,
          }),
        "CallerNotRecordTagger",
      );
    });

    it("should reject non-existent tagging record (TaggingRecordNotFound)", async () => {
      const fakeRecordId = 999999999n;

      await expectRevert(
        () =>
          contracts.ETS.write.taggerModifyTags([fakeRecordId, [etsTagId1], TaggingAction.APPEND], {
            value: taggingFee,
            account: accounts.User2.account,
          }),
        "TaggingRecordNotFound",
      );
    });

    it("should reject empty tag array (NoTagsSupplied)", async () => {
      const { taggingRecordId } = await createFreshRecord();

      await expectRevert(
        () =>
          contracts.ETS.write.taggerModifyTags([taggingRecordId, [], TaggingAction.APPEND], {
            value: 0n,
            account: accounts.User2.account,
          }),
        "NoTagsSupplied",
      );
    });

    it("should reject non-existent tag ID (InvalidTagId)", async () => {
      const { taggingRecordId } = await createFreshRecord();
      const fakeTagId = 999999999n;

      await expectRevert(
        () =>
          contracts.ETS.write.taggerModifyTags([taggingRecordId, [fakeTagId], TaggingAction.APPEND], {
            value: taggingFee,
            account: accounts.User2.account,
          }),
        "InvalidTagId",
      );
    });

    it("should reject wrong fee amount (WrongFeeSupplied)", async () => {
      const { taggingRecordId } = await createFreshRecord();

      await expectRevert(
        () =>
          contracts.ETS.write.taggerModifyTags([taggingRecordId, [etsTagId3], TaggingAction.APPEND], {
            value: taggingFee * 2n,
            account: accounts.User2.account,
          }),
        "WrongFeeSupplied",
      );
    });
  });

  describe("Fee accrual", () => {
    it("should accrue fees to treasury on APPEND", async () => {
      const { taggingRecordId } = await createFreshRecord();
      const treasury = accounts.ETSPlatform.account.address;

      const accruedBefore = await contracts.ETS.read.accrued([treasury]);

      await contracts.ETS.write.taggerModifyTags([taggingRecordId, [etsTagId3], TaggingAction.APPEND], {
        value: taggingFee,
        account: accounts.User2.account,
      });

      const accruedAfter = await contracts.ETS.read.accrued([treasury]);
      assert.equal(accruedAfter - accruedBefore, taggingFee, "Treasury should accrue exactly one tagging fee");
    });

    it("should accrue fees to treasury on REPLACE with new tags", async () => {
      const { taggingRecordId } = await createFreshRecord();
      const treasury = accounts.ETSPlatform.account.address;

      const accruedBefore = await contracts.ETS.read.accrued([treasury]);

      // Replace [#Love, #Hate] with [#Love, #Fear] — 1 new tag
      await contracts.ETS.write.taggerModifyTags([taggingRecordId, [etsTagId1, etsTagId3], TaggingAction.REPLACE], {
        value: taggingFee,
        account: accounts.User2.account,
      });

      const accruedAfter = await contracts.ETS.read.accrued([treasury]);
      assert.equal(accruedAfter - accruedBefore, taggingFee, "Treasury should accrue fee for 1 new tag");
    });
  });

  describe("Tag usage counter", () => {
    it("should increment tagAppliedInTaggingRecord on APPEND", async () => {
      const { taggingRecordId } = await createFreshRecord();

      const counterBefore = await contracts.ETS.read.getTagAppliedInTaggingRecord([etsTagId3]);

      await contracts.ETS.write.taggerModifyTags([taggingRecordId, [etsTagId3], TaggingAction.APPEND], {
        value: taggingFee,
        account: accounts.User2.account,
      });

      const counterAfter = await contracts.ETS.read.getTagAppliedInTaggingRecord([etsTagId3]);
      assert.equal(counterAfter - counterBefore, 1n, "Counter should increment by 1");
    });

    it("should not decrement tagAppliedInTaggingRecord on REMOVE (append-only by design)", async () => {
      const { taggingRecordId } = await createFreshRecord();

      const counterBefore = await contracts.ETS.read.getTagAppliedInTaggingRecord([etsTagId1]);

      await contracts.ETS.write.taggerModifyTags([taggingRecordId, [etsTagId1], TaggingAction.REMOVE], {
        value: 0n,
        account: accounts.User2.account,
      });

      const counterAfter = await contracts.ETS.read.getTagAppliedInTaggingRecord([etsTagId1]);
      assert.equal(counterAfter, counterBefore, "Counter should remain unchanged after removal");
    });
  });

  describe("Event emission", () => {
    it("should emit TaggerSelfModified for APPEND", async () => {
      const { taggingRecordId } = await createFreshRecord();

      const hash = await contracts.ETS.write.taggerModifyTags([taggingRecordId, [etsTagId3], TaggingAction.APPEND], {
        value: taggingFee,
        account: accounts.User2.account,
      });

      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      const logs = parseEventLogs({ abi: contracts.ETS.abi, logs: receipt.logs });

      const selfModEvent = logs.find((log: any) => log.eventName === "TaggerSelfModified");
      assert.ok(selfModEvent, "TaggerSelfModified event should be emitted");

      const args = (selfModEvent as any).args;
      assert.equal(args.taggingRecordId, taggingRecordId, "Event taggingRecordId should match");
      assert.equal(
        args.tagger.toLowerCase(),
        accounts.User2.account.address.toLowerCase(),
        "Event tagger should match",
      );
      assert.equal(args.action, TaggingAction.APPEND, "Event action should be APPEND (0)");
    });

    it("should emit TaggerSelfModified for REPLACE", async () => {
      const { taggingRecordId } = await createFreshRecord();

      const hash = await contracts.ETS.write.taggerModifyTags(
        [taggingRecordId, [etsTagId3, userTagId1], TaggingAction.REPLACE],
        { value: taggingFee * 2n, account: accounts.User2.account },
      );

      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      const logs = parseEventLogs({ abi: contracts.ETS.abi, logs: receipt.logs });

      const selfModEvent = logs.find((log: any) => log.eventName === "TaggerSelfModified");
      assert.ok(selfModEvent, "TaggerSelfModified event should be emitted for REPLACE");
      assert.equal((selfModEvent as any).args.action, TaggingAction.REPLACE, "Event action should be REPLACE (1)");
    });

    it("should emit TaggerSelfModified for REMOVE", async () => {
      const { taggingRecordId } = await createFreshRecord();

      const hash = await contracts.ETS.write.taggerModifyTags([taggingRecordId, [etsTagId1], TaggingAction.REMOVE], {
        value: 0n,
        account: accounts.User2.account,
      });

      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      const logs = parseEventLogs({ abi: contracts.ETS.abi, logs: receipt.logs });

      const selfModEvent = logs.find((log: any) => log.eventName === "TaggerSelfModified");
      assert.ok(selfModEvent, "TaggerSelfModified event should be emitted for REMOVE");
      assert.equal((selfModEvent as any).args.action, TaggingAction.REMOVE, "Event action should be REMOVE (2)");
    });

    it("should NOT emit TaggerSelfModified for no-op APPEND (all duplicates)", async () => {
      const { taggingRecordId } = await createFreshRecord();

      const hash = await contracts.ETS.write.taggerModifyTags([taggingRecordId, [etsTagId1], TaggingAction.APPEND], {
        value: 0n,
        account: accounts.User2.account,
      });

      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      const logs = parseEventLogs({ abi: contracts.ETS.abi, logs: receipt.logs });

      const selfModEvent = logs.find((log: any) => log.eventName === "TaggerSelfModified");
      assert.equal(selfModEvent, undefined, "TaggerSelfModified should NOT be emitted for no-op");
    });

    it("should NOT emit TaggerSelfModified for no-op REMOVE (tags not in record)", async () => {
      const { taggingRecordId } = await createFreshRecord();

      const hash = await contracts.ETS.write.taggerModifyTags([taggingRecordId, [etsTagId3], TaggingAction.REMOVE], {
        value: 0n,
        account: accounts.User2.account,
      });

      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      const logs = parseEventLogs({ abi: contracts.ETS.abi, logs: receipt.logs });

      const selfModEvent = logs.find((log: any) => log.eventName === "TaggerSelfModified");
      assert.equal(selfModEvent, undefined, "TaggerSelfModified should NOT be emitted for no-op REMOVE");
    });
  });

  describe("Tagger sovereignty", () => {
    it("should work even when originating channel is paused", async () => {
      const { taggingRecordId } = await createFreshRecord();

      // Pause the channel
      await contracts.ETSChannel.write.pause({ account: accounts.ETSPlatform.account });

      // Tagger should still be able to modify their own record directly
      await contracts.ETS.write.taggerModifyTags([taggingRecordId, [etsTagId3], TaggingAction.APPEND], {
        value: taggingFee,
        account: accounts.User2.account,
      });

      const record = await contracts.ETS.read.getTaggingRecordFromId([taggingRecordId]);
      assert.equal(record[0].length, 3, "Should have 3 tags after append while channel paused");

      // Unpause for other tests
      await contracts.ETSChannel.write.unpause({ account: accounts.ETSPlatform.account });
    });

    it("should allow zero fee for REMOVE action", async () => {
      const { taggingRecordId } = await createFreshRecord();

      await contracts.ETS.write.taggerModifyTags([taggingRecordId, [etsTagId1], TaggingAction.REMOVE], {
        value: 0n,
        account: accounts.User2.account,
      });

      const record = await contracts.ETS.read.getTaggingRecordFromId([taggingRecordId]);
      assert.equal(record[0].length, 1, "Should have 1 tag after removal");
    });
  });
});
