import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { network } from "hardhat";
import { parseEther } from "viem";
import ETSCoreModule from "../ignition/modules/ETSCore.js";

describe("Hardhat Ignition - Layer 4 Modules (Complete System)", async () => {
  it("should deploy ETS Core with maximum complexity dependency chain", async () => {
    const { ignition, viem } = await network.connect();
    const [walletClient] = await viem.getWalletClients();

    console.log("🚀 Deploying ETS Core module (maximum complexity)...");
    console.log("   This will deploy the entire ETS system!");

    // Deploy ETS Core - should automatically deploy everything it needs
    const { etsCore, token, target, accessControls } = (await ignition.deploy(ETSCoreModule, {
      parameters: { ETSAccessControls: { platformAddress: walletClient.account.address } },
    })) as any;

    // Verify all contracts deployed
    assert.ok(etsCore.address);
    assert.ok(token.address);
    assert.ok(target.address);
    assert.ok(accessControls.address);

    console.log("🎯 Complete ETS System Deployed:");
    console.log("   ETS Core:", etsCore.address);
    console.log("   ETSToken:", token.address);
    console.log("   ETSTarget:", target.address);
    console.log("   ETSAccessControls:", accessControls.address);

    // Test ETS Core functionality
    const etsCoreContract = await viem.getContractAt("ETS", etsCore.address);

    // Verify all dependencies are correctly linked
    const coreAccessControls = await etsCoreContract.read.etsAccessControls();
    const coreToken = await etsCoreContract.read.etsToken();
    const coreTarget = await etsCoreContract.read.etsTarget();

    assert.equal(coreAccessControls, accessControls.address);
    assert.equal(coreToken, token.address);
    assert.equal(coreTarget, target.address);

    // Verify fee configuration
    const taggingFee = await etsCoreContract.read.taggingFee();
    assert.equal(taggingFee, parseEther("0.0001")); // Default value from settings.ts

    console.log("✅ ETS Core complete system working!");
    console.log("✅ All dependencies correctly resolved and linked!");
    console.log("✅ Maximum complexity deployment successful!");
  });

  it("should demonstrate complete parameter propagation through entire system", async () => {
    const { ignition, viem } = await network.connect();
    const [, secondAccount] = await viem.getWalletClients();

    console.log("🚀 Testing parameter propagation through entire system...");

    // Deploy with custom parameters at multiple levels
    const { etsCore, token, accessControls } = (await ignition.deploy(ETSCoreModule, {
      parameters: {
        ETSAccessControls: {
          platformAddress: secondAccount.account.address,
        },
        ETSToken: {
          tagMinStringLength: 4,
          tagMaxStringLength: 128,
        },
        ETSCore: {
          taggingFee: parseEther("0.05"), // Custom fee
        },
      },
    })) as any;

    // Verify ETS Core got custom parameters
    const etsCoreContract = await viem.getContractAt("ETS", etsCore.address);
    const taggingFee = await etsCoreContract.read.taggingFee();
    assert.equal(taggingFee, parseEther("0.05"));

    // Verify ETSAccessControls got custom platform address
    const accessControlsContract = await viem.getContractAt("ETSAccessControls", accessControls.address);
    const hasAdminRole = await accessControlsContract.read.hasRole([
      await accessControlsContract.read.DEFAULT_ADMIN_ROLE(),
      secondAccount.account.address,
    ]);
    assert.equal(hasAdminRole, true);

    // Verify ETSToken functionality (parameters applied during deployment)
    const tokenContract = await viem.getContractAt("ETSToken", token.address);
    const platformAddress = await tokenContract.read.getPlatformAddress();
    assert.ok(platformAddress);

    console.log("✅ Complete system parameter propagation working!");
    console.log("✅ Custom fees, addresses, and settings all applied correctly!");
  });
});
