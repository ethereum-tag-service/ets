import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { hashExtendedTagExecutionPayload } from "@ethereum-tag-service/channel-api-types";
import { zeroAddress } from "viem";
import { loadETSCoreFixture } from "./fixtures/etsCoreFixture.js";
import { toExtendedPayload } from "./helpers/channelApi.js";

describe("ETS Channel Plugins", async () => {
  const { accounts, contracts, taggingFee, viem, publicClient } = await loadETSCoreFixture();

  // Channel owner is ETSPlatform (created the channel in fixture)
  const channelOwner = accounts.ETSPlatform.account;

  // Helper: standard tagging record for tests
  const tagParams = {
    targetURI: "https://example.com",
    tagStrings: ["#plugin", "#test"],
    recordType: "bookmark",
    enrich: false,
  };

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
    return toExtendedPayload(inputs);
  }

  function actionForMethod(method: "applyTags" | "replaceTags" | "removeTags") {
    if (method === "replaceTags") return 1;
    if (method === "removeTags") return 2;
    return 0;
  }

  async function writeImplicitSelfTags(
    method: "applyTags" | "replaceTags" | "removeTags",
    inputs: any[],
    account: typeof accounts.User1.account,
  ) {
    const payload = toPayload(inputs);
    const block = await publicClient.getBlock();
    const chainId = await publicClient.getChainId();
    const request = {
      requestVersion: 1,
      channel: contracts.ETSChannel.address,
      action: actionForMethod(method),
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

    return contracts.ETSChannel.write[method]([request, payload, emptyAuth], {
      account,
      value: quote.totalFeeWei,
    });
  }

  describe("Version", async () => {
    it("should return 0.1.0", async () => {
      const ver = await contracts.ETSChannel.read.version();
      assert.equal(ver, "0.1.0");
    });
  });

  describe("Plugin installation", async () => {
    // Deploy fresh plugins for installation tests to avoid conflicts
    const freshAccessGate = await viem.deployContract("MockAccessGatePlugin", [true]);

    it("should install an access gate plugin", async () => {
      await contracts.ETSChannel.write.installPlugin(
        [freshAccessGate.address, 0], // HookType.ACCESS_GATE = 0
        { account: channelOwner },
      );
      const installed = await contracts.ETSChannel.read.isPluginInstalled([freshAccessGate.address]);
      assert.equal(installed, true);

      const plugins = await contracts.ETSChannel.read.getInstalledPlugins([0]);
      // Default TaggerGatePlugin is also installed, so array has 2+ entries
      assert.ok(plugins.length >= 2, "Should have at least 2 access gate plugins (default + new)");
      const found = plugins.some((p: string) => p.toLowerCase() === freshAccessGate.address.toLowerCase());
      assert.equal(found, true, "freshAccessGate should be in the installed plugins");
    });

    it("should revert when installing a plugin that is already installed", async () => {
      try {
        await contracts.ETSChannel.write.installPlugin([freshAccessGate.address, 0], { account: channelOwner });
        assert.fail("Should have reverted");
      } catch (error: any) {
        assert.ok(error.message.includes("PluginAlreadyInstalled"));
      }
    });

    it("should revert when installing a plugin with wrong hook-specific interface", async () => {
      // Deploy a fresh access gate and try to install it as a FEE plugin
      const wrongHookPlugin = await viem.deployContract("MockAccessGatePlugin", [true]);
      try {
        await contracts.ETSChannel.write.installPlugin(
          [wrongHookPlugin.address, 1], // HookType.FEE = 1, but plugin implements IAccessGatePlugin
          { account: channelOwner },
        );
        assert.fail("Should have reverted");
      } catch (error: any) {
        assert.ok(error.message.includes("PluginInterfaceNotSupported"));
      }
    });

    it("should revert when a contract with no ERC-165 support is installed", async () => {
      // Use a random address that doesn't support interfaces
      // Deploy WETH as a non-plugin contract
      const nonPlugin = contracts.WETH.address;
      try {
        await contracts.ETSChannel.write.installPlugin([nonPlugin, 0], { account: channelOwner });
        assert.fail("Should have reverted");
      } catch (error: any) {
        assert.ok(error.message.includes("PluginInterfaceNotSupported") || error.message.includes("revert"));
      }
    });

    it("should revert when non-owner tries to install", async () => {
      const anotherGate = await viem.deployContract("MockAccessGatePlugin", [true]);
      try {
        await contracts.ETSChannel.write.installPlugin([anotherGate.address, 0], { account: accounts.User2.account });
        assert.fail("Should have reverted");
      } catch (error: any) {
        assert.ok(error.message.includes("Ownable") || error.message.includes("revert"));
      }
    });
  });

  describe("Plugin removal", async () => {
    const gateToRemove = await viem.deployContract("MockAccessGatePlugin", [true]);

    it("should remove an installed plugin", async () => {
      await contracts.ETSChannel.write.installPlugin([gateToRemove.address, 0], { account: channelOwner });
      assert.equal(await contracts.ETSChannel.read.isPluginInstalled([gateToRemove.address]), true);

      await contracts.ETSChannel.write.removePlugin([gateToRemove.address], { account: channelOwner });
      assert.equal(await contracts.ETSChannel.read.isPluginInstalled([gateToRemove.address]), false);
    });

    it("should revert when removing a plugin that is not installed", async () => {
      try {
        await contracts.ETSChannel.write.removePlugin([gateToRemove.address], { account: channelOwner });
        assert.fail("Should have reverted");
      } catch (error: any) {
        assert.ok(error.message.includes("PluginNotInstalled"));
      }
    });

    it("swap-and-pop maintains correct array", async () => {
      const gate1 = await viem.deployContract("MockAccessGatePlugin", [true]);
      const gate2 = await viem.deployContract("MockAccessGatePlugin", [true]);
      const gate3 = await viem.deployContract("MockAccessGatePlugin", [true]);

      await contracts.ETSChannel.write.installPlugin([gate1.address, 0], { account: channelOwner });
      await contracts.ETSChannel.write.installPlugin([gate2.address, 0], { account: channelOwner });
      await contracts.ETSChannel.write.installPlugin([gate3.address, 0], { account: channelOwner });

      // Remove gate1 (first element) - gate3 should take its place
      await contracts.ETSChannel.write.removePlugin([gate1.address], { account: channelOwner });

      const plugins = await contracts.ETSChannel.read.getInstalledPlugins([0]);
      // gate3 replaced gate1, gate2 stays
      assert.equal(plugins.length >= 2, true);
      // gate1 should not be in the array
      const found = plugins.some((p: string) => p.toLowerCase() === gate1.address.toLowerCase());
      assert.equal(found, false);

      // Clean up
      await contracts.ETSChannel.write.removePlugin([gate2.address], { account: channelOwner });
      await contracts.ETSChannel.write.removePlugin([gate3.address], { account: channelOwner });
    });
  });

  describe("Plugin reordering", async () => {
    const reorderGate1 = await viem.deployContract("MockAccessGatePlugin", [true]);
    const reorderGate2 = await viem.deployContract("MockAccessGatePlugin", [true]);

    it("should reorder plugins", async () => {
      await contracts.ETSChannel.write.installPlugin([reorderGate1.address, 0], { account: channelOwner });
      await contracts.ETSChannel.write.installPlugin([reorderGate2.address, 0], { account: channelOwner });

      // Original order: [gate1, gate2]
      let plugins = await contracts.ETSChannel.read.getInstalledPlugins([0]);
      // Find just these two in the array
      const idx1Before = plugins.findIndex((p: string) => p.toLowerCase() === reorderGate1.address.toLowerCase());
      const idx2Before = plugins.findIndex((p: string) => p.toLowerCase() === reorderGate2.address.toLowerCase());
      assert.ok(idx1Before < idx2Before, "gate1 should be before gate2 initially");

      // Reorder: swap their positions - but we need to pass the full array for this hookType
      // We need to get the current array, reverse order of our two plugins
      const currentPlugins = [...plugins] as `0x${string}`[];
      // Swap positions of gate1 and gate2
      [currentPlugins[idx1Before], currentPlugins[idx2Before]] = [
        currentPlugins[idx2Before],
        currentPlugins[idx1Before],
      ];

      await contracts.ETSChannel.write.reorderPlugins([0, currentPlugins], { account: channelOwner });

      plugins = await contracts.ETSChannel.read.getInstalledPlugins([0]);
      const idx1After = plugins.findIndex((p: string) => p.toLowerCase() === reorderGate1.address.toLowerCase());
      const idx2After = plugins.findIndex((p: string) => p.toLowerCase() === reorderGate2.address.toLowerCase());
      assert.ok(idx1After > idx2After, "gate1 should be after gate2 after reorder");

      // Clean up
      await contracts.ETSChannel.write.removePlugin([reorderGate1.address], { account: channelOwner });
      await contracts.ETSChannel.write.removePlugin([reorderGate2.address], { account: channelOwner });
    });

    it("should revert on wrong length", async () => {
      const rGate = await viem.deployContract("MockAccessGatePlugin", [true]);
      await contracts.ETSChannel.write.installPlugin([rGate.address, 0], { account: channelOwner });

      try {
        // Pass empty array instead of array with 1 element
        await contracts.ETSChannel.write.reorderPlugins([0, []], { account: channelOwner });
        assert.fail("Should have reverted");
      } catch (error: any) {
        assert.ok(error.message.includes("PluginArrayLengthMismatch"));
      }

      await contracts.ETSChannel.write.removePlugin([rGate.address], { account: channelOwner });
    });

    it("should revert on duplicates", async () => {
      // Use BEFORE hook type (2) to avoid leftover plugins from other tests
      const dBefore1 = await viem.deployContract("MockBeforeActionPlugin", [false]);
      const dBefore2 = await viem.deployContract("MockBeforeActionPlugin", [false]);
      await contracts.ETSChannel.write.installPlugin([dBefore1.address, 2], { account: channelOwner });
      await contracts.ETSChannel.write.installPlugin([dBefore2.address, 2], { account: channelOwner });

      try {
        const plugins = await contracts.ETSChannel.read.getInstalledPlugins([2]);
        // Build a duped array of same length but with duplicate first element
        const duped = Array(plugins.length).fill(plugins[0]) as `0x${string}`[];
        await contracts.ETSChannel.write.reorderPlugins([2, duped], { account: channelOwner });
        assert.fail("Should have reverted");
      } catch (error: any) {
        assert.ok(error.message.includes("DuplicateInReorder"));
      }

      await contracts.ETSChannel.write.removePlugin([dBefore1.address], { account: channelOwner });
      await contracts.ETSChannel.write.removePlugin([dBefore2.address], { account: channelOwner });
    });

    it("should revert when non-owner tries to reorder", async () => {
      try {
        await contracts.ETSChannel.write.reorderPlugins([0, []], { account: accounts.User2.account });
        assert.fail("Should have reverted");
      } catch (error: any) {
        assert.ok(error.message.includes("Ownable") || error.message.includes("revert"));
      }
    });
  });

  describe("Plugin enable/disable", async () => {
    it("should toggle pluginsEnabled", async () => {
      // Channels now start with pluginsEnabled=true (default plugins installed)
      assert.equal(await contracts.ETSChannel.read.pluginsEnabled(), true);

      await contracts.ETSChannel.write.setPluginsEnabled([false], { account: channelOwner });
      assert.equal(await contracts.ETSChannel.read.pluginsEnabled(), false);

      await contracts.ETSChannel.write.setPluginsEnabled([true], { account: channelOwner });
      assert.equal(await contracts.ETSChannel.read.pluginsEnabled(), true);
    });

    it("hooks skip when plugins disabled", async () => {
      // Install an access gate that blocks everyone
      const blockingGate = await viem.deployContract("MockAccessGatePlugin", [false]);
      await contracts.ETSChannel.write.installPlugin([blockingGate.address, 0], { account: channelOwner });

      // Plugins disabled - tagging should still succeed
      await contracts.ETSChannel.write.setPluginsEnabled([false], { account: channelOwner });
      await writeImplicitSelfTags("applyTags", [tagParams], accounts.User2.account);

      // Clean up
      await contracts.ETSChannel.write.removePlugin([blockingGate.address], { account: channelOwner });
    });
  });

  describe("Plugin config", async () => {
    it("should store and retrieve config", async () => {
      const cfgPlugin = await viem.deployContract("MockAccessGatePlugin", [true]);
      await contracts.ETSChannel.write.installPlugin([cfgPlugin.address, 0], { account: channelOwner });

      const configValue = "0x0000000000000000000000000000000000000000000000000000000000000042" as `0x${string}`;
      await contracts.ETSChannel.write.setPluginConfig([cfgPlugin.address, configValue], { account: channelOwner });

      const stored = await contracts.ETSChannel.read.getPluginConfig([cfgPlugin.address]);
      assert.equal(stored, configValue);

      // Clean up
      await contracts.ETSChannel.write.removePlugin([cfgPlugin.address], { account: channelOwner });
    });

    it("should revert when setting config for not-installed plugin", async () => {
      const configValue = "0x0000000000000000000000000000000000000000000000000000000000000001" as `0x${string}`;
      try {
        await contracts.ETSChannel.write.setPluginConfig(["0x0000000000000000000000000000000000000099", configValue], {
          account: channelOwner,
        });
        assert.fail("Should have reverted");
      } catch (error: any) {
        assert.ok(error.message.includes("PluginNotInstalled"));
      }
    });
  });

  describe("Access gate dispatch", async () => {
    it("should block a tagger via access gate", async () => {
      const gate = await viem.deployContract("MockAccessGatePlugin", [true]);
      await contracts.ETSChannel.write.installPlugin([gate.address, 0], { account: channelOwner });
      await contracts.ETSChannel.write.setPluginsEnabled([true], { account: channelOwner });

      // Block User2
      await gate.write.setBlockedTagger([accounts.User2.account.address, true]);

      try {
        await writeImplicitSelfTags("applyTags", [tagParams], accounts.User2.account);
        assert.fail("Should have reverted");
      } catch (error: any) {
        assert.ok(error.message.includes("AccessGateDenied"));
      }

      // Clean up
      await contracts.ETSChannel.write.setPluginsEnabled([false], { account: channelOwner });
      await contracts.ETSChannel.write.removePlugin([gate.address], { account: channelOwner });
    });

    it("should allow a non-blocked tagger", async () => {
      const gate = await viem.deployContract("MockAccessGatePlugin", [true]);
      await contracts.ETSChannel.write.installPlugin([gate.address, 0], { account: channelOwner });
      await contracts.ETSChannel.write.setPluginsEnabled([true], { account: channelOwner });

      // User4 is not blocked - should succeed
      const tagParams2 = {
        targetURI: "https://allowed.com",
        tagStrings: ["#allowed"],
        recordType: "bookmark",
        enrich: false,
      };
      await writeImplicitSelfTags("applyTags", [tagParams2], accounts.User4.account);

      // Clean up
      await contracts.ETSChannel.write.setPluginsEnabled([false], { account: channelOwner });
      await contracts.ETSChannel.write.removePlugin([gate.address], { account: channelOwner });
    });
  });

  describe("Fee plugin dispatch", async () => {
    it("should collect plugin fees on APPEND", async () => {
      const feePlugin = await viem.deployContract("MockFeePlugin", [1000n]);
      await contracts.ETSChannel.write.installPlugin([feePlugin.address, 1], { account: channelOwner });
      await contracts.ETSChannel.write.setPluginsEnabled([true], { account: channelOwner });

      // Fund the channel so it can pay both protocol + plugin fees
      const fundAmount = taggingFee * 20n;
      await accounts.ETSPlatform.sendTransaction({
        to: contracts.ETSChannel.address,
        value: fundAmount,
      });

      const feeTagParams = {
        targetURI: "https://feetest.com",
        tagStrings: ["#feetest"],
        recordType: "bookmark",
        enrich: false,
      };

      await writeImplicitSelfTags("applyTags", [feeTagParams], accounts.User4.account);

      // Verify fee was collected
      const collected = await feePlugin.read.totalCollected();
      assert.equal(collected, 1000n);

      // Clean up
      await contracts.ETSChannel.write.setPluginsEnabled([false], { account: channelOwner });
      await contracts.ETSChannel.write.removePlugin([feePlugin.address], { account: channelOwner });
    });

    it("should skip plugin fees on REMOVE", async () => {
      const feePlugin = await viem.deployContract("MockFeePlugin", [1000n]);
      await contracts.ETSChannel.write.installPlugin([feePlugin.address, 1], { account: channelOwner });
      await contracts.ETSChannel.write.setPluginsEnabled([true], { account: channelOwner });

      // First create a tagging record to remove
      const removeTagParams = {
        targetURI: "https://removetest.com",
        tagStrings: ["#removetest"],
        recordType: "bookmark",
        enrich: false,
      };
      await writeImplicitSelfTags("applyTags", [removeTagParams], accounts.User4.account);

      const collectedBefore = await feePlugin.read.totalCollected();

      // Now remove - fee should NOT be collected
      await writeImplicitSelfTags("removeTags", [removeTagParams], accounts.User4.account);

      const collectedAfter = await feePlugin.read.totalCollected();
      assert.equal(collectedAfter, collectedBefore);

      // Clean up
      await contracts.ETSChannel.write.setPluginsEnabled([false], { account: channelOwner });
      await contracts.ETSChannel.write.removePlugin([feePlugin.address], { account: channelOwner });
    });

    it("should compute total fee with stacking", async () => {
      const fee1 = await viem.deployContract("MockFeePlugin", [1000n]);
      const fee2 = await viem.deployContract("MockFeePlugin", [2000n]);
      await contracts.ETSChannel.write.installPlugin([fee1.address, 1], { account: channelOwner });
      await contracts.ETSChannel.write.installPlugin([fee2.address, 1], { account: channelOwner });
      await contracts.ETSChannel.write.setPluginsEnabled([true], { account: channelOwner });

      const totalFeeParams = {
        targetURI: "https://totalfee.com",
        tagStrings: ["#total"],
        recordType: "bookmark",
        targetDataVersion: 0,
        targetData: "0x" as const,
        enrich: false,
      };

      const [protocolFee, pluginFee, totalFee] = await contracts.ETSChannel.read.computeTaggingFee(
        [totalFeeParams, 0], // TaggingAction.APPEND = 0
        { account: accounts.User4.account },
      );

      assert.equal(pluginFee, 3000n); // 1000 + 2000
      assert.equal(totalFee, protocolFee + pluginFee);

      // Clean up
      await contracts.ETSChannel.write.setPluginsEnabled([false], { account: channelOwner });
      await contracts.ETSChannel.write.removePlugin([fee1.address], { account: channelOwner });
      await contracts.ETSChannel.write.removePlugin([fee2.address], { account: channelOwner });
    });
  });

  describe("Before action hooks", async () => {
    it("should run before tagging", async () => {
      const beforePlugin = await viem.deployContract("MockBeforeActionPlugin", [false]);
      await contracts.ETSChannel.write.installPlugin([beforePlugin.address, 2], { account: channelOwner });
      await contracts.ETSChannel.write.setPluginsEnabled([true], { account: channelOwner });

      const callCountBefore = await beforePlugin.read.callCount();

      const beforeTagParams = {
        targetURI: "https://beforetest.com",
        tagStrings: ["#beforetest"],
        recordType: "bookmark",
        enrich: false,
      };
      await writeImplicitSelfTags("applyTags", [beforeTagParams], accounts.User4.account);

      const callCountAfter = await beforePlugin.read.callCount();
      assert.equal(callCountAfter, callCountBefore + 1n);

      // Clean up
      await contracts.ETSChannel.write.setPluginsEnabled([false], { account: channelOwner });
      await contracts.ETSChannel.write.removePlugin([beforePlugin.address], { account: channelOwner });
    });

    it("should block tagging when before hook reverts", async () => {
      const revertingPlugin = await viem.deployContract("MockBeforeActionPlugin", [true]);
      await contracts.ETSChannel.write.installPlugin([revertingPlugin.address, 2], { account: channelOwner });
      await contracts.ETSChannel.write.setPluginsEnabled([true], { account: channelOwner });

      const revertTagParams = {
        targetURI: "https://reverttest.com",
        tagStrings: ["#reverttest"],
        recordType: "bookmark",
        enrich: false,
      };
      try {
        await writeImplicitSelfTags("applyTags", [revertTagParams], accounts.User4.account);
        assert.fail("Should have reverted");
      } catch (error: any) {
        assert.ok(error.message.includes("MockBeforeActionPlugin: reverted") || error.message.includes("revert"));
      }

      // Clean up
      await contracts.ETSChannel.write.setPluginsEnabled([false], { account: channelOwner });
      await contracts.ETSChannel.write.removePlugin([revertingPlugin.address], { account: channelOwner });
    });
  });

  describe("After action hooks", async () => {
    it("should run after tagging", async () => {
      const afterPlugin = await viem.deployContract("MockAfterActionPlugin", [false]);
      await contracts.ETSChannel.write.installPlugin([afterPlugin.address, 3], { account: channelOwner });
      await contracts.ETSChannel.write.setPluginsEnabled([true], { account: channelOwner });

      const callCountBefore = await afterPlugin.read.callCount();

      const afterTagParams = {
        targetURI: "https://aftertest.com",
        tagStrings: ["#aftertest"],
        recordType: "bookmark",
        enrich: false,
      };
      await writeImplicitSelfTags("applyTags", [afterTagParams], accounts.User4.account);

      const callCountAfter = await afterPlugin.read.callCount();
      assert.equal(callCountAfter, callCountBefore + 1n);

      // Clean up
      await contracts.ETSChannel.write.setPluginsEnabled([false], { account: channelOwner });
      await contracts.ETSChannel.write.removePlugin([afterPlugin.address], { account: channelOwner });
    });

    it("should not block tagging when after hook reverts (silent fail)", async () => {
      const revertingAfter = await viem.deployContract("MockAfterActionPlugin", [true]);
      await contracts.ETSChannel.write.installPlugin([revertingAfter.address, 3], { account: channelOwner });
      await contracts.ETSChannel.write.setPluginsEnabled([true], { account: channelOwner });

      const silentTagParams = {
        targetURI: "https://silentfail.com",
        tagStrings: ["#silentfail"],
        recordType: "bookmark",
        enrich: false,
      };

      // Should succeed even though after plugin reverts
      await writeImplicitSelfTags("applyTags", [silentTagParams], accounts.User4.account);

      // Verify the tagging actually happened by checking the record exists
      const targetId = await contracts.ETSTarget.read.computeTargetId(["https://silentfail.com"]);
      const recordId = await contracts.ETS.read.computeTaggingRecordIdFromCompositeKey([
        targetId,
        "bookmark",
        contracts.ETSChannel.address,
        accounts.User4.account.address,
      ]);
      const record = await contracts.ETS.read.getTaggingRecordFromId([recordId]);
      assert.ok(record, "Tagging record should exist");

      // Clean up
      await contracts.ETSChannel.write.setPluginsEnabled([false], { account: channelOwner });
      await contracts.ETSChannel.write.removePlugin([revertingAfter.address], { account: channelOwner });
    });
  });

  describe("replaceTags hook dispatch", async () => {
    it("should run access gate on replaceTags", async () => {
      const gate = await viem.deployContract("MockAccessGatePlugin", [true]);
      await contracts.ETSChannel.write.installPlugin([gate.address, 0], { account: channelOwner });
      await contracts.ETSChannel.write.setPluginsEnabled([true], { account: channelOwner });

      // First create a record to replace
      const replaceParams = {
        targetURI: "https://replacetest.com",
        tagStrings: ["#original"],
        recordType: "bookmark",
        enrich: false,
      };
      await writeImplicitSelfTags("applyTags", [replaceParams], accounts.User4.account);

      // Block User4 then try to replace
      await gate.write.setBlockedTagger([accounts.User4.account.address, true]);
      try {
        const replaceParams2 = { ...replaceParams, tagStrings: ["#replaced"] };
        await writeImplicitSelfTags("replaceTags", [replaceParams2], accounts.User4.account);
        assert.fail("Should have reverted");
      } catch (error: any) {
        assert.ok(error.message.includes("AccessGateDenied"));
      }

      // Clean up
      await contracts.ETSChannel.write.setPluginsEnabled([false], { account: channelOwner });
      await contracts.ETSChannel.write.removePlugin([gate.address], { account: channelOwner });
    });

    it("should run before/after hooks on replaceTags", async () => {
      const beforePlugin = await viem.deployContract("MockBeforeActionPlugin", [false]);
      const afterPlugin = await viem.deployContract("MockAfterActionPlugin", [false]);
      await contracts.ETSChannel.write.installPlugin([beforePlugin.address, 2], { account: channelOwner });
      await contracts.ETSChannel.write.installPlugin([afterPlugin.address, 3], { account: channelOwner });
      await contracts.ETSChannel.write.setPluginsEnabled([true], { account: channelOwner });

      // Create a record first
      const rParams = {
        targetURI: "https://replacehooks.com",
        tagStrings: ["#hookoriginal"],
        recordType: "bookmark",
        enrich: false,
      };
      await writeImplicitSelfTags("applyTags", [rParams], accounts.User4.account);

      const beforeCount = await beforePlugin.read.callCount();
      const afterCount = await afterPlugin.read.callCount();

      // Replace tags - hooks should fire
      const rParams2 = { ...rParams, tagStrings: ["#hookreplaced"] };
      await writeImplicitSelfTags("replaceTags", [rParams2], accounts.User4.account);

      assert.equal(await beforePlugin.read.callCount(), beforeCount + 1n);
      assert.equal(await afterPlugin.read.callCount(), afterCount + 1n);

      // Clean up
      await contracts.ETSChannel.write.setPluginsEnabled([false], { account: channelOwner });
      await contracts.ETSChannel.write.removePlugin([beforePlugin.address], { account: channelOwner });
      await contracts.ETSChannel.write.removePlugin([afterPlugin.address], { account: channelOwner });
    });
  });

  describe("removeTags hook dispatch", async () => {
    it("should run pre-hooks but skip fees on removeTags", async () => {
      const beforePlugin = await viem.deployContract("MockBeforeActionPlugin", [false]);
      const feePlugin = await viem.deployContract("MockFeePlugin", [1000n]);
      const afterPlugin = await viem.deployContract("MockAfterActionPlugin", [false]);
      await contracts.ETSChannel.write.installPlugin([beforePlugin.address, 2], { account: channelOwner });
      await contracts.ETSChannel.write.installPlugin([feePlugin.address, 1], { account: channelOwner });
      await contracts.ETSChannel.write.installPlugin([afterPlugin.address, 3], { account: channelOwner });
      await contracts.ETSChannel.write.setPluginsEnabled([true], { account: channelOwner });

      // Fund the channel for any fees
      await accounts.ETSPlatform.sendTransaction({
        to: contracts.ETSChannel.address,
        value: taggingFee * 20n,
      });

      // Create a record to remove
      const removeParams = {
        targetURI: "https://removehooktest.com",
        tagStrings: ["#removehook"],
        recordType: "bookmark",
        enrich: false,
      };
      await writeImplicitSelfTags("applyTags", [removeParams], accounts.User4.account);

      const beforeCount = await beforePlugin.read.callCount();
      const afterCount = await afterPlugin.read.callCount();
      const feeCollected = await feePlugin.read.totalCollected();

      // Remove tags
      await writeImplicitSelfTags("removeTags", [removeParams], accounts.User4.account);

      // Before and after hooks should have fired
      assert.equal(await beforePlugin.read.callCount(), beforeCount + 1n);
      assert.equal(await afterPlugin.read.callCount(), afterCount + 1n);
      // Fee should NOT have been collected (skip on REMOVE)
      assert.equal(await feePlugin.read.totalCollected(), feeCollected);

      // Clean up
      await contracts.ETSChannel.write.setPluginsEnabled([false], { account: channelOwner });
      await contracts.ETSChannel.write.removePlugin([beforePlugin.address], { account: channelOwner });
      await contracts.ETSChannel.write.removePlugin([feePlugin.address], { account: channelOwner });
      await contracts.ETSChannel.write.removePlugin([afterPlugin.address], { account: channelOwner });
    });
  });

  describe("Protocol fee invariant", async () => {
    it("protocol fee is unchanged by installing a plugin fee", async () => {
      await contracts.ETSChannel.write.setPluginsEnabled([true], { account: channelOwner });

      const feeParams = {
        targetURI: "https://protocol-invariant.com",
        tagStrings: ["#invariant"],
        recordType: "bookmark",
        targetDataVersion: 0,
        targetData: "0x" as const,
        enrich: false,
      };

      // Compute fee with no MockFeePlugin (only default ChannelFeePlugin with feePerTag=0)
      const [protocolFeeBefore, pluginFeeBefore] = await contracts.ETSChannel.read.computeTaggingFee(
        [feeParams, 0], // APPEND
        { account: accounts.User4.account },
      );

      // Install MockFeePlugin with 5000 wei per tag
      const feePlugin = await viem.deployContract("MockFeePlugin", [5000n]);
      await contracts.ETSChannel.write.installPlugin([feePlugin.address, 1], { account: channelOwner });

      const [protocolFeeAfter, pluginFeeAfter, totalFeeAfter] = await contracts.ETSChannel.read.computeTaggingFee(
        [feeParams, 0], // APPEND
        { account: accounts.User4.account },
      );

      // Protocol fee must be identical regardless of plugin fees
      assert.equal(protocolFeeAfter, protocolFeeBefore, "Protocol fee should not change when plugin fee is added");
      assert.equal(pluginFeeAfter, pluginFeeBefore + 5000n, "Plugin fee should increase by MockFeePlugin amount");
      assert.equal(totalFeeAfter, protocolFeeAfter + pluginFeeAfter, "Total = protocol + plugin");

      // Clean up
      await contracts.ETSChannel.write.setPluginsEnabled([false], { account: channelOwner });
      await contracts.ETSChannel.write.removePlugin([feePlugin.address], { account: channelOwner });
    });
  });

  describe("Fee plugin ETH balance", async () => {
    it("fee plugin receives actual ETH on applyTags", async () => {
      const feePlugin = await viem.deployContract("MockFeePlugin", [2000n]);
      await contracts.ETSChannel.write.installPlugin([feePlugin.address, 1], { account: channelOwner });
      await contracts.ETSChannel.write.setPluginsEnabled([true], { account: channelOwner });

      // Fund channel so it can pay both protocol + plugin fees
      await accounts.ETSPlatform.sendTransaction({
        to: contracts.ETSChannel.address,
        value: taggingFee * 20n,
      });

      const balanceBefore = await publicClient.getBalance({ address: feePlugin.address });

      const ethTagParams = {
        targetURI: "https://eth-balance.com",
        tagStrings: ["#ethbalance"],
        recordType: "bookmark",
        enrich: false,
      };

      await writeImplicitSelfTags("applyTags", [ethTagParams], accounts.User4.account);

      const balanceAfter = await publicClient.getBalance({ address: feePlugin.address });
      assert.equal(balanceAfter - balanceBefore, 2000n, "Fee plugin should receive exactly 2000 wei");

      // Clean up
      await contracts.ETSChannel.write.setPluginsEnabled([false], { account: channelOwner });
      await contracts.ETSChannel.write.removePlugin([feePlugin.address], { account: channelOwner });
    });
  });
});
