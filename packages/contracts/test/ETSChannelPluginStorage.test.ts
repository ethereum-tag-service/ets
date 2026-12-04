import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { network } from "hardhat";

describe("ETSChannelPluginStorage", async () => {
  const { viem } = await network.connect();
  const contract = await viem.deployContract("ETSChannelPluginStorageTest");

  describe("Storage slot", async () => {
    it("hardcoded constant matches on-chain computation", async () => {
      const computed = await contract.read.computeStorageSlot();
      const hardcoded = await contract.read.getStorageSlot();
      assert.equal(computed, hardcoded);
    });

    it("matches expected precomputed value", async () => {
      const slot = await contract.read.getStorageSlot();
      assert.equal(slot, "0x36193584a6ea2f407ddf4519093c5ced823be733e46c9a67d03d857099e7c900");
    });
  });

  describe("Array fields", async () => {
    // Deploy a fresh contract for array tests to isolate from other test groups
    const freshContract = await viem.deployContract("ETSChannelPluginStorageTest");

    it("arrays initialize empty", async () => {
      assert.equal(await freshContract.read.getAccessGatesLength(), 0n);
      assert.equal(await freshContract.read.getFeePluginsLength(), 0n);
      assert.equal(await freshContract.read.getBeforePluginsLength(), 0n);
      assert.equal(await freshContract.read.getAfterPluginsLength(), 0n);
    });

    it("accessGates push and read", async () => {
      const addr1 = "0x0000000000000000000000000000000000000001";
      const addr2 = "0x0000000000000000000000000000000000000002";
      await freshContract.write.addAccessGate([addr1]);
      await freshContract.write.addAccessGate([addr2]);

      const gates = await freshContract.read.getAccessGates();
      assert.equal(gates.length, 2);
      assert.equal(gates[0].toLowerCase(), addr1);
      assert.equal(gates[1].toLowerCase(), addr2);
    });

    it("feePlugins push and read", async () => {
      const addr = "0x0000000000000000000000000000000000000003";
      await freshContract.write.addFeePlugin([addr]);

      const plugins = await freshContract.read.getFeePlugins();
      assert.equal(plugins.length, 1);
      assert.equal(plugins[0].toLowerCase(), addr);
    });

    it("beforePlugins push and read", async () => {
      const addr = "0x0000000000000000000000000000000000000004";
      await freshContract.write.addBeforePlugin([addr]);

      const plugins = await freshContract.read.getBeforePlugins();
      assert.equal(plugins.length, 1);
      assert.equal(plugins[0].toLowerCase(), addr);
    });

    it("afterPlugins push and read", async () => {
      const addr = "0x0000000000000000000000000000000000000005";
      await freshContract.write.addAfterPlugin([addr]);

      const plugins = await freshContract.read.getAfterPlugins();
      assert.equal(plugins.length, 1);
      assert.equal(plugins[0].toLowerCase(), addr);
    });
  });

  describe("Mappings", async () => {
    const mapContract = await viem.deployContract("ETSChannelPluginStorageTest");
    const plugin = "0x0000000000000000000000000000000000000042";

    it("installed defaults to false", async () => {
      assert.equal(await mapContract.read.isInstalled([plugin]), false);
    });

    it("installed set and read", async () => {
      await mapContract.write.setInstalled([plugin, true]);
      assert.equal(await mapContract.read.isInstalled([plugin]), true);

      await mapContract.write.setInstalled([plugin, false]);
      assert.equal(await mapContract.read.isInstalled([plugin]), false);
    });

    it("pluginConfig defaults to zero", async () => {
      const config = await mapContract.read.getPluginConfig([plugin]);
      assert.equal(config, "0x0000000000000000000000000000000000000000000000000000000000000000");
    });

    it("pluginConfig set and read", async () => {
      const configValue = "0xdeadbeef00000000000000000000000000000000000000000000000000000001";
      await mapContract.write.setPluginConfig([plugin, configValue]);
      assert.equal(await mapContract.read.getPluginConfig([plugin]), configValue);
    });
  });

  describe("pluginsEnabled", async () => {
    const enabledContract = await viem.deployContract("ETSChannelPluginStorageTest");

    it("defaults to false", async () => {
      assert.equal(await enabledContract.read.getPluginsEnabled(), false);
    });

    it("can be toggled", async () => {
      await enabledContract.write.setPluginsEnabled([true]);
      assert.equal(await enabledContract.read.getPluginsEnabled(), true);

      await enabledContract.write.setPluginsEnabled([false]);
      assert.equal(await enabledContract.read.getPluginsEnabled(), false);
    });
  });
});
