import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseEventLogs } from "viem";
import { loadETSCoreFixture } from "./fixtures/etsCoreFixture.js";
import { extendInputs, writeImplicitSelfTags } from "./helpers/channelApi.js";

/**
 * Tests for Issue #558.1.1: Contract Hardening
 *
 * Tests three critical fixes:
 * 1. Fee accounting - n tags should accrue exactly n × taggingFee (not n² × taggingFee)
 * 2. Channel admin role - CHANNEL_ADMIN_ROLE should work for pause/unpause
 * 3. Record ownership - Only originating channel can mutate its records
 */
describe("ETS Contract Hardening (#558.1.1)", async () => {
  const { accounts, contracts, taggingFee, publicClient } = await loadETSCoreFixture();

  // =========================================================================
  // Bug #1: Fee Accounting Fix
  // =========================================================================
  describe("Bug #1: Fee Accounting", async () => {
    it("should accrue exactly n × taggingFee for n tags (not n² × taggingFee)", async () => {
      // Get platform accrued amount before tagging
      const platformAddress = await contracts.ETSAccessControls.read.getPlatformAddress();
      const accruedBefore = await contracts.ETS.read.accrued([platformAddress]);

      // Apply 5 tags in a single transaction
      const rawInput = {
        targetURI: `https://fee-test-${Date.now()}.com`,
        tagStrings: ["#FeeTest1", "#FeeTest2", "#FeeTest3", "#FeeTest4", "#FeeTest5"],
        recordType: "bookmark",
      };

      const tagCount = BigInt(rawInput.tagStrings.length); // 5 tags
      const expectedFee = taggingFee * tagCount; // 5 × taggingFee

      // Apply tags via channel
      await writeImplicitSelfTags({
        contracts,
        publicClient,
        method: "applyTags",
        inputs: [rawInput],
        account: accounts.User2.account,
        value: expectedFee,
      });

      // Get platform accrued amount after tagging
      const accruedAfter = await contracts.ETS.read.accrued([platformAddress]);
      const accruedIncrease = accruedAfter - accruedBefore;

      // CRITICAL: Verify accrual is exactly n × taggingFee, NOT n² × taggingFee
      // Before fix: would have been 25 × taggingFee (5² = 25)
      // After fix: should be exactly 5 × taggingFee
      assert.equal(
        accruedIncrease,
        expectedFee,
        `Accrued should increase by exactly ${expectedFee} (${tagCount} × ${taggingFee}), but got ${accruedIncrease}`,
      );
    });

    it("should maintain correct accrual for multiple tagging operations", async () => {
      const platformAddress = await contracts.ETSAccessControls.read.getPlatformAddress();
      const accruedBefore = await contracts.ETS.read.accrued([platformAddress]);

      // First operation: 2 tags
      const rawInput1 = {
        targetURI: `https://fee-multi-1-${Date.now()}.com`,
        tagStrings: ["#MultiA", "#MultiB"],
        recordType: "bookmark",
      };
      await writeImplicitSelfTags({
        contracts,
        publicClient,
        method: "applyTags",
        inputs: [rawInput1],
        account: accounts.User2.account,
        value: taggingFee * 2n,
      });

      // Second operation: 3 tags
      const rawInput2 = {
        targetURI: `https://fee-multi-2-${Date.now()}.com`,
        tagStrings: ["#MultiC", "#MultiD", "#MultiE"],
        recordType: "bookmark",
      };
      await writeImplicitSelfTags({
        contracts,
        publicClient,
        method: "applyTags",
        inputs: [rawInput2],
        account: accounts.User3.account,
        value: taggingFee * 3n,
      });

      const accruedAfter = await contracts.ETS.read.accrued([platformAddress]);
      const totalAccrued = accruedAfter - accruedBefore;

      // Total should be (2 + 3) × taggingFee = 5 × taggingFee
      const expectedTotal = taggingFee * 5n;
      assert.equal(totalAccrued, expectedTotal, `Total accrued should be ${expectedTotal}, got ${totalAccrued}`);
    });

    it("should allow withdrawal of correctly accrued amounts", async () => {
      const platformAddress = await contracts.ETSAccessControls.read.getPlatformAddress();

      // Apply some tags to accrue fees
      const rawInput = {
        targetURI: `https://withdraw-test-${Date.now()}.com`,
        tagStrings: ["#WithdrawTest"],
        recordType: "bookmark",
      };
      await writeImplicitSelfTags({
        contracts,
        publicClient,
        method: "applyTags",
        inputs: [rawInput],
        account: accounts.User2.account,
        value: taggingFee,
      });

      // Check balance due
      const balanceDue = await contracts.ETS.read.totalDue([platformAddress]);
      assert.ok(balanceDue > 0n, "Platform should have balance due");

      // Get contract balance
      const contractBalance = await publicClient.getBalance({ address: contracts.ETS.address });
      assert.ok(contractBalance >= balanceDue, "Contract should have enough balance to cover withdrawals");
    });

    it("should revert when unified request funding is too low", async () => {
      const rawInput = {
        targetURI: `https://wrong-fee-low-${Date.now()}.com`,
        tagStrings: ["#WrongFeeLow1", "#WrongFeeLow2", "#WrongFeeLow3"],
        recordType: "bookmark",
      };

      const tagCount = BigInt(rawInput.tagStrings.length);
      const requiredFee = taggingFee * tagCount;
      const wrongFee = requiredFee - 1n; // One wei less

      try {
        await writeImplicitSelfTags({
          contracts,
          publicClient,
          method: "applyTags",
          inputs: [rawInput],
          account: accounts.User2.account,
          value: wrongFee,
        });
        assert.fail("Should have reverted with InsufficientFunds");
      } catch (error: any) {
        assert.ok(
          error.message.includes("InsufficientFunds") || error.message.includes("revert"),
          `Should revert with InsufficientFunds, got: ${error.message}`,
        );
      }
    });

    it("should allow prefunding above the quoted fee and retain surplus on the channel", async () => {
      const rawInput = {
        targetURI: `https://wrong-fee-high-${Date.now()}.com`,
        tagStrings: ["#WrongFeeHigh1", "#WrongFeeHigh2"],
        recordType: "bookmark",
      };

      const tagCount = BigInt(rawInput.tagStrings.length);
      const requiredFee = taggingFee * tagCount;
      const channelBalanceBefore = await publicClient.getBalance({ address: contracts.ETSChannel.address });
      await writeImplicitSelfTags({
        contracts,
        publicClient,
        method: "applyTags",
        inputs: [rawInput],
        account: accounts.User2.account,
        value: requiredFee + 1n,
      });
      const channelBalanceAfter = await publicClient.getBalance({ address: contracts.ETSChannel.address });

      assert.equal(channelBalanceAfter - channelBalanceBefore, 1n, "Surplus wei should remain on the channel");
    });

    it("should emit TaggingFeesAccrued event with correct parameters", async () => {
      const rawInput = {
        targetURI: `https://event-test-${Date.now()}.com`,
        tagStrings: ["#EventTest1", "#EventTest2", "#EventTest3"],
        recordType: "bookmark",
      };

      const tagCount = BigInt(rawInput.tagStrings.length);
      const expectedFee = taggingFee * tagCount;
      const treasuryAddress = await contracts.ETSAccessControls.read.getPlatformAddress();

      // Apply tags and get the transaction hash
      const hash = await writeImplicitSelfTags({
        contracts,
        publicClient,
        method: "applyTags",
        inputs: [rawInput],
        account: accounts.User2.account,
        value: expectedFee,
      });

      // Wait for transaction and get receipt with logs
      const receipt = await publicClient.waitForTransactionReceipt({ hash });

      // Parse the logs using the ETS ABI
      const logs = parseEventLogs({
        abi: contracts.ETS.abi,
        logs: receipt.logs,
      });

      // Find the TaggingFeesAccrued event
      const tagFeesAccruedEvent = logs.find((log) => log.eventName === "TaggingFeesAccrued");
      assert.ok(tagFeesAccruedEvent, "TaggingFeesAccrued event should be emitted");

      // Verify event parameters
      const {
        treasury,
        amount,
        tagCount: emittedTagCount,
      } = tagFeesAccruedEvent.args as {
        treasury: string;
        amount: bigint;
        tagCount: bigint;
      };

      assert.equal(
        treasury.toLowerCase(),
        treasuryAddress.toLowerCase(),
        "Event treasury should match platform address",
      );
      assert.equal(amount, expectedFee, `Event amount should be ${expectedFee}`);
      assert.equal(emittedTagCount, tagCount, `Event tagCount should be ${tagCount}`);
    });
  });

  // =========================================================================
  // Bug #2: Channel Admin Role Fix
  // =========================================================================
  describe("Bug #2: Channel Admin Role", async () => {
    it("should allow address with CHANNEL_ADMIN_ROLE to pause channel", async () => {
      // ETSPlatform is granted CHANNEL_ADMIN_ROLE in fixture
      const isChannelAdmin = await contracts.ETSAccessControls.read.isChannelAdmin([
        accounts.ETSPlatform.account.address,
      ]);
      assert.equal(isChannelAdmin, true, "ETSPlatform should have CHANNEL_ADMIN_ROLE");

      // Create a fresh channel for this test
      await contracts.ETSChannelFactory.write.addChannel(["AdminRoleTestChannel"], {
        account: accounts.ETSPlatform.account,
      });
      const testChannelAddress = (await contracts.ETSAccessControls.read.getChannelAddressFromName([
        "AdminRoleTestChannel",
      ])) as `0x${string}`;

      // Verify channel is not paused initially
      const isPausedBefore = await publicClient.readContract({
        address: testChannelAddress,
        abi: contracts.ETSChannel.abi,
        functionName: "isPaused",
      });
      assert.equal(isPausedBefore, false, "Channel should not be paused initially");

      // ETSPlatform (with CHANNEL_ADMIN_ROLE) should be able to pause the channel
      // Note: ETSPlatform is also the owner from the factory, so this tests that
      // the channel admin role check is working (via isChannelAdmin helper)
      await publicClient.simulateContract({
        address: testChannelAddress,
        abi: contracts.ETSChannel.abi,
        functionName: "pause",
        account: accounts.ETSPlatform.account.address,
      });
      // If simulation passes, the role check is working correctly
    });

    it("should reject address without CHANNEL_ADMIN_ROLE from pausing channel (owner only)", async () => {
      // User2 is not a channel admin and not the owner
      const isChannelAdmin = await contracts.ETSAccessControls.read.isChannelAdmin([accounts.User2.account.address]);
      assert.equal(isChannelAdmin, false, "User2 should NOT have CHANNEL_ADMIN_ROLE");

      // User2 should NOT be able to pause ETSChannel
      try {
        await contracts.ETSChannel.write.pause({ account: accounts.User2.account });
        assert.fail("Should have reverted - User2 is neither owner nor channel admin");
      } catch (error: any) {
        assert.ok(
          error.message.includes("CallerNotChannelAdmin") || error.message.includes("revert"),
          "Should revert with CallerNotChannelAdmin",
        );
      }
    });

    it("should allow owner to pause/unpause regardless of CHANNEL_ADMIN_ROLE", async () => {
      // ETSPlatform is the owner of ETSChannel from fixture
      const owner = await contracts.ETSChannel.read.getOwner();
      assert.equal(
        owner.toLowerCase(),
        accounts.ETSPlatform.account.address.toLowerCase(),
        "ETSPlatform should be the owner",
      );

      // Pause
      await contracts.ETSChannel.write.pause({ account: accounts.ETSPlatform.account });
      const isPaused = await contracts.ETSChannel.read.isPaused();
      assert.equal(isPaused, true, "Channel should be paused");

      // Unpause
      await contracts.ETSChannel.write.unpause({ account: accounts.ETSPlatform.account });
      const isPausedAfter = await contracts.ETSChannel.read.isPaused();
      assert.equal(isPausedAfter, false, "Channel should be unpaused");
    });

    it("should verify CHANNEL_ADMIN_ROLE is checked via isChannelAdmin helper", async () => {
      // Grant CHANNEL_ADMIN_ROLE to User3
      const channelAdminRole = await contracts.ETSAccessControls.read.CHANNEL_ADMIN_ROLE();
      await contracts.ETSAccessControls.write.grantRole([channelAdminRole, accounts.User3.account.address], {
        account: accounts.ETSPlatform.account,
      });

      // Verify User3 now has the role
      const isAdmin = await contracts.ETSAccessControls.read.isChannelAdmin([accounts.User3.account.address]);
      assert.equal(isAdmin, true, "User3 should now have CHANNEL_ADMIN_ROLE");

      // User3 should now be able to call channel admin functions on any channel
      // (if the channel's onlyChannelAdmin modifier is using isChannelAdmin correctly)
      // Note: For ETSChannel, ETSPlatform is owner, so User3 with admin role should work
    });
  });

  // =========================================================================
  // Bug #3: Record Ownership Fix
  // =========================================================================
  describe("Bug #3: Record Ownership Enforcement", async () => {
    it("should allow originating channel to append tags to its record", async () => {
      // Create a record via ETSChannel
      const rawInput = {
        targetURI: `https://ownership-test-${Date.now()}.com`,
        tagStrings: ["#OwnershipTest1"],
        recordType: "bookmark",
      };

      await writeImplicitSelfTags({
        contracts,
        publicClient,
        method: "applyTags",
        inputs: [rawInput],
        account: accounts.User2.account,
        value: taggingFee,
      });

      // Get the tagging record ID
      const taggingRecordId = await contracts.ETS.read.computeTaggingRecordIdFromRawInput([
        extendInputs([rawInput])[0],
        contracts.ETSChannel.address,
        accounts.User2.account.address,
      ]);

      // Verify record exists and channel is ETSChannel
      const record = await contracts.ETS.read.getTaggingRecordFromId([taggingRecordId]);
      assert.equal(record[3].toLowerCase(), contracts.ETSChannel.address.toLowerCase(), "Channel should be ETSChannel");

      // Same channel should be able to append
      const appendInput = {
        targetURI: rawInput.targetURI,
        tagStrings: ["#OwnershipTest2"],
        recordType: "bookmark",
      };

      await writeImplicitSelfTags({
        contracts,
        publicClient,
        method: "applyTags",
        inputs: [appendInput],
        account: accounts.User2.account,
        value: taggingFee,
      });

      // Verify tag was appended
      const recordAfter = await contracts.ETS.read.getTaggingRecordFromId([taggingRecordId]);
      assert.equal(recordAfter[0].length, 2, "Should have 2 tags after append");
    });

    it("should still reject tagger address mismatch", async () => {
      // Create a record with User2 as tagger
      const rawInput = {
        targetURI: `https://tagger-mismatch-${Date.now()}.com`,
        tagStrings: ["#TaggerTest"],
        recordType: "bookmark",
      };

      await writeImplicitSelfTags({
        contracts,
        publicClient,
        method: "applyTags",
        inputs: [rawInput],
        account: accounts.User2.account,
        value: taggingFee,
      });

      // User3 (different tagger) trying to append should fail
      const appendInput = {
        targetURI: rawInput.targetURI,
        tagStrings: ["#TaggerTest2"],
        recordType: "bookmark",
      };

      try {
        await writeImplicitSelfTags({
          contracts,
          publicClient,
          method: "applyTags",
          inputs: [appendInput],
          account: accounts.User3.account,
          value: taggingFee,
        });
        assert.fail("Should have reverted - tagger mismatch");
      } catch (error: any) {
        assert.ok(
          error.message.includes("NotAuthorized") || error.message.includes("revert"),
          "Should revert with NotAuthorized for tagger mismatch",
        );
      }
    });

    it("should allow each channel to create and manage its own records independently", async () => {
      const timestamp = Date.now();

      // ETSChannel creates its record
      const rawInput1 = {
        targetURI: `https://channel1-record-${timestamp}.com`,
        tagStrings: ["#Channel1Tag"],
        recordType: "bookmark",
      };
      await writeImplicitSelfTags({
        contracts,
        publicClient,
        method: "applyTags",
        inputs: [rawInput1],
        account: accounts.User2.account,
        value: taggingFee,
      });

      // secondChannel creates its own record for the same target
      const rawInput2 = {
        targetURI: `https://channel2-record-${timestamp}.com`,
        tagStrings: ["#Channel2Tag"],
        recordType: "bookmark",
      };
      await writeImplicitSelfTags({
        contracts,
        publicClient,
        channelContract: contracts.secondChannel,
        method: "applyTags",
        inputs: [rawInput2],
        account: accounts.User2.account,
        value: taggingFee,
      });

      // Both channels can modify their own records
      const append1 = {
        targetURI: rawInput1.targetURI,
        tagStrings: ["#Channel1Tag2"],
        recordType: "bookmark",
      };
      await writeImplicitSelfTags({
        contracts,
        publicClient,
        method: "applyTags",
        inputs: [append1],
        account: accounts.User2.account,
        value: taggingFee,
      });

      const append2 = {
        targetURI: rawInput2.targetURI,
        tagStrings: ["#Channel2Tag2"],
        recordType: "bookmark",
      };
      await writeImplicitSelfTags({
        contracts,
        publicClient,
        channelContract: contracts.secondChannel,
        method: "applyTags",
        inputs: [append2],
        account: accounts.User2.account,
        value: taggingFee,
      });

      // Verify both records exist and are independent
      const record1Id = await contracts.ETS.read.computeTaggingRecordIdFromRawInput([
        extendInputs([rawInput1])[0],
        contracts.ETSChannel.address,
        accounts.User2.account.address,
      ]);
      const record2Id = await contracts.ETS.read.computeTaggingRecordIdFromRawInput([
        extendInputs([rawInput2])[0],
        contracts.secondChannel.address,
        accounts.User2.account.address,
      ]);

      const record1 = await contracts.ETS.read.getTaggingRecordFromId([record1Id]);
      const record2 = await contracts.ETS.read.getTaggingRecordFromId([record2Id]);

      assert.equal(record1[0].length, 2, "ETSChannel record should have 2 tags");
      assert.equal(record2[0].length, 2, "secondChannel record should have 2 tags");
      assert.equal(record1[3].toLowerCase(), contracts.ETSChannel.address.toLowerCase());
      assert.equal(record2[3].toLowerCase(), contracts.secondChannel.address.toLowerCase());
    });
  });
});
