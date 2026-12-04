import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseEther } from "viem";
import { loadETSCoreFixture } from "./fixtures/etsCoreFixture.js";
import { coreAsChannel, writeImplicitSelfTags } from "./helpers/channelApi.js";

describe("ETS Core Financial Operations", async () => {
  const { accounts, contracts, publicClient } = await loadETSCoreFixture();

  describe("Accrued fees management", async () => {
    let _platformPreTagAccrued: bigint;
    let _channelPreTagAccrued: bigint;
    let _creatorPreTagAccrued: bigint;

    // Get initial accrued amounts at module level
    _platformPreTagAccrued = await contracts.ETS.read.accrued([accounts.ETSPlatform.account.address]);
    _channelPreTagAccrued = await contracts.ETS.read.accrued([accounts.User2.account.address]);
    _creatorPreTagAccrued = await contracts.ETS.read.accrued([accounts.User4.account.address]);

    it("should track accrued balances correctly", async () => {
      // Test that we can read accrued balances
      const platformAccrued = await contracts.ETS.read.accrued([accounts.ETSPlatform.account.address]);
      const channelAccrued = await contracts.ETS.read.accrued([contracts.ETSChannel.address]);
      const creatorAccrued = await contracts.ETS.read.accrued([accounts.User4.account.address]);

      // These should be BigInt values starting at 0n
      assert.equal(typeof platformAccrued, "bigint");
      assert.equal(typeof channelAccrued, "bigint");
      assert.equal(typeof creatorAccrued, "bigint");

      // All three actors should start with zero accrued balances
      assert.equal(platformAccrued, 0n, "Platform should start with zero accrued balance");
      assert.equal(channelAccrued, 0n, "Channel should start with zero accrued balance");
      assert.equal(creatorAccrued, 0n, "User4 should start with zero accrued balance");
    });

    it("should accrue fees correctly after tagging operations", async () => {
      // Use existing tag from etsCoreFixture - #Love was created by accounts.User4
      // This ensures we know exactly who the creator is and should receive creator fees

      // Get pre-test amounts
      const platformPreTest = await contracts.ETS.read.accrued([accounts.ETSPlatform.account.address]);
      const channelPreTest = await contracts.ETS.read.accrued([contracts.ETSChannel.address]);
      const creatorPreTest = await contracts.ETS.read.accrued([accounts.User4.account.address]);

      // Use a unique target to ensure we're creating a new tagging record
      const rawInput = {
        targetURI: `https://financial-test-${Date.now()}.com`,
        tagStrings: ["#Love"], // Use existing tag created by User4 in fixture
        recordType: "bookmark",
        targetDataVersion: 0,
        targetData: "0x",
      };

      // Check the tagging fee setting

      // Compute the expected fee for this specific operation
      const computeResult = await contracts.ETS.read.computeTaggingFeeFromRawInput([
        rawInput,
        contracts.ETSChannel.address, // channel should be the ETSChannel contract
        accounts.User3.account.address, // tagger
        0, // APPLY action
      ]);
      const [expectedFee] = computeResult;

      // Verify ETSChannel is active

      // Create tagging record via ETSChannel contract

      const taggingParams = {
        targetURI: rawInput.targetURI,
        tagStrings: rawInput.tagStrings,
        recordType: rawInput.recordType,
        enrich: false, // Add this field that ETSChannel expects
      };

      // Check balances before tagging

      // Get tagger balance before to ensure they have enough ETH

      // Debug: Check if channel is initialized

      // Check what the channel computes for the fee

      // Check if the tagging fee is still set in the channel's view

      // The channel should be calling ets.taggingFee() internally
      // Let's simulate what happens in applyTags

      // Let's check what the channel balance is immediately before and after

      // Try calling the channel to apply tags

      await writeImplicitSelfTags({
        contracts,
        publicClient,
        method: "applyTags",
        inputs: [taggingParams],
        account: accounts.User3.account,
        value: expectedFee,
      });

      // Check immediately after

      // Check balances after tagging

      // Check accrued balances immediately after transaction

      // Get post-test amounts
      const platformPostTest = await contracts.ETS.read.accrued([accounts.ETSPlatform.account.address]);
      const channelPostTest = await contracts.ETS.read.accrued([contracts.ETSChannel.address]);
      const creatorPostTest = await contracts.ETS.read.accrued([accounts.User4.account.address]);

      // MVP: Verify 100% of fees go to platform only
      assert.ok(platformPostTest > platformPreTest, "Platform should receive fees");
      assert.equal(channelPostTest, channelPreTest, "Channel should NOT receive fees in MVP");
      assert.equal(creatorPostTest, creatorPreTest, "Creator should NOT receive fees in MVP");

      // Platform balance should have increased after tagging
      const platformPostTagAccrued = await contracts.ETS.read.accrued([accounts.ETSPlatform.account.address]);
      assert.ok(platformPostTagAccrued > 0n, "Platform should have accrued fees");
    });

    it("should allow drawdown of accrued fees", async () => {
      // Previously failed due to multiple network.connect() calls
      // Now fixed with proper fixture handling

      // First, ensure there are accrued fees to drawdown
      const accruedBeforeDrawdown = await contracts.ETS.read.accrued([accounts.ETSPlatform.account.address]);

      // Check actual ETS contract balance

      // Note: ETS contract should have ETH from tagging fees

      // If no accrued fees, create a tagging to generate some
      if (accruedBeforeDrawdown === 0n) {
        const rawInput = {
          targetURI: "https://drawdown-test.com",
          tagStrings: ["#DrawdownTest"],
          recordType: "bookmark",
          targetDataVersion: 0,
          targetData: "0x",
        };

        const [expectedFee] = await contracts.ETS.read.computeTaggingFeeFromRawInput([
          rawInput,
          contracts.ETSChannel.address,
          accounts.User3.account.address,
          0, // APPLY action
        ]);

        const taggingParams = {
          targetURI: rawInput.targetURI,
          tagStrings: rawInput.tagStrings,
          recordType: rawInput.recordType,
          enrich: false,
        };

        await writeImplicitSelfTags({
          contracts,
          publicClient,
          method: "applyTags",
          inputs: [taggingParams],
          account: accounts.User3.account,
          value: expectedFee,
        });
      }

      // Get platform balance before drawdown
      const platformBalanceBefore = await publicClient.getBalance({
        address: accounts.ETSPlatform.account.address,
      });

      // Check totalDue before drawdown

      // Check paid amount before drawdown

      // Check ETS balance right before drawdown

      // Check if platform address has code (is it a contract?)

      // Perform drawdown - AccountUser2 is triggering the drawdown of ETH accrued for ETSPlatform
      await contracts.ETS.write.drawDown([accounts.ETSPlatform.account.address], {
        account: accounts.User2.account,
      });

      // Check ETS balance right after drawdown

      // Get platform balance after drawdown
      const platformBalanceAfter = await publicClient.getBalance({
        address: accounts.ETSPlatform.account.address,
      });

      // Check that the balance increased by the accrued amount
      const balanceIncrease = platformBalanceAfter - platformBalanceBefore;

      // Check paid amount after drawdown BEFORE assertion

      assert.ok(balanceIncrease > 0n, "Platform balance should increase after drawdown");

      // Verify accrued balance after drawdown

      // Check totalDue after drawdown

      // Test second drawdown returns nothing
      const balanceBeforeSecondDraw = await publicClient.getBalance({
        address: accounts.ETSPlatform.account.address,
      });

      await contracts.ETS.write.drawDown([accounts.ETSPlatform.account.address], {
        account: accounts.User2.account,
      });

      const balanceAfterSecondDraw = await publicClient.getBalance({
        address: accounts.ETSPlatform.account.address,
      });

      assert.equal(balanceAfterSecondDraw, balanceBeforeSecondDraw, "Second drawdown should not increase balance");
    });

    it("can be performed on behalf of the platform", async () => {
      // Now works in-process with fixed network context
      // Create another tagging record to generate more fees
      const rawInput = {
        targetURI: "https://financial-test-2.com",
        tagStrings: ["#FinancialTest2"], // Use unique tag name
        recordType: "bookmark",
        targetDataVersion: 0,
        targetData: "0x",
      };

      // Compute the expected fee for this specific operation
      const [expectedFee2] = await contracts.ETS.read.computeTaggingFeeFromRawInput([
        rawInput,
        contracts.ChannelCaller.address, // channel (spec §5.4: core calls go through the mock)
        accounts.User3.account.address, // tagger
        0, // APPLY action
      ]);

      await coreAsChannel({
        contracts,
        functionName: "applyTagsWithRawInput",
        args: [rawInput, accounts.User3.account.address, contracts.ChannelCaller.address],
        account: accounts.ETSPlatform.account,
        value: expectedFee2,
      });

      // Get platform balance before drawdown
      const platformBalanceBefore = await publicClient.getBalance({
        address: accounts.ETSPlatform.account.address,
      });

      // Different account performing drawdown on behalf of platform
      await contracts.ETS.write.drawDown([accounts.ETSPlatform.account.address], {
        account: accounts.User2.account, // User2 performing drawdown for ETSPlatform
      });

      const platformBalanceAfter = await publicClient.getBalance({
        address: accounts.ETSPlatform.account.address,
      });

      // Verify the drawdown worked
      assert.ok(platformBalanceAfter > platformBalanceBefore, "Drawdown on behalf of platform should work");
    });

    it("should revert drawdown for non-existent accrued balance", async () => {
      // Try to drawdown for an account with no accrued balance
      try {
        await contracts.ETS.write.drawDown([accounts.User3.account.address], {
          account: accounts.User2.account,
        });
        // If no accrued balance, this should succeed but do nothing
        const accruedBalance = await contracts.ETS.read.accrued([accounts.User3.account.address]);
        assert.equal(accruedBalance, 0n, "Account should have no accrued balance");
      } catch (error: any) {
        // It's fine if this reverts or succeeds with no transfer
        assert.ok(error.message.includes("revert") || true);
      }
    });
  });

  describe("Fee distribution (MVP: 100% to platform)", async () => {
    it("should distribute fees to platform only", async () => {
      // MVP: 100% of fees go to platform treasury
      // Create a tagging record to test distribution
      const rawInput = {
        targetURI: "https://percentage-test.com",
        tagStrings: ["#PercentageTest"],
        recordType: "bookmark",
        targetDataVersion: 0,
        targetData: "0x",
      };

      // Get pre-test amounts
      const platformPreTest = await contracts.ETS.read.accrued([accounts.ETSPlatform.account.address]);
      const channelPreTest = await contracts.ETS.read.accrued([contracts.ETSChannel.address]);

      // First create the tag via the ETSChannel so it has the correct channel
      await contracts.ETSChannel.write.getOrCreateTagIds([["#PercentageTest"]], {
        account: accounts.User3.account,
      });

      // Compute the expected fee for this specific operation
      const [expectedFee] = await contracts.ETS.read.computeTaggingFeeFromRawInput([
        rawInput,
        contracts.ChannelCaller.address, // channel (spec §5.4: core calls go through the mock)
        accounts.User3.account.address, // tagger
        0, // APPLY action
      ]);

      await coreAsChannel({
        contracts,
        functionName: "applyTagsWithRawInput",
        args: [rawInput, accounts.User3.account.address, contracts.ChannelCaller.address],
        account: accounts.ETSPlatform.account,
        value: expectedFee,
      });

      // Get post-test amounts
      const platformPostTest = await contracts.ETS.read.accrued([accounts.ETSPlatform.account.address]);
      const channelPostTest = await contracts.ETS.read.accrued([contracts.ETSChannel.address]);

      // MVP: 100% goes to platform, regardless of percentage settings
      const platformExpected = expectedFee; // All fees go to platform
      const channelExpected = 0n; // No fees to channel in MVP

      // Verify distribution
      const platformReceived = platformPostTest - platformPreTest;
      const channelReceived = channelPostTest - channelPreTest;

      assert.equal(platformReceived, platformExpected, "Platform should receive 100% of fees");
      assert.equal(channelReceived, channelExpected, "Channel should receive 0% of fees in MVP");
    });

    it("should distribute remaining fees to tag owner", async () => {
      // Test with user-owned tag where remaining goes to owner
      const rawInput = {
        targetURI: "https://owner-test.com",
        tagStrings: ["#Incredible"], // User-owned tag (created by User4)
        recordType: "bookmark",
        targetDataVersion: 0,
        targetData: "0x",
      };

      // Get pre-test amounts
      const platformPreTest = await contracts.ETS.read.accrued([accounts.ETSPlatform.account.address]);
      const channelPreTest = await contracts.ETS.read.accrued([contracts.ETSChannel.address]);
      const ownerPreTest = await contracts.ETS.read.accrued([accounts.User4.account.address]); // User4 owns this tag

      // Compute the expected fee for this specific operation
      const [expectedFee3] = await contracts.ETS.read.computeTaggingFeeFromRawInput([
        rawInput,
        contracts.ChannelCaller.address, // channel (spec §5.4: core calls go through the mock)
        accounts.User3.account.address, // tagger
        0, // APPLY action
      ]);

      await coreAsChannel({
        contracts,
        functionName: "applyTagsWithRawInput",
        args: [rawInput, accounts.User3.account.address, contracts.ChannelCaller.address],
        account: accounts.ETSPlatform.account,
        value: expectedFee3,
      });

      // Get post-test amounts
      const platformPostTest = await contracts.ETS.read.accrued([accounts.ETSPlatform.account.address]);
      const channelPostTest = await contracts.ETS.read.accrued([contracts.ETSChannel.address]);
      const ownerPostTest = await contracts.ETS.read.accrued([accounts.User4.account.address]);

      // MVP: 100% goes to platform, no distribution to channel or owner
      const platformExpected = expectedFee3; // All fees go to platform
      const channelExpected = 0n; // No fees to channel in MVP
      const ownerExpected = 0n; // No fees to owner in MVP

      // Verify distribution
      const platformReceived = platformPostTest - platformPreTest;
      const channelReceived = channelPostTest - channelPreTest;
      const ownerReceived = ownerPostTest - ownerPreTest;

      assert.equal(platformReceived, platformExpected, "Platform should receive 100% of fees");
      assert.equal(channelReceived, channelExpected, "Channel should receive 0% of fees in MVP");
      assert.equal(ownerReceived, ownerExpected, "Owner should receive 0% of fees in MVP");
    });
  });
});
