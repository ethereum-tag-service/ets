import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { network } from "hardhat";
import WETHModule from "../ignition/modules/WETH.js";

describe("Hardhat Ignition - Layer 1 Modules (No Dependencies)", async () => {
  it("should deploy WETH contract independently", async () => {
    const { ignition, viem } = await network.connect();

    console.log("🚀 Deploying WETH module...");

    // Deploy WETH using Ignition
    const { weth } = (await ignition.deploy(WETHModule)) as any;

    // Verify deployment
    assert.ok(weth.address);
    console.log("WETH deployed at:", weth.address);

    // Test basic WETH functionality
    const wethContract = await viem.getContractAt("WETH", weth.address);
    const name = await wethContract.read.name();
    const symbol = await wethContract.read.symbol();

    assert.equal(name, "Wrapped ETH");
    assert.equal(symbol, "WETH");

    console.log("✅ WETH module working correctly!");
  });
});
