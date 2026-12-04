import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseEventLogs, toFunctionSelector } from "viem";
import { loadETSCoreFixture } from "./fixtures/etsCoreFixture.js";
import { writeImplicitSelfTags } from "./helpers/channelApi.js";

describe("Opt-In Plugins", async () => {
  const { accounts, contracts, viem, publicClient } = await loadETSCoreFixture();

  // Channel owner is ETSPlatform (created the channel in fixture)
  const channelOwner = accounts.ETSPlatform.account;

  // Helper: standard tagging record for tests
  const tagParams = {
    targetURI: "https://example.com/optinplugins",
    tagStrings: ["#optin", "#plugin"],
    recordType: "bookmark",
    targetDataVersion: 0,
    targetData: "0x" as const,
    enrich: false,
  };

  // ====================================================================
  // TagFilterPlugin Tests
  // ====================================================================

  describe("TagFilterPlugin", async () => {
    const tagFilter = await viem.deployContract("TagFilterPlugin", []);

    describe("Plugin metadata", async () => {
      it("should return correct name", async () => {
        const name = await tagFilter.read.pluginName();
        assert.equal(name, "TagFilterPlugin");
      });

      it("should return correct version", async () => {
        const version = await tagFilter.read.pluginVersion();
        assert.equal(version, "0.0.1");
      });

      it("should support IBeforeActionPlugin interface", async () => {
        const interfaceId = toFunctionSelector(
          "beforeAction(address,address,(string,string[],string,uint16,bytes),uint8)",
        );
        const supported = await tagFilter.read.supportsInterface([interfaceId]);
        assert.equal(supported, true);
      });

      it("should support IERC165 interface", async () => {
        const supported = await tagFilter.read.supportsInterface(["0x01ffc9a7"]);
        assert.equal(supported, true);
      });

      it("should support IETSChannelPlugin interface", async () => {
        const freshFilter = await viem.deployContract("TagFilterPlugin", []);
        await contracts.ETSChannel.write.installPlugin(
          [freshFilter.address, 2], // HookType.BEFORE = 2
          { account: channelOwner },
        );
        const installed = await contracts.ETSChannel.read.isPluginInstalled([freshFilter.address]);
        assert.equal(installed, true);

        // Clean up
        await contracts.ETSChannel.write.removePlugin([freshFilter.address], { account: channelOwner });
      });
    });

    describe("Default behavior (ALLOWLIST, count=0 = wide open)", async () => {
      it("should default to ALLOWLIST mode", async () => {
        const mode = await tagFilter.read.getMode([contracts.ETSChannel.address]);
        assert.equal(mode, 0); // Mode.ALLOWLIST = 0
      });

      it("should have zero listed count initially", async () => {
        const count = await tagFilter.read.getTagListedCount([contracts.ETSChannel.address]);
        assert.equal(count, 0n);
      });

      it("should allow all tags when ALLOWLIST with empty list", async () => {
        // beforeAction should not revert
        await tagFilter.read.pluginName(); // just verify the plugin is callable
        // Direct call to beforeAction — should not revert
        await tagFilter.write.beforeAction([
          contracts.ETSChannel.address,
          accounts.User2.account.address,
          tagParams,
          0, // APPEND
        ]);
      });
    });

    describe("Ownership validation", async () => {
      it("should revert when non-owner calls setMode", async () => {
        try {
          await tagFilter.write.setMode([contracts.ETSChannel.address, 1], {
            account: accounts.User2.account,
          });
          assert.fail("Should have reverted");
        } catch (error: any) {
          assert.ok(error.message.includes("CallerNotChannelOwner"));
        }
      });

      it("should revert when non-owner calls setTagListed", async () => {
        try {
          await tagFilter.write.setTagListed([contracts.ETSChannel.address, "#blocked", true], {
            account: accounts.User2.account,
          });
          assert.fail("Should have reverted");
        } catch (error: any) {
          assert.ok(error.message.includes("CallerNotChannelOwner"));
        }
      });

      it("should revert when non-owner calls setTagListedBatch", async () => {
        try {
          await tagFilter.write.setTagListedBatch([contracts.ETSChannel.address, ["#blocked"], [true]], {
            account: accounts.User2.account,
          });
          assert.fail("Should have reverted");
        } catch (error: any) {
          assert.ok(error.message.includes("CallerNotChannelOwner"));
        }
      });
    });

    describe("BLOCKLIST mode", async () => {
      const blockFilter = await viem.deployContract("TagFilterPlugin", []);

      it("listed tag reverts with TagBlocked", async () => {
        await blockFilter.write.setMode([contracts.ETSChannel.address, 1], { account: channelOwner }); // BLOCKLIST
        await blockFilter.write.setTagListed([contracts.ETSChannel.address, "#blocked", true], {
          account: channelOwner,
        });

        try {
          await blockFilter.write.beforeAction([
            contracts.ETSChannel.address,
            accounts.User2.account.address,
            { ...tagParams, tagStrings: ["#blocked"] },
            0,
          ]);
          assert.fail("Should have reverted");
        } catch (error: any) {
          assert.ok(error.message.includes("TagBlocked"));
        }
      });

      it("unlisted tag passes", async () => {
        await blockFilter.write.beforeAction([
          contracts.ETSChannel.address,
          accounts.User2.account.address,
          { ...tagParams, tagStrings: ["#allowed"] },
          0,
        ]);
      });
    });

    describe("ALLOWLIST mode with entries", async () => {
      const allowFilter = await viem.deployContract("TagFilterPlugin", []);

      it("listed tag passes, unlisted reverts with TagNotAllowed", async () => {
        // Add a tag to the allowlist
        await allowFilter.write.setTagListed([contracts.ETSChannel.address, "#good", true], {
          account: channelOwner,
        });

        // Listed tag should pass
        await allowFilter.write.beforeAction([
          contracts.ETSChannel.address,
          accounts.User2.account.address,
          { ...tagParams, tagStrings: ["#good"] },
          0,
        ]);

        // Unlisted tag should revert
        try {
          await allowFilter.write.beforeAction([
            contracts.ETSChannel.address,
            accounts.User2.account.address,
            { ...tagParams, tagStrings: ["#bad"] },
            0,
          ]);
          assert.fail("Should have reverted");
        } catch (error: any) {
          assert.ok(error.message.includes("TagNotAllowed"));
        }
      });
    });

    describe("Case-insensitive matching", async () => {
      const caseFilter = await viem.deployContract("TagFilterPlugin", []);

      it("#Bitcoin blocks #BITCOIN (blocklist)", async () => {
        await caseFilter.write.setMode([contracts.ETSChannel.address, 1], { account: channelOwner });
        await caseFilter.write.setTagListed([contracts.ETSChannel.address, "#Bitcoin", true], {
          account: channelOwner,
        });

        // #BITCOIN should also be blocked (case-insensitive)
        try {
          await caseFilter.write.beforeAction([
            contracts.ETSChannel.address,
            accounts.User2.account.address,
            { ...tagParams, tagStrings: ["#BITCOIN"] },
            0,
          ]);
          assert.fail("Should have reverted");
        } catch (error: any) {
          assert.ok(error.message.includes("TagBlocked"));
        }

        // #bitcoin should also be blocked
        try {
          await caseFilter.write.beforeAction([
            contracts.ETSChannel.address,
            accounts.User2.account.address,
            { ...tagParams, tagStrings: ["#bitcoin"] },
            0,
          ]);
          assert.fail("Should have reverted");
        } catch (error: any) {
          assert.ok(error.message.includes("TagBlocked"));
        }
      });

      it("isTagListed returns true regardless of case", async () => {
        const listed1 = await caseFilter.read.isTagListed([contracts.ETSChannel.address, "#Bitcoin"]);
        const listed2 = await caseFilter.read.isTagListed([contracts.ETSChannel.address, "#BITCOIN"]);
        const listed3 = await caseFilter.read.isTagListed([contracts.ETSChannel.address, "#bitcoin"]);
        assert.equal(listed1, true);
        assert.equal(listed2, true);
        assert.equal(listed3, true);
      });
    });

    describe("Batch operations", async () => {
      const batchFilter = await viem.deployContract("TagFilterPlugin", []);

      it("batch add works correctly", async () => {
        await batchFilter.write.setTagListedBatch(
          [contracts.ETSChannel.address, ["#one", "#two", "#three"], [true, true, true]],
          { account: channelOwner },
        );

        const count = await batchFilter.read.getTagListedCount([contracts.ETSChannel.address]);
        assert.equal(count, 3n);
      });

      it("batch rejects mismatched array lengths", async () => {
        try {
          await batchFilter.write.setTagListedBatch(
            [contracts.ETSChannel.address, ["#a", "#b"], [true]], // length mismatch
            { account: channelOwner },
          );
          assert.fail("Should have reverted");
        } catch (error: any) {
          assert.ok(error.message.includes("ArrayLengthMismatch"));
        }
      });
    });

    describe("Idempotent list updates", async () => {
      const idempFilter = await viem.deployContract("TagFilterPlugin", []);

      it("adding same tag twice does not double-increment count", async () => {
        await idempFilter.write.setTagListed([contracts.ETSChannel.address, "#dup", true], {
          account: channelOwner,
        });
        const countBefore = await idempFilter.read.getTagListedCount([contracts.ETSChannel.address]);

        await idempFilter.write.setTagListed([contracts.ETSChannel.address, "#dup", true], {
          account: channelOwner,
        });
        const countAfter = await idempFilter.read.getTagListedCount([contracts.ETSChannel.address]);

        assert.equal(countAfter, countBefore);
      });

      it("removing already unlisted tag is a no-op", async () => {
        const countBefore = await idempFilter.read.getTagListedCount([contracts.ETSChannel.address]);

        await idempFilter.write.setTagListed([contracts.ETSChannel.address, "#nothere", false], {
          account: channelOwner,
        });
        const countAfter = await idempFilter.read.getTagListedCount([contracts.ETSChannel.address]);

        assert.equal(countAfter, countBefore);
      });
    });

    describe("REMOVE action bypass", async () => {
      it("REMOVE skips filter (allows removal of blocked tags)", async () => {
        const removeFilter = await viem.deployContract("TagFilterPlugin", []);
        await removeFilter.write.setMode([contracts.ETSChannel.address, 1], { account: channelOwner }); // BLOCKLIST
        await removeFilter.write.setTagListed([contracts.ETSChannel.address, "#blocked", true], {
          account: channelOwner,
        });

        // APPEND #blocked should revert
        try {
          await removeFilter.write.beforeAction([
            contracts.ETSChannel.address,
            accounts.User2.account.address,
            { ...tagParams, tagStrings: ["#blocked"] },
            0, // APPEND
          ]);
          assert.fail("Should have reverted");
        } catch (error: any) {
          assert.ok(error.message.includes("TagBlocked"));
        }

        // REMOVE #blocked should succeed (REMOVE skips filter)
        await removeFilter.write.beforeAction([
          contracts.ETSChannel.address,
          accounts.User2.account.address,
          { ...tagParams, tagStrings: ["#blocked"] },
          2, // REMOVE
        ]);
      });

      it("REMOVE skips allowlist check", async () => {
        const removeAllow = await viem.deployContract("TagFilterPlugin", []);
        // ALLOWLIST with one entry — only #good passes
        await removeAllow.write.setTagListed([contracts.ETSChannel.address, "#good", true], {
          account: channelOwner,
        });

        // APPEND #unlisted should revert (not in allowlist)
        try {
          await removeAllow.write.beforeAction([
            contracts.ETSChannel.address,
            accounts.User2.account.address,
            { ...tagParams, tagStrings: ["#unlisted"] },
            0,
          ]);
          assert.fail("Should have reverted");
        } catch (error: any) {
          assert.ok(error.message.includes("TagNotAllowed"));
        }

        // REMOVE #unlisted should succeed
        await removeAllow.write.beforeAction([
          contracts.ETSChannel.address,
          accounts.User2.account.address,
          { ...tagParams, tagStrings: ["#unlisted"] },
          2, // REMOVE
        ]);
      });
    });

    describe("Event emission", async () => {
      const eventFilter = await viem.deployContract("TagFilterPlugin", []);

      it("emits ModeChanged on setMode", async () => {
        const txHash = await eventFilter.write.setMode([contracts.ETSChannel.address, 1], {
          account: channelOwner,
        });
        const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
        const logs = parseEventLogs({ abi: eventFilter.abi, logs: receipt.logs });
        const event = logs.find((log: any) => log.eventName === "ModeChanged");
        assert.ok(event, "ModeChanged event should be emitted");
        assert.equal((event.args as any).channel.toLowerCase(), contracts.ETSChannel.address.toLowerCase());
        assert.equal((event.args as any).mode, 1); // BLOCKLIST
      });

      it("emits TagListUpdated on setTagListed", async () => {
        const txHash = await eventFilter.write.setTagListed([contracts.ETSChannel.address, "#eventtag", true], {
          account: channelOwner,
        });
        const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
        const logs = parseEventLogs({ abi: eventFilter.abi, logs: receipt.logs });
        const event = logs.find((log: any) => log.eventName === "TagListUpdated");
        assert.ok(event, "TagListUpdated event should be emitted");
        assert.equal((event.args as any).tag, "#eventtag");
        assert.equal((event.args as any).isListed, true);
      });

      it("emits TagListBatchUpdated on setTagListedBatch", async () => {
        const txHash = await eventFilter.write.setTagListedBatch(
          [contracts.ETSChannel.address, ["#batch1", "#batch2"], [true, true]],
          { account: channelOwner },
        );
        const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
        const logs = parseEventLogs({ abi: eventFilter.abi, logs: receipt.logs });
        const event = logs.find((log: any) => log.eventName === "TagListBatchUpdated");
        assert.ok(event, "TagListBatchUpdated event should be emitted");
        assert.equal((event.args as any).count, 2n);
      });
    });

    describe("Integration with ETSChannel", async () => {
      it("blocked tag reverts via channel applyTags", async () => {
        const integFilter = await viem.deployContract("TagFilterPlugin", []);
        await contracts.ETSChannel.write.installPlugin([integFilter.address, 2], { account: channelOwner });
        await contracts.ETSChannel.write.setPluginsEnabled([true], { account: channelOwner });

        // BLOCKLIST mode, block #forbidden
        await integFilter.write.setMode([contracts.ETSChannel.address, 1], { account: channelOwner });
        await integFilter.write.setTagListed([contracts.ETSChannel.address, "#forbidden", true], {
          account: channelOwner,
        });

        const integTagParams = {
          targetURI: "https://example.com/integ-tagfilter",
          tagStrings: ["#forbidden"],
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
          assert.ok(error.message.includes("TagBlocked"));
        }

        // Clean up
        await contracts.ETSChannel.write.setPluginsEnabled([false], { account: channelOwner });
        await contracts.ETSChannel.write.removePlugin([integFilter.address], { account: channelOwner });
      });

      it("allowed tag succeeds via channel applyTags", async () => {
        const integFilter2 = await viem.deployContract("TagFilterPlugin", []);
        await contracts.ETSChannel.write.installPlugin([integFilter2.address, 2], { account: channelOwner });
        await contracts.ETSChannel.write.setPluginsEnabled([true], { account: channelOwner });

        // BLOCKLIST mode — #allowed is not listed, so it passes
        await integFilter2.write.setMode([contracts.ETSChannel.address, 1], { account: channelOwner });

        const integTagParams2 = {
          targetURI: "https://example.com/integ-tagfilter-allowed",
          tagStrings: ["#tagfilterpass"],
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
        const targetId = await contracts.ETSTarget.read.computeTargetId([
          "https://example.com/integ-tagfilter-allowed",
        ]);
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
        await contracts.ETSChannel.write.removePlugin([integFilter2.address], { account: channelOwner });
      });
    });

    describe("Multi-channel isolation", async () => {
      it("config on channel A does not affect channel B", async () => {
        const isoFilter = await viem.deployContract("TagFilterPlugin", []);

        // Configure channel A — BLOCKLIST, block #isolated
        await isoFilter.write.setMode([contracts.ETSChannel.address, 1], { account: channelOwner });
        await isoFilter.write.setTagListed([contracts.ETSChannel.address, "#isolated", true], {
          account: channelOwner,
        });

        // Channel A: #isolated is blocked
        try {
          await isoFilter.write.beforeAction([
            contracts.ETSChannel.address,
            accounts.User2.account.address,
            { ...tagParams, tagStrings: ["#isolated"] },
            0,
          ]);
          assert.fail("Should have reverted");
        } catch (error: any) {
          assert.ok(error.message.includes("TagBlocked"));
        }

        // Channel B: #isolated is NOT blocked (default ALLOWLIST, empty = wide open)
        await isoFilter.write.beforeAction([
          contracts.secondChannel.address,
          accounts.User2.account.address,
          { ...tagParams, tagStrings: ["#isolated"] },
          0,
        ]);
      });
    });
  });

  // ====================================================================
  // TargetFilterPlugin Tests
  // ====================================================================

  describe("TargetFilterPlugin", async () => {
    const targetFilter = await viem.deployContract("TargetFilterPlugin", []);

    describe("Plugin metadata", async () => {
      it("should return correct name", async () => {
        const name = await targetFilter.read.pluginName();
        assert.equal(name, "TargetFilterPlugin");
      });

      it("should return correct version", async () => {
        const version = await targetFilter.read.pluginVersion();
        assert.equal(version, "0.0.1");
      });

      it("should support IBeforeActionPlugin interface", async () => {
        const interfaceId = toFunctionSelector(
          "beforeAction(address,address,(string,string[],string,uint16,bytes),uint8)",
        );
        const supported = await targetFilter.read.supportsInterface([interfaceId]);
        assert.equal(supported, true);
      });

      it("should support IERC165 interface", async () => {
        const supported = await targetFilter.read.supportsInterface(["0x01ffc9a7"]);
        assert.equal(supported, true);
      });
    });

    describe("Default behavior (no prefixes = wide open)", async () => {
      it("should have zero prefixes initially", async () => {
        const count = await targetFilter.read.getPrefixCount([contracts.ETSChannel.address]);
        assert.equal(count, 0n);
      });

      it("should allow all targets when no prefixes set", async () => {
        await targetFilter.write.beforeAction([
          contracts.ETSChannel.address,
          accounts.User2.account.address,
          tagParams,
          0,
        ]);
      });
    });

    describe("Ownership validation", async () => {
      it("should revert when non-owner calls setPrefixes", async () => {
        try {
          await targetFilter.write.setPrefixes([contracts.ETSChannel.address, ["https://example.com"]], {
            account: accounts.User2.account,
          });
          assert.fail("Should have reverted");
        } catch (error: any) {
          assert.ok(error.message.includes("CallerNotChannelOwner"));
        }
      });
    });

    describe("Prefix matching", async () => {
      const prefixFilter = await viem.deployContract("TargetFilterPlugin", []);

      it("matching prefix allows target", async () => {
        await prefixFilter.write.setPrefixes([contracts.ETSChannel.address, ["https://example.com"]], {
          account: channelOwner,
        });

        // Target starts with prefix — should pass
        await prefixFilter.write.beforeAction([
          contracts.ETSChannel.address,
          accounts.User2.account.address,
          { ...tagParams, targetURI: "https://example.com/page" },
          0,
        ]);
      });

      it("non-matching prefix reverts with TargetNotAllowed", async () => {
        try {
          await prefixFilter.write.beforeAction([
            contracts.ETSChannel.address,
            accounts.User2.account.address,
            { ...tagParams, targetURI: "https://other.com/page" },
            0,
          ]);
          assert.fail("Should have reverted");
        } catch (error: any) {
          assert.ok(error.message.includes("TargetNotAllowed"));
        }
      });

      it("multiple prefixes: match any one = pass", async () => {
        await prefixFilter.write.setPrefixes(
          [contracts.ETSChannel.address, ["https://example.com", "https://allowed.com"]],
          { account: channelOwner },
        );

        // Matches second prefix
        await prefixFilter.write.beforeAction([
          contracts.ETSChannel.address,
          accounts.User2.account.address,
          { ...tagParams, targetURI: "https://allowed.com/path" },
          0,
        ]);
      });
    });

    describe("setPrefixes replaces entire list", async () => {
      const replaceFilter = await viem.deployContract("TargetFilterPlugin", []);

      it("new list replaces old list", async () => {
        await replaceFilter.write.setPrefixes([contracts.ETSChannel.address, ["https://old.com"]], {
          account: channelOwner,
        });
        let prefixes = await replaceFilter.read.getPrefixes([contracts.ETSChannel.address]);
        assert.equal(prefixes.length, 1);
        assert.equal(prefixes[0], "https://old.com");

        await replaceFilter.write.setPrefixes([contracts.ETSChannel.address, ["https://new.com", "https://also.com"]], {
          account: channelOwner,
        });
        prefixes = await replaceFilter.read.getPrefixes([contracts.ETSChannel.address]);
        assert.equal(prefixes.length, 2);
        assert.equal(prefixes[0], "https://new.com");
        assert.equal(prefixes[1], "https://also.com");

        // Old prefix should no longer work
        try {
          await replaceFilter.write.beforeAction([
            contracts.ETSChannel.address,
            accounts.User2.account.address,
            { ...tagParams, targetURI: "https://old.com/page" },
            0,
          ]);
          assert.fail("Should have reverted");
        } catch (error: any) {
          assert.ok(error.message.includes("TargetNotAllowed"));
        }
      });

      it("empty array clears prefixes (returns to wide open)", async () => {
        await replaceFilter.write.setPrefixes([contracts.ETSChannel.address, []], {
          account: channelOwner,
        });

        const count = await replaceFilter.read.getPrefixCount([contracts.ETSChannel.address]);
        assert.equal(count, 0n);

        // Any target should pass now
        await replaceFilter.write.beforeAction([
          contracts.ETSChannel.address,
          accounts.User2.account.address,
          { ...tagParams, targetURI: "https://anything.com/whatever" },
          0,
        ]);
      });
    });

    describe("MAX_PREFIXES cap", async () => {
      const capFilter = await viem.deployContract("TargetFilterPlugin", []);

      it("21 prefixes reverts with TooManyPrefixes", async () => {
        const tooMany = Array.from({ length: 21 }, (_, i) => `https://prefix${i}.com`);
        try {
          await capFilter.write.setPrefixes([contracts.ETSChannel.address, tooMany], {
            account: channelOwner,
          });
          assert.fail("Should have reverted");
        } catch (error: any) {
          assert.ok(error.message.includes("TooManyPrefixes"));
        }
      });

      it("20 prefixes succeeds", async () => {
        const exactly20 = Array.from({ length: 20 }, (_, i) => `https://prefix${i}.com`);
        await capFilter.write.setPrefixes([contracts.ETSChannel.address, exactly20], {
          account: channelOwner,
        });

        const count = await capFilter.read.getPrefixCount([contracts.ETSChannel.address]);
        assert.equal(count, 20n);
      });
    });

    describe("REMOVE action bypass", async () => {
      it("REMOVE skips filter (allows removal on non-matching target)", async () => {
        const removeTarget = await viem.deployContract("TargetFilterPlugin", []);
        await removeTarget.write.setPrefixes([contracts.ETSChannel.address, ["https://allowed.com"]], {
          account: channelOwner,
        });

        // APPEND with non-matching target should revert
        try {
          await removeTarget.write.beforeAction([
            contracts.ETSChannel.address,
            accounts.User2.account.address,
            { ...tagParams, targetURI: "https://blocked.com/page" },
            0, // APPEND
          ]);
          assert.fail("Should have reverted");
        } catch (error: any) {
          assert.ok(error.message.includes("TargetNotAllowed"));
        }

        // REMOVE should succeed (REMOVE skips filter)
        await removeTarget.write.beforeAction([
          contracts.ETSChannel.address,
          accounts.User2.account.address,
          { ...tagParams, targetURI: "https://blocked.com/page" },
          2, // REMOVE
        ]);
      });
    });

    describe("Empty prefix guard", async () => {
      it("rejects empty prefix strings", async () => {
        const emptyPrefixFilter = await viem.deployContract("TargetFilterPlugin", []);
        try {
          await emptyPrefixFilter.write.setPrefixes([contracts.ETSChannel.address, ["https://good.com", ""]], {
            account: channelOwner,
          });
          assert.fail("Should have reverted");
        } catch (error: any) {
          assert.ok(error.message.includes("EmptyPrefix"));
        }
      });

      it("all-valid prefixes succeed", async () => {
        const validFilter = await viem.deployContract("TargetFilterPlugin", []);
        await validFilter.write.setPrefixes([contracts.ETSChannel.address, ["https://a.com", "https://b.com"]], {
          account: channelOwner,
        });
        const count = await validFilter.read.getPrefixCount([contracts.ETSChannel.address]);
        assert.equal(count, 2n);
      });
    });

    describe("Event emission", async () => {
      it("emits PrefixesUpdated on setPrefixes", async () => {
        const eventTarget = await viem.deployContract("TargetFilterPlugin", []);
        const txHash = await eventTarget.write.setPrefixes(
          [contracts.ETSChannel.address, ["https://a.com", "https://b.com"]],
          { account: channelOwner },
        );
        const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
        const logs = parseEventLogs({ abi: eventTarget.abi, logs: receipt.logs });
        const event = logs.find((log: any) => log.eventName === "PrefixesUpdated");
        assert.ok(event, "PrefixesUpdated event should be emitted");
        assert.equal((event.args as any).channel.toLowerCase(), contracts.ETSChannel.address.toLowerCase());
        assert.equal((event.args as any).count, 2n);
      });
    });

    describe("Integration with ETSChannel", async () => {
      it("non-matching target reverts via channel applyTags", async () => {
        const integTarget = await viem.deployContract("TargetFilterPlugin", []);
        await contracts.ETSChannel.write.installPlugin([integTarget.address, 2], { account: channelOwner });
        await contracts.ETSChannel.write.setPluginsEnabled([true], { account: channelOwner });

        await integTarget.write.setPrefixes([contracts.ETSChannel.address, ["https://allowed.org"]], {
          account: channelOwner,
        });

        const integTagParams = {
          targetURI: "https://blocked.org/page",
          tagStrings: ["#targetfail"],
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
          assert.ok(error.message.includes("TargetNotAllowed"));
        }

        // Clean up
        await contracts.ETSChannel.write.setPluginsEnabled([false], { account: channelOwner });
        await contracts.ETSChannel.write.removePlugin([integTarget.address], { account: channelOwner });
      });

      it("matching target succeeds via channel applyTags", async () => {
        const integTarget2 = await viem.deployContract("TargetFilterPlugin", []);
        await contracts.ETSChannel.write.installPlugin([integTarget2.address, 2], { account: channelOwner });
        await contracts.ETSChannel.write.setPluginsEnabled([true], { account: channelOwner });

        await integTarget2.write.setPrefixes([contracts.ETSChannel.address, ["https://approved.org"]], {
          account: channelOwner,
        });

        const integTagParams2 = {
          targetURI: "https://approved.org/article",
          tagStrings: ["#targetpass"],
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

        // Clean up
        await contracts.ETSChannel.write.setPluginsEnabled([false], { account: channelOwner });
        await contracts.ETSChannel.write.removePlugin([integTarget2.address], { account: channelOwner });
      });
    });

    describe("Multi-channel isolation", async () => {
      it("prefixes on channel A do not affect channel B", async () => {
        const isoTarget = await viem.deployContract("TargetFilterPlugin", []);

        // Configure channel A with prefixes
        await isoTarget.write.setPrefixes([contracts.ETSChannel.address, ["https://only-a.com"]], {
          account: channelOwner,
        });

        // Channel A: non-matching target reverts
        try {
          await isoTarget.write.beforeAction([
            contracts.ETSChannel.address,
            accounts.User2.account.address,
            { ...tagParams, targetURI: "https://other.com/page" },
            0,
          ]);
          assert.fail("Should have reverted");
        } catch (error: any) {
          assert.ok(error.message.includes("TargetNotAllowed"));
        }

        // Channel B: no prefixes = wide open
        await isoTarget.write.beforeAction([
          contracts.secondChannel.address,
          accounts.User2.account.address,
          { ...tagParams, targetURI: "https://other.com/page" },
          0,
        ]);
      });
    });
  });

  // ====================================================================
  // RateLimiterPlugin Tests
  // ====================================================================

  describe("RateLimiterPlugin", async () => {
    const rateLimiter = await viem.deployContract("RateLimiterPlugin", []);

    // Fund and impersonate channel contracts for direct beforeAction calls.
    // RateLimiterPlugin validates msg.sender == _channel to prevent griefing.
    for (const addr of [contracts.ETSChannel.address, contracts.secondChannel.address]) {
      await publicClient.request({
        method: "hardhat_setBalance" as any,
        params: [addr, "0x56BC75E2D63100000"], // 100 ETH
      });
      await publicClient.request({
        method: "hardhat_impersonateAccount" as any,
        params: [addr],
      });
    }

    describe("Plugin metadata", async () => {
      it("should return correct name", async () => {
        const name = await rateLimiter.read.pluginName();
        assert.equal(name, "RateLimiterPlugin");
      });

      it("should return correct version", async () => {
        const version = await rateLimiter.read.pluginVersion();
        assert.equal(version, "0.0.1");
      });

      it("should support IBeforeActionPlugin interface", async () => {
        const interfaceId = toFunctionSelector(
          "beforeAction(address,address,(string,string[],string,uint16,bytes),uint8)",
        );
        const supported = await rateLimiter.read.supportsInterface([interfaceId]);
        assert.equal(supported, true);
      });

      it("should support IERC165 interface", async () => {
        const supported = await rateLimiter.read.supportsInterface(["0x01ffc9a7"]);
        assert.equal(supported, true);
      });
    });

    describe("Default behavior (maxTags=0 = disabled)", async () => {
      it("should default to disabled (maxTags=0)", async () => {
        const [maxTags, windowSeconds] = await rateLimiter.read.getConfig([contracts.ETSChannel.address]);
        assert.equal(maxTags, 0n);
        assert.equal(windowSeconds, 0n);
      });

      it("should allow all tags when disabled", async () => {
        await rateLimiter.write.beforeAction([
          contracts.ETSChannel.address,
          accounts.User2.account.address,
          tagParams,
          0,
        ]);
      });

      it("getRemainingTags returns max uint256 when disabled", async () => {
        const remaining = await rateLimiter.read.getRemainingTags([
          contracts.ETSChannel.address,
          accounts.User2.account.address,
        ]);
        assert.equal(remaining, 2n ** 256n - 1n);
      });
    });

    describe("Ownership validation", async () => {
      it("should revert when non-owner calls setRateLimit", async () => {
        try {
          await rateLimiter.write.setRateLimit([contracts.ETSChannel.address, 10n, 3600n], {
            account: accounts.User2.account,
          });
          assert.fail("Should have reverted");
        } catch (error: any) {
          assert.ok(error.message.includes("CallerNotChannelOwner"));
        }
      });
    });

    describe("Rate limiting behavior", async () => {
      const limitPlugin = await viem.deployContract("RateLimiterPlugin", []);

      it("allows tags within limit", async () => {
        // Set limit: 3 tags per 3600 seconds
        await limitPlugin.write.setRateLimit([contracts.ETSChannel.address, 3n, 3600n], {
          account: channelOwner,
        });

        // 2 tags should pass (count = 2)
        await limitPlugin.write.beforeAction(
          [
            contracts.ETSChannel.address,
            accounts.User2.account.address,
            { ...tagParams, tagStrings: ["#rate1", "#rate2"] },
            0, // APPEND
          ],
          { account: contracts.ETSChannel.address },
        );

        // 1 more tag should pass (count = 3, at limit)
        await limitPlugin.write.beforeAction(
          [contracts.ETSChannel.address, accounts.User2.account.address, { ...tagParams, tagStrings: ["#rate3"] }, 0],
          { account: contracts.ETSChannel.address },
        );
      });

      it("reverts when exceeding limit", async () => {
        // Already at count=3 from above; 1 more should revert
        try {
          await limitPlugin.write.beforeAction(
            [contracts.ETSChannel.address, accounts.User2.account.address, { ...tagParams, tagStrings: ["#rate4"] }, 0],
            { account: contracts.ETSChannel.address },
          );
          assert.fail("Should have reverted");
        } catch (error: any) {
          assert.ok(error.message.includes("RateLimitExceeded"));
        }
      });

      it("2+2 > 3 reverts, 2+1 = 3 passes", async () => {
        const freshLimit = await viem.deployContract("RateLimiterPlugin", []);
        await freshLimit.write.setRateLimit([contracts.ETSChannel.address, 3n, 3600n], {
          account: channelOwner,
        });

        // 2 tags pass (count = 2)
        await freshLimit.write.beforeAction(
          [contracts.ETSChannel.address, accounts.User3.account.address, { ...tagParams, tagStrings: ["#a", "#b"] }, 0],
          { account: contracts.ETSChannel.address },
        );

        // 2 more = 4 > 3, reverts
        try {
          await freshLimit.write.beforeAction(
            [
              contracts.ETSChannel.address,
              accounts.User3.account.address,
              { ...tagParams, tagStrings: ["#c", "#d"] },
              0,
            ],
            { account: contracts.ETSChannel.address },
          );
          assert.fail("Should have reverted");
        } catch (error: any) {
          assert.ok(error.message.includes("RateLimitExceeded"));
        }
      });
    });

    describe("Window expiration", async () => {
      it("count resets after window expires", async () => {
        const windowPlugin = await viem.deployContract("RateLimiterPlugin", []);
        // 2 tags per 60 seconds
        await windowPlugin.write.setRateLimit([contracts.ETSChannel.address, 2n, 60n], {
          account: channelOwner,
        });

        // Use up the quota (2 tags)
        await windowPlugin.write.beforeAction(
          [
            contracts.ETSChannel.address,
            accounts.User2.account.address,
            { ...tagParams, tagStrings: ["#w1", "#w2"] },
            0,
          ],
          { account: contracts.ETSChannel.address },
        );

        // Should be at limit now
        try {
          await windowPlugin.write.beforeAction(
            [contracts.ETSChannel.address, accounts.User2.account.address, { ...tagParams, tagStrings: ["#w3"] }, 0],
            { account: contracts.ETSChannel.address },
          );
          assert.fail("Should have reverted");
        } catch (error: any) {
          assert.ok(error.message.includes("RateLimitExceeded"));
        }

        // Advance time by 61 seconds (past the 60-second window)
        await publicClient.request({ method: "evm_increaseTime" as any, params: [61] });
        await publicClient.request({ method: "evm_mine" as any, params: [] });

        // Should pass now — window reset
        await windowPlugin.write.beforeAction(
          [contracts.ETSChannel.address, accounts.User2.account.address, { ...tagParams, tagStrings: ["#w3"] }, 0],
          { account: contracts.ETSChannel.address },
        );
      });
    });

    describe("REMOVE actions skipped", async () => {
      it("REMOVE does not count toward limit", async () => {
        const removePlugin = await viem.deployContract("RateLimiterPlugin", []);
        await removePlugin.write.setRateLimit([contracts.ETSChannel.address, 2n, 3600n], {
          account: channelOwner,
        });

        // REMOVE 5 tags — should not count (no caller validation for REMOVE)
        await removePlugin.write.beforeAction([
          contracts.ETSChannel.address,
          accounts.User2.account.address,
          { ...tagParams, tagStrings: ["#r1", "#r2", "#r3", "#r4", "#r5"] },
          2, // REMOVE
        ]);

        // Can still APPEND 2 tags (full quota)
        await removePlugin.write.beforeAction(
          [
            contracts.ETSChannel.address,
            accounts.User2.account.address,
            { ...tagParams, tagStrings: ["#a1", "#a2"] },
            0, // APPEND
          ],
          { account: contracts.ETSChannel.address },
        );
      });
    });

    describe("setRateLimit validation", async () => {
      it("maxTags > 0 with windowSeconds = 0 reverts", async () => {
        const valPlugin = await viem.deployContract("RateLimiterPlugin", []);
        try {
          await valPlugin.write.setRateLimit([contracts.ETSChannel.address, 5n, 0n], {
            account: channelOwner,
          });
          assert.fail("Should have reverted");
        } catch (error: any) {
          assert.ok(error.message.includes("InvalidWindowSeconds"));
        }
      });

      it("maxTags = 0 with windowSeconds = 0 succeeds (disabling)", async () => {
        const valPlugin2 = await viem.deployContract("RateLimiterPlugin", []);
        await valPlugin2.write.setRateLimit([contracts.ETSChannel.address, 0n, 0n], {
          account: channelOwner,
        });
        const [maxTags, windowSeconds] = await valPlugin2.read.getConfig([contracts.ETSChannel.address]);
        assert.equal(maxTags, 0n);
        assert.equal(windowSeconds, 0n);
      });
    });

    describe("getRemainingTags accuracy", async () => {
      it("returns correct remaining after partial usage", async () => {
        const viewPlugin = await viem.deployContract("RateLimiterPlugin", []);
        await viewPlugin.write.setRateLimit([contracts.ETSChannel.address, 5n, 3600n], {
          account: channelOwner,
        });

        // Use 2 of 5
        await viewPlugin.write.beforeAction(
          [
            contracts.ETSChannel.address,
            accounts.User2.account.address,
            { ...tagParams, tagStrings: ["#v1", "#v2"] },
            0,
          ],
          { account: contracts.ETSChannel.address },
        );

        const remaining = await viewPlugin.read.getRemainingTags([
          contracts.ETSChannel.address,
          accounts.User2.account.address,
        ]);
        assert.equal(remaining, 3n);
      });
    });

    describe("Per-tagger isolation", async () => {
      it("User2 and User3 have independent limits", async () => {
        const taggerIso = await viem.deployContract("RateLimiterPlugin", []);
        await taggerIso.write.setRateLimit([contracts.ETSChannel.address, 2n, 3600n], {
          account: channelOwner,
        });

        // User2 uses full quota
        await taggerIso.write.beforeAction(
          [
            contracts.ETSChannel.address,
            accounts.User2.account.address,
            { ...tagParams, tagStrings: ["#t1", "#t2"] },
            0,
          ],
          { account: contracts.ETSChannel.address },
        );

        // User2 is at limit
        try {
          await taggerIso.write.beforeAction(
            [contracts.ETSChannel.address, accounts.User2.account.address, { ...tagParams, tagStrings: ["#t3"] }, 0],
            { account: contracts.ETSChannel.address },
          );
          assert.fail("Should have reverted");
        } catch (error: any) {
          assert.ok(error.message.includes("RateLimitExceeded"));
        }

        // User3 still has full quota
        await taggerIso.write.beforeAction(
          [
            contracts.ETSChannel.address,
            accounts.User3.account.address,
            { ...tagParams, tagStrings: ["#t1", "#t2"] },
            0,
          ],
          { account: contracts.ETSChannel.address },
        );
      });
    });

    describe("Integration with ETSChannel", async () => {
      it("rate limit exceeded reverts via channel applyTags", async () => {
        const integRate = await viem.deployContract("RateLimiterPlugin", []);
        await contracts.ETSChannel.write.installPlugin([integRate.address, 2], { account: channelOwner });
        await contracts.ETSChannel.write.setPluginsEnabled([true], { account: channelOwner });

        // 1 tag per 3600 seconds
        await integRate.write.setRateLimit([contracts.ETSChannel.address, 1n, 3600n], {
          account: channelOwner,
        });

        // First tag succeeds
        const integTagParams = {
          targetURI: "https://example.com/integ-ratelimit1",
          tagStrings: ["#ratelimit1"],
          recordType: "bookmark",
          enrich: false,
        };

        await writeImplicitSelfTags({
          contracts,
          publicClient,
          method: "applyTags",
          inputs: [integTagParams],
          account: accounts.User4.account,
        });

        // Second tag reverts
        const integTagParams2 = {
          targetURI: "https://example.com/integ-ratelimit2",
          tagStrings: ["#ratelimit2"],
          recordType: "bookmark",
          enrich: false,
        };

        try {
          await writeImplicitSelfTags({
            contracts,
            publicClient,
            method: "applyTags",
            inputs: [integTagParams2],
            account: accounts.User4.account,
          });
          assert.fail("Should have reverted");
        } catch (error: any) {
          assert.ok(error.message.includes("RateLimitExceeded"));
        }

        // Clean up
        await contracts.ETSChannel.write.setPluginsEnabled([false], { account: channelOwner });
        await contracts.ETSChannel.write.removePlugin([integRate.address], { account: channelOwner });
      });
    });

    describe("Caller validation", async () => {
      it("reverts when non-channel calls beforeAction", async () => {
        const guardPlugin = await viem.deployContract("RateLimiterPlugin", []);
        await guardPlugin.write.setRateLimit([contracts.ETSChannel.address, 5n, 3600n], {
          account: channelOwner,
        });

        // Call from User2 (not the channel) — should revert
        try {
          await guardPlugin.write.beforeAction(
            [
              contracts.ETSChannel.address,
              accounts.User2.account.address,
              tagParams,
              0, // APPEND
            ],
            { account: accounts.User2.account },
          );
          assert.fail("Should have reverted");
        } catch (error: any) {
          assert.ok(error.message.includes("CallerNotChannel"));
        }
      });

      it("succeeds when channel calls beforeAction", async () => {
        const guardPlugin2 = await viem.deployContract("RateLimiterPlugin", []);
        await guardPlugin2.write.setRateLimit([contracts.ETSChannel.address, 5n, 3600n], {
          account: channelOwner,
        });

        // Call from channel (impersonated) — should succeed
        await guardPlugin2.write.beforeAction(
          [contracts.ETSChannel.address, accounts.User2.account.address, tagParams, 0],
          { account: contracts.ETSChannel.address },
        );
      });
    });

    describe("REPLACE action", async () => {
      it("REPLACE counts toward limit like APPEND", async () => {
        const replacePlugin = await viem.deployContract("RateLimiterPlugin", []);
        await replacePlugin.write.setRateLimit([contracts.ETSChannel.address, 2n, 3600n], {
          account: channelOwner,
        });

        // REPLACE with 2 tags (count = 2, at limit)
        await replacePlugin.write.beforeAction(
          [
            contracts.ETSChannel.address,
            accounts.User2.account.address,
            { ...tagParams, tagStrings: ["#rep1", "#rep2"] },
            1, // REPLACE
          ],
          { account: contracts.ETSChannel.address },
        );

        // 1 more REPLACE exceeds limit
        try {
          await replacePlugin.write.beforeAction(
            [
              contracts.ETSChannel.address,
              accounts.User2.account.address,
              { ...tagParams, tagStrings: ["#rep3"] },
              1, // REPLACE
            ],
            { account: contracts.ETSChannel.address },
          );
          assert.fail("Should have reverted");
        } catch (error: any) {
          assert.ok(error.message.includes("RateLimitExceeded"));
        }
      });
    });

    describe("Event emission", async () => {
      it("emits RateLimitChanged on setRateLimit", async () => {
        const eventLimiter = await viem.deployContract("RateLimiterPlugin", []);
        const txHash = await eventLimiter.write.setRateLimit([contracts.ETSChannel.address, 10n, 3600n], {
          account: channelOwner,
        });
        const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
        const logs = parseEventLogs({ abi: eventLimiter.abi, logs: receipt.logs });
        const event = logs.find((log: any) => log.eventName === "RateLimitChanged");
        assert.ok(event, "RateLimitChanged event should be emitted");
        assert.equal((event.args as any).channel.toLowerCase(), contracts.ETSChannel.address.toLowerCase());
        assert.equal((event.args as any).maxTags, 10n);
        assert.equal((event.args as any).windowSeconds, 3600n);
      });
    });

    describe("Multi-channel isolation", async () => {
      it("rate limit on channel A does not affect channel B", async () => {
        const isoRate = await viem.deployContract("RateLimiterPlugin", []);
        await isoRate.write.setRateLimit([contracts.ETSChannel.address, 1n, 3600n], {
          account: channelOwner,
        });

        // Use up quota on channel A
        await isoRate.write.beforeAction(
          [contracts.ETSChannel.address, accounts.User2.account.address, { ...tagParams, tagStrings: ["#iso1"] }, 0],
          { account: contracts.ETSChannel.address },
        );

        // Channel A: at limit
        try {
          await isoRate.write.beforeAction(
            [contracts.ETSChannel.address, accounts.User2.account.address, { ...tagParams, tagStrings: ["#iso2"] }, 0],
            { account: contracts.ETSChannel.address },
          );
          assert.fail("Should have reverted");
        } catch (error: any) {
          assert.ok(error.message.includes("RateLimitExceeded"));
        }

        // Channel B: disabled (maxTags=0), wide open
        await isoRate.write.beforeAction([
          contracts.secondChannel.address,
          accounts.User2.account.address,
          { ...tagParams, tagStrings: ["#iso2"] },
          0,
        ]);
      });
    });
  });
});
