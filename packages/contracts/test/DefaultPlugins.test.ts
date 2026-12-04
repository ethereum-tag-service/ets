import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { toFunctionSelector } from "viem";
import { loadETSCoreFixture } from "./fixtures/etsCoreFixture.js";
import { writeImplicitSelfTags } from "./helpers/channelApi.js";

describe("Default Plugins", async () => {
  const { accounts, contracts, taggingFee, publicClient, viem } = await loadETSCoreFixture();

  // Channel owner is ETSPlatform (created the channel in fixture)
  const channelOwner = accounts.ETSPlatform.account;

  // Helper: standard tagging record for tests
  const tagParams = {
    targetURI: "https://example.com/defaultplugins",
    tagStrings: ["#default", "#plugin"],
    recordType: "bookmark",
    targetDataVersion: 0,
    targetData: "0x" as const,
    enrich: false,
  };

  // Deploy plugins once for the suite
  const taggerGate = await viem.deployContract("TaggerGatePlugin", []);
  const channelFee = await viem.deployContract("ChannelFeePlugin", []);

  // ====================================================================
  // TaggerGatePlugin Tests
  // ====================================================================

  describe("TaggerGatePlugin", async () => {
    describe("Plugin metadata", async () => {
      it("should return correct name", async () => {
        const name = await taggerGate.read.pluginName();
        assert.equal(name, "TaggerGatePlugin");
      });

      it("should return correct version", async () => {
        const version = await taggerGate.read.pluginVersion();
        assert.equal(version, "0.0.1");
      });

      it("should support IAccessGatePlugin interface", async () => {
        // IAccessGatePlugin: canTag(address,address,(string,string[],string,uint16,bytes),uint8)
        const interfaceId = toFunctionSelector("canTag(address,address,(string,string[],string,uint16,bytes),uint8)");
        const supported = await taggerGate.read.supportsInterface([interfaceId]);
        assert.equal(supported, true);
      });

      it("should support IERC165 interface", async () => {
        const supported = await taggerGate.read.supportsInterface(["0x01ffc9a7"]);
        assert.equal(supported, true);
      });

      it("should support IETSChannelPlugin interface", async () => {
        // Check via channel installPlugin which validates ERC-165
        const freshGate = await viem.deployContract("TaggerGatePlugin", []);
        await contracts.ETSChannel.write.installPlugin(
          [freshGate.address, 0], // HookType.ACCESS_GATE = 0
          { account: channelOwner },
        );
        const installed = await contracts.ETSChannel.read.isPluginInstalled([freshGate.address]);
        assert.equal(installed, true);

        // Clean up
        await contracts.ETSChannel.write.removePlugin([freshGate.address], { account: channelOwner });
      });
    });

    describe("Default behavior", async () => {
      it("should default to ALLOWLIST mode", async () => {
        const mode = await taggerGate.read.getMode([contracts.ETSChannel.address]);
        assert.equal(mode, 0); // Mode.ALLOWLIST = 0
      });

      it("should allow everyone when ALLOWLIST mode with empty list (wide open)", async () => {
        // Uninitialized channel = ALLOWLIST + empty list = wide open
        const allowed = await taggerGate.read.canTag([
          contracts.ETSChannel.address,
          accounts.User2.account.address,
          tagParams,
          0, // APPEND
        ]);
        assert.equal(allowed, true);
      });

      it("should have zero listed count initially", async () => {
        const count = await taggerGate.read.getListedCount([contracts.ETSChannel.address]);
        assert.equal(count, 0n);
      });
    });

    describe("Ownership validation", async () => {
      it("should revert when non-owner calls setMode", async () => {
        try {
          await taggerGate.write.setMode([contracts.ETSChannel.address, 1], {
            account: accounts.User2.account,
          });
          assert.fail("Should have reverted");
        } catch (error: any) {
          assert.ok(error.message.includes("CallerNotChannelOwner"));
        }
      });

      it("should revert when non-owner calls setListed", async () => {
        try {
          await taggerGate.write.setListed([contracts.ETSChannel.address, accounts.User3.account.address, true], {
            account: accounts.User2.account,
          });
          assert.fail("Should have reverted");
        } catch (error: any) {
          assert.ok(error.message.includes("CallerNotChannelOwner"));
        }
      });

      it("should revert when non-owner calls setListedBatch", async () => {
        try {
          await taggerGate.write.setListedBatch(
            [contracts.ETSChannel.address, [accounts.User3.account.address], [true]],
            { account: accounts.User2.account },
          );
          assert.fail("Should have reverted");
        } catch (error: any) {
          assert.ok(error.message.includes("CallerNotChannelOwner"));
        }
      });
    });

    describe("ALLOWLIST mode", async () => {
      // Deploy a fresh gate for these tests to avoid interference
      const allowGate = await viem.deployContract("TaggerGatePlugin", []);

      it("empty list = wide open (everyone allowed)", async () => {
        const allowed = await allowGate.read.canTag([
          contracts.ETSChannel.address,
          accounts.User2.account.address,
          tagParams,
          0,
        ]);
        assert.equal(allowed, true);
      });

      it("with entries, only listed addresses allowed", async () => {
        await allowGate.write.setListed([contracts.ETSChannel.address, accounts.User2.account.address, true], {
          account: channelOwner,
        });

        // User2 is listed -> allowed
        const allowed = await allowGate.read.canTag([
          contracts.ETSChannel.address,
          accounts.User2.account.address,
          tagParams,
          0,
        ]);
        assert.equal(allowed, true);

        // User3 is NOT listed -> blocked
        const blocked = await allowGate.read.canTag([
          contracts.ETSChannel.address,
          accounts.User3.account.address,
          tagParams,
          0,
        ]);
        assert.equal(blocked, false);
      });

      it("removal restores wide open when list becomes empty", async () => {
        // User2 was added above; remove them
        await allowGate.write.setListed([contracts.ETSChannel.address, accounts.User2.account.address, false], {
          account: channelOwner,
        });

        const count = await allowGate.read.getListedCount([contracts.ETSChannel.address]);
        assert.equal(count, 0n);

        // Now everyone should be allowed again
        const allowed = await allowGate.read.canTag([
          contracts.ETSChannel.address,
          accounts.User3.account.address,
          tagParams,
          0,
        ]);
        assert.equal(allowed, true);
      });

      it("batch operations work correctly", async () => {
        await allowGate.write.setListedBatch(
          [
            contracts.ETSChannel.address,
            [accounts.User2.account.address, accounts.User3.account.address],
            [true, true],
          ],
          { account: channelOwner },
        );

        const count = await allowGate.read.getListedCount([contracts.ETSChannel.address]);
        assert.equal(count, 2n);

        const user2Listed = await allowGate.read.isListed([
          contracts.ETSChannel.address,
          accounts.User2.account.address,
        ]);
        const user3Listed = await allowGate.read.isListed([
          contracts.ETSChannel.address,
          accounts.User3.account.address,
        ]);
        assert.equal(user2Listed, true);
        assert.equal(user3Listed, true);

        // Clean up
        await allowGate.write.setListedBatch(
          [
            contracts.ETSChannel.address,
            [accounts.User2.account.address, accounts.User3.account.address],
            [false, false],
          ],
          { account: channelOwner },
        );
      });

      it("idempotent: setting true when already true is a no-op", async () => {
        await allowGate.write.setListed([contracts.ETSChannel.address, accounts.User2.account.address, true], {
          account: channelOwner,
        });
        const countBefore = await allowGate.read.getListedCount([contracts.ETSChannel.address]);

        await allowGate.write.setListed([contracts.ETSChannel.address, accounts.User2.account.address, true], {
          account: channelOwner,
        });
        const countAfter = await allowGate.read.getListedCount([contracts.ETSChannel.address]);

        assert.equal(countAfter, countBefore);

        // Clean up
        await allowGate.write.setListed([contracts.ETSChannel.address, accounts.User2.account.address, false], {
          account: channelOwner,
        });
      });

      it("idempotent: setting false when already false is a no-op", async () => {
        const countBefore = await allowGate.read.getListedCount([contracts.ETSChannel.address]);

        await allowGate.write.setListed([contracts.ETSChannel.address, accounts.User2.account.address, false], {
          account: channelOwner,
        });
        const countAfter = await allowGate.read.getListedCount([contracts.ETSChannel.address]);

        assert.equal(countAfter, countBefore);
      });

      it("batch rejects mismatched array lengths", async () => {
        try {
          await allowGate.write.setListedBatch(
            [
              contracts.ETSChannel.address,
              [accounts.User2.account.address, accounts.User3.account.address],
              [true], // length mismatch
            ],
            { account: channelOwner },
          );
          assert.fail("Should have reverted");
        } catch (error: any) {
          assert.ok(error.message.includes("ArrayLengthMismatch"));
        }
      });
    });

    describe("BLOCKLIST mode", async () => {
      const blockGate = await viem.deployContract("TaggerGatePlugin", []);

      it("should block listed addresses", async () => {
        await blockGate.write.setMode([contracts.ETSChannel.address, 1], { account: channelOwner }); // BLOCKLIST
        await blockGate.write.setListed([contracts.ETSChannel.address, accounts.User2.account.address, true], {
          account: channelOwner,
        });

        const blocked = await blockGate.read.canTag([
          contracts.ETSChannel.address,
          accounts.User2.account.address,
          tagParams,
          0,
        ]);
        assert.equal(blocked, false);
      });

      it("should allow unlisted addresses", async () => {
        const allowed = await blockGate.read.canTag([
          contracts.ETSChannel.address,
          accounts.User3.account.address,
          tagParams,
          0,
        ]);
        assert.equal(allowed, true);
      });
    });

    describe("Mode switch semantics", async () => {
      const switchGate = await viem.deployContract("TaggerGatePlugin", []);

      it("BLOCKLIST -> ALLOWLIST preserves listed set", async () => {
        // Start in BLOCKLIST, add User2
        await switchGate.write.setMode([contracts.ETSChannel.address, 1], { account: channelOwner });
        await switchGate.write.setListed([contracts.ETSChannel.address, accounts.User2.account.address, true], {
          account: channelOwner,
        });

        // User2 blocked in BLOCKLIST
        let allowed = await switchGate.read.canTag([
          contracts.ETSChannel.address,
          accounts.User2.account.address,
          tagParams,
          0,
        ]);
        assert.equal(allowed, false);

        // Switch to ALLOWLIST — same listed set becomes the allowlist
        await switchGate.write.setMode([contracts.ETSChannel.address, 0], { account: channelOwner });

        // User2 is now listed in ALLOWLIST -> allowed
        allowed = await switchGate.read.canTag([
          contracts.ETSChannel.address,
          accounts.User2.account.address,
          tagParams,
          0,
        ]);
        assert.equal(allowed, true);

        // User3 is NOT listed in ALLOWLIST -> blocked
        const user3Allowed = await switchGate.read.canTag([
          contracts.ETSChannel.address,
          accounts.User3.account.address,
          tagParams,
          0,
        ]);
        assert.equal(user3Allowed, false);

        // Listed count preserved
        const count = await switchGate.read.getListedCount([contracts.ETSChannel.address]);
        assert.equal(count, 1n);
      });
    });

    describe("Gating on REMOVE action", async () => {
      it("blocked tagger cannot remove tags", async () => {
        const removeGate = await viem.deployContract("TaggerGatePlugin", []);
        // BLOCKLIST mode, block User2
        await removeGate.write.setMode([contracts.ETSChannel.address, 1], { account: channelOwner });
        await removeGate.write.setListed([contracts.ETSChannel.address, accounts.User2.account.address, true], {
          account: channelOwner,
        });

        // canTag returns false for REMOVE action too
        const allowed = await removeGate.read.canTag([
          contracts.ETSChannel.address,
          accounts.User2.account.address,
          tagParams,
          2, // REMOVE
        ]);
        assert.equal(allowed, false);
      });
    });

    describe("Integration with ETSChannel", async () => {
      it("blocked tagger gets AccessGateDenied via channel", async () => {
        const integGate = await viem.deployContract("TaggerGatePlugin", []);
        await contracts.ETSChannel.write.installPlugin([integGate.address, 0], { account: channelOwner });
        await contracts.ETSChannel.write.setPluginsEnabled([true], { account: channelOwner });

        // BLOCKLIST mode, block User4
        await integGate.write.setMode([contracts.ETSChannel.address, 1], { account: channelOwner });
        await integGate.write.setListed([contracts.ETSChannel.address, accounts.User4.account.address, true], {
          account: channelOwner,
        });

        const integTagParams = {
          targetURI: "https://example.com/integ-gate",
          tagStrings: ["#integgate"],
          recordType: "bookmark",
          enrich: false,
        };

        try {
          await writeImplicitSelfTags({
            contracts,
            publicClient,
            method: "applyTags",
            inputs: [integTagParams],
            account: accounts.User4.account,
          });
          assert.fail("Should have reverted");
        } catch (error: any) {
          assert.ok(error.message.includes("AccessGateDenied"));
        }

        // Clean up
        await contracts.ETSChannel.write.setPluginsEnabled([false], { account: channelOwner });
        await contracts.ETSChannel.write.removePlugin([integGate.address], { account: channelOwner });
      });

      it("allowed tagger succeeds via channel", async () => {
        const integGate2 = await viem.deployContract("TaggerGatePlugin", []);
        await contracts.ETSChannel.write.installPlugin([integGate2.address, 0], { account: channelOwner });
        await contracts.ETSChannel.write.setPluginsEnabled([true], { account: channelOwner });

        // ALLOWLIST mode with User4 listed
        await integGate2.write.setListed([contracts.ETSChannel.address, accounts.User4.account.address, true], {
          account: channelOwner,
        });

        const integTagParams2 = {
          targetURI: "https://example.com/integ-gate-allowed",
          tagStrings: ["#integallowed"],
          recordType: "bookmark",
          enrich: false,
        };

        await writeImplicitSelfTags({
          contracts,
          publicClient,
          method: "applyTags",
          inputs: [integTagParams2],
          account: accounts.User4.account,
        });

        // Verify record created
        const targetId = await contracts.ETSTarget.read.computeTargetId(["https://example.com/integ-gate-allowed"]);
        const recordId = await contracts.ETS.read.computeTaggingRecordIdFromCompositeKey([
          targetId,
          "bookmark",
          contracts.ETSChannel.address,
          accounts.User4.account.address,
        ]);
        const record = await contracts.ETS.read.getTaggingRecordFromId([recordId]);
        assert.ok(record[0].length > 0, "Record should have tags");

        // Clean up
        await contracts.ETSChannel.write.setPluginsEnabled([false], { account: channelOwner });
        await contracts.ETSChannel.write.removePlugin([integGate2.address], { account: channelOwner });
      });
    });

    describe("Multi-channel isolation", async () => {
      it("config on channel A does not affect channel B", async () => {
        const isoGate = await viem.deployContract("TaggerGatePlugin", []);

        // Configure for ETSChannel (channel A) — BLOCKLIST, block User2
        await isoGate.write.setMode([contracts.ETSChannel.address, 1], { account: channelOwner });
        await isoGate.write.setListed([contracts.ETSChannel.address, accounts.User2.account.address, true], {
          account: channelOwner,
        });

        // Channel A: User2 blocked
        const blockedOnA = await isoGate.read.canTag([
          contracts.ETSChannel.address,
          accounts.User2.account.address,
          tagParams,
          0,
        ]);
        assert.equal(blockedOnA, false);

        // Channel B (secondChannel): User2 allowed (default ALLOWLIST, empty)
        const allowedOnB = await isoGate.read.canTag([
          contracts.secondChannel.address,
          accounts.User2.account.address,
          tagParams,
          0,
        ]);
        assert.equal(allowedOnB, true);
      });
    });
  });

  // ====================================================================
  // ChannelFeePlugin Tests
  // ====================================================================

  describe("ChannelFeePlugin", async () => {
    describe("Plugin metadata", async () => {
      it("should return correct name", async () => {
        const name = await channelFee.read.pluginName();
        assert.equal(name, "ChannelFeePlugin");
      });

      it("should return correct version", async () => {
        const version = await channelFee.read.pluginVersion();
        assert.equal(version, "0.0.1");
      });

      it("should support IFeePlugin and IETSChannelPlugin interfaces", async () => {
        // Validate via channel installPlugin which checks ERC-165
        const freshFee = await viem.deployContract("ChannelFeePlugin", []);
        await contracts.ETSChannel.write.installPlugin(
          [freshFee.address, 1], // HookType.FEE = 1
          { account: channelOwner },
        );
        const installed = await contracts.ETSChannel.read.isPluginInstalled([freshFee.address]);
        assert.equal(installed, true);

        // Clean up
        await contracts.ETSChannel.write.removePlugin([freshFee.address], { account: channelOwner });
      });
    });

    describe("Default behavior", async () => {
      it("should default to zero fee", async () => {
        const fee = await channelFee.read.feePerTag([contracts.ETSChannel.address]);
        assert.equal(fee, 0n);
      });

      it("should default recipient to channel owner", async () => {
        const recipient = await channelFee.read.getEffectiveRecipient([contracts.ETSChannel.address]);
        const owner = await contracts.ETSChannel.read.getOwner();
        assert.equal(recipient.toLowerCase(), owner.toLowerCase());
      });

      it("should compute zero additional fee when feePerTag is 0", async () => {
        const fee = await channelFee.read.computeAdditionalFee([
          contracts.ETSChannel.address,
          accounts.User2.account.address,
          tagParams,
          0, // APPEND
        ]);
        assert.equal(fee, 0n);
      });
    });

    describe("Ownership validation", async () => {
      it("should revert when non-owner calls setFeePerTag", async () => {
        try {
          await channelFee.write.setFeePerTag([contracts.ETSChannel.address, 1000n], {
            account: accounts.User2.account,
          });
          assert.fail("Should have reverted");
        } catch (error: any) {
          assert.ok(error.message.includes("CallerNotChannelOwner"));
        }
      });

      it("should revert when non-owner calls setFeeRecipient", async () => {
        try {
          await channelFee.write.setFeeRecipient([contracts.ETSChannel.address, accounts.User3.account.address], {
            account: accounts.User2.account,
          });
          assert.fail("Should have reverted");
        } catch (error: any) {
          assert.ok(error.message.includes("CallerNotChannelOwner"));
        }
      });
    });

    describe("Fee computation", async () => {
      const computeFee = await viem.deployContract("ChannelFeePlugin", []);

      it("should compute feePerTag * tagCount for 1 tag", async () => {
        await computeFee.write.setFeePerTag([contracts.ETSChannel.address, 500n], { account: channelOwner });

        const singleTagParams = {
          targetURI: "https://example.com/single",
          tagStrings: ["#single"],
          recordType: "bookmark",
          targetDataVersion: 0,
          targetData: "0x" as const,
          enrich: false,
        };

        const fee = await computeFee.read.computeAdditionalFee([
          contracts.ETSChannel.address,
          accounts.User2.account.address,
          singleTagParams,
          0,
        ]);
        assert.equal(fee, 500n);
      });

      it("should compute feePerTag * tagCount for 3 tags", async () => {
        const threeTagParams = {
          targetURI: "https://example.com/three",
          tagStrings: ["#one", "#two", "#three"],
          recordType: "bookmark",
          targetDataVersion: 0,
          targetData: "0x" as const,
          enrich: false,
        };

        const fee = await computeFee.read.computeAdditionalFee([
          contracts.ETSChannel.address,
          accounts.User2.account.address,
          threeTagParams,
          0,
        ]);
        assert.equal(fee, 1500n); // 500 * 3
      });

      it("should compute zero when feePerTag is 0", async () => {
        // Reset to 0
        await computeFee.write.setFeePerTag([contracts.ETSChannel.address, 0n], { account: channelOwner });

        const fee = await computeFee.read.computeAdditionalFee([
          contracts.ETSChannel.address,
          accounts.User2.account.address,
          tagParams,
          0,
        ]);
        assert.equal(fee, 0n);
      });
    });

    describe("Fee collection", async () => {
      it("should forward fee to channel owner (default recipient)", async () => {
        const collectFee = await viem.deployContract("ChannelFeePlugin", []);
        await collectFee.write.setFeePerTag([contracts.ETSChannel.address, 1000n], { account: channelOwner });

        await contracts.ETSChannel.write.installPlugin([collectFee.address, 1], { account: channelOwner });
        await contracts.ETSChannel.write.setPluginsEnabled([true], { account: channelOwner });

        // Fund the channel
        await accounts.ETSPlatform.sendTransaction({
          to: contracts.ETSChannel.address,
          value: taggingFee * 20n,
        });

        const collectTagParams = {
          targetURI: "https://example.com/collect-default",
          tagStrings: ["#collect"],
          recordType: "bookmark",
          enrich: false,
        };

        await writeImplicitSelfTags({
          contracts,
          publicClient,
          method: "applyTags",
          inputs: [collectTagParams],
          account: accounts.User4.account,
        });

        // Verify totalCollected
        const collected = await collectFee.read.totalCollected([contracts.ETSChannel.address]);
        assert.equal(collected, 1000n); // 1000 per tag * 1 tag

        // Clean up
        await contracts.ETSChannel.write.setPluginsEnabled([false], { account: channelOwner });
        await contracts.ETSChannel.write.removePlugin([collectFee.address], { account: channelOwner });
      });

      it("should forward fee to custom recipient", async () => {
        const collectFee2 = await viem.deployContract("ChannelFeePlugin", []);
        await collectFee2.write.setFeePerTag([contracts.ETSChannel.address, 2000n], { account: channelOwner });
        await collectFee2.write.setFeeRecipient([contracts.ETSChannel.address, accounts.User3.account.address], {
          account: channelOwner,
        });

        await contracts.ETSChannel.write.installPlugin([collectFee2.address, 1], { account: channelOwner });
        await contracts.ETSChannel.write.setPluginsEnabled([true], { account: channelOwner });

        // Fund the channel
        await accounts.ETSPlatform.sendTransaction({
          to: contracts.ETSChannel.address,
          value: taggingFee * 20n,
        });

        const recipient = await collectFee2.read.getEffectiveRecipient([contracts.ETSChannel.address]);
        assert.equal(recipient.toLowerCase(), accounts.User3.account.address.toLowerCase());

        const collectTagParams2 = {
          targetURI: "https://example.com/collect-custom",
          tagStrings: ["#custom1", "#custom2"],
          recordType: "bookmark",
          enrich: false,
        };

        await writeImplicitSelfTags({
          contracts,
          publicClient,
          method: "applyTags",
          inputs: [collectTagParams2],
          account: accounts.User4.account,
        });

        // Verify totalCollected
        const collected = await collectFee2.read.totalCollected([contracts.ETSChannel.address]);
        assert.equal(collected, 4000n); // 2000 per tag * 2 tags

        // Clean up
        await contracts.ETSChannel.write.setPluginsEnabled([false], { account: channelOwner });
        await contracts.ETSChannel.write.removePlugin([collectFee2.address], { account: channelOwner });
      });

      it("should handle zero-value collectFee as no-op", async () => {
        const zeroFee = await viem.deployContract("ChannelFeePlugin", []);
        // feePerTag defaults to 0, so collectFee will receive 0 ETH

        await contracts.ETSChannel.write.installPlugin([zeroFee.address, 1], { account: channelOwner });
        await contracts.ETSChannel.write.setPluginsEnabled([true], { account: channelOwner });

        const zeroTagParams = {
          targetURI: "https://example.com/zero-fee",
          tagStrings: ["#zerofee"],
          recordType: "bookmark",
          enrich: false,
        };

        await writeImplicitSelfTags({
          contracts,
          publicClient,
          method: "applyTags",
          inputs: [zeroTagParams],
          account: accounts.User4.account,
        });

        const collected = await zeroFee.read.totalCollected([contracts.ETSChannel.address]);
        assert.equal(collected, 0n);

        // Clean up
        await contracts.ETSChannel.write.setPluginsEnabled([false], { account: channelOwner });
        await contracts.ETSChannel.write.removePlugin([zeroFee.address], { account: channelOwner });
      });
    });

    describe("Integration with ETSChannel", async () => {
      it("applyTags deducts correct total fee (protocol + plugin)", async () => {
        const integFee = await viem.deployContract("ChannelFeePlugin", []);
        await integFee.write.setFeePerTag([contracts.ETSChannel.address, 500n], { account: channelOwner });

        await contracts.ETSChannel.write.installPlugin([integFee.address, 1], { account: channelOwner });
        await contracts.ETSChannel.write.setPluginsEnabled([true], { account: channelOwner });

        // Fund the channel
        await accounts.ETSPlatform.sendTransaction({
          to: contracts.ETSChannel.address,
          value: taggingFee * 20n,
        });

        const integTagParams = {
          targetURI: "https://example.com/integ-fee",
          tagStrings: ["#integfee1", "#integfee2"],
          recordType: "bookmark",
          targetDataVersion: 0,
          targetData: "0x" as const,
          enrich: false,
        };

        // computeTaggingFee should include plugin fees
        const [protocolFee, pluginFee, totalFee] = await contracts.ETSChannel.read.computeTaggingFee(
          [integTagParams, 0],
          { account: accounts.User4.account },
        );

        assert.equal(pluginFee, 1000n); // 500 * 2 tags
        assert.equal(totalFee, protocolFee + pluginFee);

        await writeImplicitSelfTags({
          contracts,
          publicClient,
          method: "applyTags",
          inputs: [integTagParams],
          account: accounts.User4.account,
          value: totalFee,
        });

        const collected = await integFee.read.totalCollected([contracts.ETSChannel.address]);
        assert.equal(collected, 1000n);

        // Clean up
        await contracts.ETSChannel.write.setPluginsEnabled([false], { account: channelOwner });
        await contracts.ETSChannel.write.removePlugin([integFee.address], { account: channelOwner });
      });

      it("removeTags skips plugin fee", async () => {
        const removeFee = await viem.deployContract("ChannelFeePlugin", []);
        await removeFee.write.setFeePerTag([contracts.ETSChannel.address, 1000n], { account: channelOwner });

        await contracts.ETSChannel.write.installPlugin([removeFee.address, 1], { account: channelOwner });
        await contracts.ETSChannel.write.setPluginsEnabled([true], { account: channelOwner });

        // Fund the channel
        await accounts.ETSPlatform.sendTransaction({
          to: contracts.ETSChannel.address,
          value: taggingFee * 20n,
        });

        // Create a record first
        const removeTagParams = {
          targetURI: "https://example.com/remove-fee-test",
          tagStrings: ["#removefee"],
          recordType: "bookmark",
          enrich: false,
        };
        await writeImplicitSelfTags({
          contracts,
          publicClient,
          method: "applyTags",
          inputs: [removeTagParams],
          account: accounts.User4.account,
        });

        const collectedBefore = await removeFee.read.totalCollected([contracts.ETSChannel.address]);

        // Remove — fee should NOT increase
        await writeImplicitSelfTags({
          contracts,
          publicClient,
          method: "removeTags",
          inputs: [removeTagParams],
          account: accounts.User4.account,
        });

        const collectedAfter = await removeFee.read.totalCollected([contracts.ETSChannel.address]);
        assert.equal(collectedAfter, collectedBefore);

        // Clean up
        await contracts.ETSChannel.write.setPluginsEnabled([false], { account: channelOwner });
        await contracts.ETSChannel.write.removePlugin([removeFee.address], { account: channelOwner });
      });

      it("computeTaggingFee returns pluginFee=0 when plugins disabled", async () => {
        const disabledFee = await viem.deployContract("ChannelFeePlugin", []);
        await disabledFee.write.setFeePerTag([contracts.ETSChannel.address, 1000n], { account: channelOwner });

        await contracts.ETSChannel.write.installPlugin([disabledFee.address, 1], { account: channelOwner });
        // Do NOT enable plugins
        await contracts.ETSChannel.write.setPluginsEnabled([false], { account: channelOwner });

        const disabledTagParams = {
          targetURI: "https://example.com/disabled-fee",
          tagStrings: ["#disabled"],
          recordType: "bookmark",
          targetDataVersion: 0,
          targetData: "0x" as const,
          enrich: false,
        };

        const [, pluginFee] = await contracts.ETSChannel.read.computeTaggingFee([disabledTagParams, 0], {
          account: accounts.User4.account,
        });

        assert.equal(pluginFee, 0n);

        // Clean up
        await contracts.ETSChannel.write.removePlugin([disabledFee.address], { account: channelOwner });
      });

      it("computeTaggingFee returns pluginFee=0 for REMOVE action", async () => {
        const removeFee2 = await viem.deployContract("ChannelFeePlugin", []);
        await removeFee2.write.setFeePerTag([contracts.ETSChannel.address, 1000n], { account: channelOwner });

        await contracts.ETSChannel.write.installPlugin([removeFee2.address, 1], { account: channelOwner });
        await contracts.ETSChannel.write.setPluginsEnabled([true], { account: channelOwner });

        const removeTagParams2 = {
          targetURI: "https://example.com/remove-fee2",
          tagStrings: ["#removefee2"],
          recordType: "bookmark",
          targetDataVersion: 0,
          targetData: "0x" as const,
          enrich: false,
        };

        const [, pluginFee] = await contracts.ETSChannel.read.computeTaggingFee(
          [removeTagParams2, 2], // REMOVE
          { account: accounts.User4.account },
        );

        assert.equal(pluginFee, 0n);

        // Clean up
        await contracts.ETSChannel.write.setPluginsEnabled([false], { account: channelOwner });
        await contracts.ETSChannel.write.removePlugin([removeFee2.address], { account: channelOwner });
      });

      it("applyTags reverts InsufficientFunds when ETH < protocol + plugin fee", async () => {
        const insuffFee = await viem.deployContract("ChannelFeePlugin", []);

        // Set plugin fee higher than any residual channel balance to guarantee revert
        const channelBalance = await contracts.ETSChannel.read.getBalance();
        const perTagFee = channelBalance + 1000000000000000000n; // balance + 1 ETH
        await insuffFee.write.setFeePerTag([contracts.ETSChannel.address, perTagFee], { account: channelOwner });

        await contracts.ETSChannel.write.installPlugin([insuffFee.address, 1], { account: channelOwner });
        await contracts.ETSChannel.write.setPluginsEnabled([true], { account: channelOwner });

        const insuffTagParams = {
          targetURI: "https://example.com/insufficient-funds",
          tagStrings: ["#insuff"],
          recordType: "bookmark",
          enrich: false,
        };

        // Send 0 ETH — total needed (protocol + plugin) > channel balance
        try {
          await writeImplicitSelfTags({
            contracts,
            publicClient,
            method: "applyTags",
            inputs: [insuffTagParams],
            account: accounts.User4.account,
            value: 0n,
          });
          assert.fail("Should have reverted");
        } catch (error: any) {
          assert.ok(error.message.includes("InsufficientFunds"));
        }

        // Clean up
        await contracts.ETSChannel.write.setPluginsEnabled([false], { account: channelOwner });
        await contracts.ETSChannel.write.removePlugin([insuffFee.address], { account: channelOwner });
      });

      it("replaceTags collects plugin fee", async () => {
        const replaceFee = await viem.deployContract("ChannelFeePlugin", []);
        await replaceFee.write.setFeePerTag([contracts.ETSChannel.address, 1000n], { account: channelOwner });

        await contracts.ETSChannel.write.installPlugin([replaceFee.address, 1], { account: channelOwner });
        await contracts.ETSChannel.write.setPluginsEnabled([true], { account: channelOwner });

        // Fund the channel
        await accounts.ETSPlatform.sendTransaction({
          to: contracts.ETSChannel.address,
          value: taggingFee * 20n,
        });

        // First create a record via applyTags
        const replaceTagParams = {
          targetURI: "https://example.com/replace-fee-test",
          tagStrings: ["#replacefee"],
          recordType: "bookmark",
          enrich: false,
        };

        await writeImplicitSelfTags({
          contracts,
          publicClient,
          method: "applyTags",
          inputs: [replaceTagParams],
          account: accounts.User4.account,
        });

        const collectedAfterApply = await replaceFee.read.totalCollected([contracts.ETSChannel.address]);
        assert.equal(collectedAfterApply, 1000n); // 1000 * 1 tag

        // Now replaceTags — should also collect plugin fee
        const replaceTagParams2 = {
          targetURI: "https://example.com/replace-fee-test",
          tagStrings: ["#replacedfee", "#replacedfee2"],
          recordType: "bookmark",
          enrich: false,
        };

        await writeImplicitSelfTags({
          contracts,
          publicClient,
          method: "replaceTags",
          inputs: [replaceTagParams2],
          account: accounts.User4.account,
        });

        const collectedAfterReplace = await replaceFee.read.totalCollected([contracts.ETSChannel.address]);
        assert.equal(collectedAfterReplace, 3000n); // 1000 + (1000 * 2 tags)

        // Clean up
        await contracts.ETSChannel.write.setPluginsEnabled([false], { account: channelOwner });
        await contracts.ETSChannel.write.removePlugin([replaceFee.address], { account: channelOwner });
      });
    });

    describe("Multi-channel isolation", async () => {
      it("fee config on channel A does not affect channel B", async () => {
        const isoFee = await viem.deployContract("ChannelFeePlugin", []);
        await isoFee.write.setFeePerTag([contracts.ETSChannel.address, 5000n], { account: channelOwner });

        // Channel A: 5000 per tag
        const feeA = await isoFee.read.computeAdditionalFee([
          contracts.ETSChannel.address,
          accounts.User2.account.address,
          tagParams,
          0,
        ]);
        assert.equal(feeA, 10000n); // 5000 * 2 tags

        // Channel B: 0 (default)
        const feeB = await isoFee.read.computeAdditionalFee([
          contracts.secondChannel.address,
          accounts.User2.account.address,
          tagParams,
          0,
        ]);
        assert.equal(feeB, 0n);
      });
    });

    describe("ETH transfer failure", async () => {
      it("should revert when recipient rejects ETH", async () => {
        // Deploy a contract that rejects ETH as the recipient
        const revertingRecipient = await viem.deployContract("MockBeforeActionPlugin", [false]);

        const revertFee = await viem.deployContract("ChannelFeePlugin", []);
        await revertFee.write.setFeePerTag([contracts.ETSChannel.address, 1000n], { account: channelOwner });
        await revertFee.write.setFeeRecipient([contracts.ETSChannel.address, revertingRecipient.address], {
          account: channelOwner,
        });

        await contracts.ETSChannel.write.installPlugin([revertFee.address, 1], { account: channelOwner });
        await contracts.ETSChannel.write.setPluginsEnabled([true], { account: channelOwner });

        // Fund the channel
        await accounts.ETSPlatform.sendTransaction({
          to: contracts.ETSChannel.address,
          value: taggingFee * 20n,
        });

        const revertTagParams = {
          targetURI: "https://example.com/revert-fee",
          tagStrings: ["#revertfee"],
          recordType: "bookmark",
          enrich: false,
        };

        try {
          await writeImplicitSelfTags({
            contracts,
            publicClient,
            method: "applyTags",
            inputs: [revertTagParams],
            account: accounts.User4.account,
          });
          assert.fail("Should have reverted");
        } catch (error: any) {
          assert.ok(error.message.includes("ETHTransferFailed") || error.message.includes("revert"));
        }

        // Clean up
        await contracts.ETSChannel.write.setPluginsEnabled([false], { account: channelOwner });
        await contracts.ETSChannel.write.removePlugin([revertFee.address], { account: channelOwner });
      });
    });
  });
});
