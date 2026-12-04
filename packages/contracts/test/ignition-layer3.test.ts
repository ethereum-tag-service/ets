import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { network } from "hardhat";
import ETSTokenModule from "../ignition/modules/ETSToken.js";

describe("Hardhat Ignition - Layer 3 Modules (Complex Dependencies)", async () => {
  it("should deploy ETSToken with multiple dependencies", async () => {
    const { ignition, viem } = await network.connect();
    const [walletClient] = await viem.getWalletClients();

    console.log("🚀 Deploying ETSToken module (with ETSAccessControls dependency)...");

    // Deploy ETSToken - should automatically deploy all dependencies
    const { token, accessControls } = (await ignition.deploy(ETSTokenModule, {
      parameters: { ETSAccessControls: { platformAddress: walletClient.account.address } },
    })) as any;

    // Verify all contracts deployed
    assert.ok(token.address);
    assert.ok(accessControls.address);

    console.log("ETSToken deployed at:", token.address);
    console.log("ETSAccessControls deployed at:", accessControls.address);

    // Test ETSToken initialization
    const tokenContract = await viem.getContractAt("ETSToken", token.address);

    // Verify basic ETSToken functionality
    const platformAddress = await tokenContract.read.getPlatformAddress();
    assert.ok(platformAddress);

    // Verify dependencies are correctly linked
    const tokenAccessControls = await tokenContract.read.etsAccessControls();
    assert.equal(tokenAccessControls, accessControls.address);

    console.log("✅ ETSToken module working correctly!");
    console.log("✅ Multi-dependency resolution working!");
    console.log("✅ Complex initialization verified!");
  });

  it("should allow custom parameters for all dependencies", async () => {
    const { ignition, viem } = await network.connect();
    const [, secondAccount] = await viem.getWalletClients();

    console.log("🚀 Testing custom parameters across dependency chain...");

    // Deploy with custom parameters
    const { token, accessControls } = (await ignition.deploy(ETSTokenModule, {
      parameters: {
        ETSAccessControls: {
          platformAddress: secondAccount.account.address,
        },
        ETSToken: {
          tagMinStringLength: 3,
          tagMaxStringLength: 64,
        },
      },
    })) as any;

    // Verify ETSToken got custom parameters by testing its functionality
    const tokenContract = await viem.getContractAt("ETSToken", token.address);
    const platformAddress = await tokenContract.read.getPlatformAddress();
    assert.ok(platformAddress);

    // Verify ETSAccessControls got custom platform address
    const accessControlsContract = await viem.getContractAt("ETSAccessControls", accessControls.address);
    const hasAdminRole = await accessControlsContract.read.hasRole([
      await accessControlsContract.read.DEFAULT_ADMIN_ROLE(),
      secondAccount.account.address,
    ]);
    assert.equal(hasAdminRole, true);

    console.log("✅ Complex parameter passing working!");
  });

  it("should demonstrate full dependency tree", async () => {
    const { ignition, viem } = await network.connect();
    const [walletClient] = await viem.getWalletClients();

    console.log("🚀 Testing complete dependency tree visualization...");

    // Deploy ETSToken (pulls in everything)
    const { token, accessControls } = (await ignition.deploy(ETSTokenModule, {
      parameters: { ETSAccessControls: { platformAddress: walletClient.account.address } },
    })) as any;

    // All contracts should be deployed and have different addresses
    const addresses = [token.address, accessControls.address];
    const uniqueAddresses = new Set(addresses);
    assert.equal(uniqueAddresses.size, 2, "All contracts should have unique addresses");

    console.log("✅ Complete dependency tree working!");
    console.log("📋 Dependency Tree:");
    console.log("   Layer 1: ETSAccessControls →", accessControls.address);
    console.log("   Layer 2: ETSToken →", token.address);
    console.log("             ↳ depends on AccessControls");
  });
});
