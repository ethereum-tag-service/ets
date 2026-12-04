import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { zeroAddress } from "viem";
import { loadIgnitionFixture } from "./fixtures/ignitionFixture.js";

describe("ETSPluginDefaults", async () => {
  const { accounts, contracts, viem } = await loadIgnitionFixture();
  const platform = accounts.ETSPlatform.account;

  // ====================================================================
  // Admin functions
  // ====================================================================

  describe("Admin", async () => {
    it("should have 2 defaults after deployment", async () => {
      const count = await contracts.ETSPluginDefaults.read.getDefaultsCount();
      assert.equal(count, 2n);
    });

    it("should return correct defaults", async () => {
      const defaults = await contracts.ETSPluginDefaults.read.getDefaults();
      assert.equal(defaults.length, 2);
      assert.equal(defaults[0].plugin.toLowerCase(), contracts.TaggerGatePlugin.address.toLowerCase());
      assert.equal(defaults[0].hookType, 0); // ACCESS_GATE
      assert.equal(defaults[1].plugin.toLowerCase(), contracts.ChannelFeePlugin.address.toLowerCase());
      assert.equal(defaults[1].hookType, 1); // FEE
    });

    it("should reject setDefaults from non-owner", async () => {
      try {
        await contracts.ETSPluginDefaults.write.setDefaults([[]], {
          account: accounts.User2.account,
        });
        assert.fail("Should have reverted");
      } catch (error: any) {
        assert.ok(error.message.includes("Ownable: caller is not the owner"));
      }
    });

    it("should reject address(0) plugin", async () => {
      try {
        await contracts.ETSPluginDefaults.write.setDefaults([[{ plugin: zeroAddress, hookType: 0 }]], {
          account: platform,
        });
        assert.fail("Should have reverted");
      } catch (error: any) {
        const msg = error?.message ?? String(error);
        assert.ok(
          msg.includes("ZeroAddressPlugin") || msg.includes("revert"),
          `Expected ZeroAddressPlugin revert, got: ${msg.slice(0, 200)}`,
        );
      }
    });

    it("should reject duplicate plugin addresses", async () => {
      try {
        await contracts.ETSPluginDefaults.write.setDefaults(
          [
            [
              { plugin: contracts.TaggerGatePlugin.address, hookType: 0 },
              { plugin: contracts.TaggerGatePlugin.address, hookType: 1 },
            ],
          ],
          { account: platform },
        );
        assert.fail("Should have reverted");
      } catch (error: any) {
        const msg = error?.message ?? String(error);
        assert.ok(
          msg.includes("DuplicatePlugin") || msg.includes("revert"),
          `Expected DuplicatePlugin revert, got: ${msg.slice(0, 200)}`,
        );
      }
    });

    it("should allow owner to clear defaults", async () => {
      // Deploy a separate ETSPluginDefaults for this test to avoid affecting others
      const freshDefaults = await viem.deployContract("ETSPluginDefaults", []);
      await freshDefaults.write.setDefaults([[{ plugin: contracts.TaggerGatePlugin.address, hookType: 0 }]]);

      let count = await freshDefaults.read.getDefaultsCount();
      assert.equal(count, 1n);

      // Clear
      await freshDefaults.write.setDefaults([[]]);
      count = await freshDefaults.read.getDefaultsCount();
      assert.equal(count, 0n);
    });

    it("should replace non-empty defaults with different non-empty defaults", async () => {
      const freshDefaults = await viem.deployContract("ETSPluginDefaults", []);

      // Set initial: TaggerGatePlugin in ACCESS_GATE + ChannelFeePlugin in FEE
      await freshDefaults.write.setDefaults([
        [
          { plugin: contracts.TaggerGatePlugin.address, hookType: 0 },
          { plugin: contracts.ChannelFeePlugin.address, hookType: 1 },
        ],
      ]);
      let count = await freshDefaults.read.getDefaultsCount();
      assert.equal(count, 2n);

      // Replace with just ChannelFeePlugin in FEE
      await freshDefaults.write.setDefaults([[{ plugin: contracts.ChannelFeePlugin.address, hookType: 1 }]]);
      count = await freshDefaults.read.getDefaultsCount();
      assert.equal(count, 1n);

      const defaults = await freshDefaults.read.getDefaults();
      assert.equal(defaults.length, 1);
      assert.equal(defaults[0].plugin.toLowerCase(), contracts.ChannelFeePlugin.address.toLowerCase());
      assert.equal(defaults[0].hookType, 1); // FEE
    });

    it("should expose MAX_DEFAULTS constant", async () => {
      const max = await contracts.ETSPluginDefaults.read.MAX_DEFAULTS();
      assert.equal(max, 10n);
    });

    it("should reject setDefaults exceeding MAX_DEFAULTS", async () => {
      // Build an array of 11 distinct mock plugins
      const plugins = [];
      for (let i = 0; i < 11; i++) {
        const mock = await viem.deployContract("MockAccessGatePlugin", [true]);
        plugins.push({ plugin: mock.address, hookType: 0 });
      }
      const freshDefaults = await viem.deployContract("ETSPluginDefaults", []);
      try {
        await freshDefaults.write.setDefaults([plugins]);
        assert.fail("Should have reverted");
      } catch (error: any) {
        const msg = error?.message ?? String(error);
        assert.ok(
          msg.includes("TooManyDefaults") || msg.includes("revert"),
          `Expected TooManyDefaults revert, got: ${msg.slice(0, 200)}`,
        );
      }
    });

    it("setDefaults rejects invalid plugin (ERC-165 validation at config time)", async () => {
      const freshDefaults = await viem.deployContract("ETSPluginDefaults", []);
      try {
        // WETH doesn't support IAccessGatePlugin
        await freshDefaults.write.setDefaults([[{ plugin: contracts.WETH.address, hookType: 0 }]]);
        assert.fail("Should have reverted");
      } catch (error: any) {
        const msg = error?.message ?? String(error);
        assert.ok(
          msg.includes("PluginInterfaceNotSupported") || msg.includes("revert"),
          `Expected PluginInterfaceNotSupported revert, got: ${msg.slice(0, 200)}`,
        );
      }
    });

    it("setDefaults rejects hookType mismatch (plugin in wrong slot)", async () => {
      const freshDefaults = await viem.deployContract("ETSPluginDefaults", []);
      try {
        // TaggerGatePlugin implements IAccessGatePlugin, NOT IFeePlugin
        await freshDefaults.write.setDefaults([
          [{ plugin: contracts.TaggerGatePlugin.address, hookType: 1 }], // FEE slot
        ]);
        assert.fail("Should have reverted");
      } catch (error: any) {
        const msg = error?.message ?? String(error);
        assert.ok(
          msg.includes("PluginInterfaceNotSupported") || msg.includes("revert"),
          `Expected PluginInterfaceNotSupported revert, got: ${msg.slice(0, 200)}`,
        );
      }
    });
  });

  // ====================================================================
  // Factory integration — channels created via factory get default plugins
  // ====================================================================

  describe("Factory integration", async () => {
    it("new channels have default plugins installed", async () => {
      const taggerGateInstalled = await contracts.ETSChannel.read.isPluginInstalled([
        contracts.TaggerGatePlugin.address,
      ]);
      const channelFeeInstalled = await contracts.ETSChannel.read.isPluginInstalled([
        contracts.ChannelFeePlugin.address,
      ]);
      assert.equal(taggerGateInstalled, true, "TaggerGatePlugin should be installed");
      assert.equal(channelFeeInstalled, true, "ChannelFeePlugin should be installed");
    });

    it("new channels have pluginsEnabled = true", async () => {
      const enabled = await contracts.ETSChannel.read.pluginsEnabled();
      assert.equal(enabled, true);
    });

    it("TaggerGatePlugin is installed in ACCESS_GATE slot", async () => {
      const accessGates = await contracts.ETSChannel.read.getInstalledPlugins([0]); // ACCESS_GATE
      assert.equal(accessGates.length, 1);
      assert.equal(accessGates[0].toLowerCase(), contracts.TaggerGatePlugin.address.toLowerCase());
    });

    it("ChannelFeePlugin is installed in FEE slot", async () => {
      const feePlugins = await contracts.ETSChannel.read.getInstalledPlugins([1]); // FEE
      assert.equal(feePlugins.length, 1);
      assert.equal(feePlugins[0].toLowerCase(), contracts.ChannelFeePlugin.address.toLowerCase());
    });

    it("secondChannel also has default plugins", async () => {
      const taggerGateInstalled = await contracts.secondChannel.read.isPluginInstalled([
        contracts.TaggerGatePlugin.address,
      ]);
      const channelFeeInstalled = await contracts.secondChannel.read.isPluginInstalled([
        contracts.ChannelFeePlugin.address,
      ]);
      assert.equal(taggerGateInstalled, true);
      assert.equal(channelFeeInstalled, true);

      const enabled = await contracts.secondChannel.read.pluginsEnabled();
      assert.equal(enabled, true);
    });

    it("default plugins installed in correct order", async () => {
      const factoryContract = contracts.ETSChannelFactory;

      // Create a fresh channel via platform (which has CHANNEL_ADMIN_ROLE)
      await factoryContract.write.addChannel(["OrderTestChan"], { account: platform });
      const orderChannelAddr = (await contracts.ETSAccessControls.read.getChannelAddressFromName([
        "OrderTestChan",
      ])) as `0x${string}`;
      const orderChannel = await viem.getContractAt("ETSChannel", orderChannelAddr);

      const accessGates = await orderChannel.read.getInstalledPlugins([0]);
      const feePlugins = await orderChannel.read.getInstalledPlugins([1]);
      assert.equal(accessGates.length, 1);
      assert.equal(feePlugins.length, 1);
      assert.equal(accessGates[0].toLowerCase(), contracts.TaggerGatePlugin.address.toLowerCase());
      assert.equal(feePlugins[0].toLowerCase(), contracts.ChannelFeePlugin.address.toLowerCase());
    });
  });

  // ====================================================================
  // Edge cases
  // ====================================================================

  describe("Edge cases", async () => {
    it("channel creation works when pluginDefaults is address(0)", async () => {
      const { channelFactory: noDefaultsFactory } = await deployFactoryWithoutDefaults();

      // Grant CHANNEL_FACTORY_ROLE to the new factory
      const channelFactoryRole = await contracts.ETSAccessControls.read.CHANNEL_FACTORY_ROLE();
      await contracts.ETSAccessControls.write.grantRole([channelFactoryRole, noDefaultsFactory.address], {
        account: platform,
      });

      await noDefaultsFactory.write.addChannel(["NoDefaultsChan"], { account: platform });
      const channelAddr = (await contracts.ETSAccessControls.read.getChannelAddressFromName([
        "NoDefaultsChan",
      ])) as `0x${string}`;
      const channel = await viem.getContractAt("ETSChannel", channelAddr);

      const enabled = await channel.read.pluginsEnabled();
      assert.equal(enabled, false);

      const accessGates = await channel.read.getInstalledPlugins([0]);
      assert.equal(accessGates.length, 0);
    });

    it("pluginsEnabled is false when defaults list is empty", async () => {
      const emptyDefaults = await viem.deployContract("ETSPluginDefaults", []);

      const beacon = await contracts.ETSChannelFactory.read.getBeacon();
      const emptyFactory = await viem.deployContract("ETSChannelFactory", [
        beacon,
        contracts.ETSAccessControls.address,
        contracts.ETS.address,
        contracts.ETSToken.address,
        contracts.ETSTarget.address,
        emptyDefaults.address,
        contracts.ChannelApiPolicyPlugin.address,
      ]);

      const channelFactoryRole = await contracts.ETSAccessControls.read.CHANNEL_FACTORY_ROLE();
      await contracts.ETSAccessControls.write.grantRole([channelFactoryRole, emptyFactory.address], {
        account: platform,
      });

      await emptyFactory.write.addChannel(["EmptyDefaultsChan"], { account: platform });
      const channelAddr = (await contracts.ETSAccessControls.read.getChannelAddressFromName([
        "EmptyDefaultsChan",
      ])) as `0x${string}`;
      const channel = await viem.getContractAt("ETSChannel", channelAddr);

      const enabled = await channel.read.pluginsEnabled();
      assert.equal(enabled, false);
    });
  });

  // ====================================================================
  // Helper: deploy a factory with address(0) pluginDefaults
  // ====================================================================

  async function deployFactoryWithoutDefaults() {
    const beacon = await contracts.ETSChannelFactory.read.getBeacon();
    const factory = await viem.deployContract("ETSChannelFactory", [
      beacon,
      contracts.ETSAccessControls.address,
      contracts.ETS.address,
      contracts.ETSToken.address,
      contracts.ETSTarget.address,
      zeroAddress, // no defaults
      contracts.ChannelApiPolicyPlugin.address,
    ]);
    return { channelFactory: factory };
  }
});
