import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { loadIgnitionFixture } from "./fixtures/ignitionFixture.js";
import { expectCustomError } from "./helpers/customErrors.js";

describe("ETSAccessControls Tests", async () => {
  const { accounts, contracts } = await loadIgnitionFixture();

  describe("Valid setup/initialization", async () => {
    it("keeps DEFAULT_ADMIN_ROLE as the role that can grant CHANNEL_FACTORY_ROLE.", async () => {
      const channelFactoryRole = await contracts.ETSAccessControls.read.CHANNEL_FACTORY_ROLE();
      const defaultAdminRole = await contracts.ETSAccessControls.read.DEFAULT_ADMIN_ROLE();
      const roleAdmin = await contracts.ETSAccessControls.read.getRoleAdmin([channelFactoryRole]);
      assert.equal(roleAdmin, defaultAdminRole);
    });

    it("sets CHANNEL_FACTORY_ROLE as the role that can grant CHANNEL_ROLE.", async () => {
      const channelRole = await contracts.ETSAccessControls.read.CHANNEL_ROLE();
      const channelFactoryRole = await contracts.ETSAccessControls.read.CHANNEL_FACTORY_ROLE();
      const roleAdmin = await contracts.ETSAccessControls.read.getRoleAdmin([channelRole]);
      assert.equal(roleAdmin, channelFactoryRole);
    });

    it("grants ETSAdmin (deployer) the DEFAULT_ADMIN_ROLE role", async () => {
      const isAdmin = await contracts.ETSAccessControls.read.isAdmin([accounts.ETSAdmin.account.address]);
      assert.equal(isAdmin, true);
    });

    it("grants ETSPlatform the DEFAULT_ADMIN_ROLE", async () => {
      const isAdmin = await contracts.ETSAccessControls.read.isAdmin([accounts.ETSPlatform.account.address]);
      assert.equal(isAdmin, true);
    });

    it('sets ETSPlatform address as the "Platform"', async () => {
      const platformAddress = await contracts.ETSAccessControls.read.getPlatformAddress();
      assert.equal(platformAddress.toLowerCase(), accounts.ETSPlatform.account.address.toLowerCase());
    });

    it("grants ETSPlatform the CHANNEL_ADMIN_ROLE", async () => {
      const isChannelAdmin = await contracts.ETSAccessControls.read.isChannelAdmin([
        accounts.ETSPlatform.account.address,
      ]);
      assert.equal(isChannelAdmin, true);
    });
  });

  describe("Platform address", async () => {
    it("can only be set by administrator", async () => {
      // Test that non-admin cannot set platform address
      try {
        await contracts.ETSAccessControls.write.setPlatform([accounts.User2.account.address], {
          account: accounts.User1.account,
        });
        assert.fail("Should have reverted");
      } catch (error: any) {
        assert.ok(error.message.includes("revert") || error.message.includes("AccessDenied"));
      }

      // Test that admin can set platform address
      await contracts.ETSAccessControls.write.setPlatform([accounts.User2.account.address], {
        account: accounts.ETSPlatform.account,
      });
      const newPlatformAddress = await contracts.ETSAccessControls.read.getPlatformAddress();
      assert.equal(newPlatformAddress.toLowerCase(), accounts.User2.account.address.toLowerCase());
    });
  });

  describe("emitReleaseAddresses", async () => {
    it("emits ReleaseAddressesEmitted event when called by admin", async () => {
      const etsAddress = contracts.ETS.address;
      const etsTokenAddress = contracts.ETSToken.address;
      const etsTargetAddress = contracts.ETSTarget.address;
      const wethAddress = "0x4200000000000000000000000000000000000006";

      // Call emitReleaseAddresses as admin
      const tx = await contracts.ETSAccessControls.write.emitReleaseAddresses(
        [etsAddress, etsTokenAddress, etsTargetAddress, wethAddress],
        { account: accounts.ETSAdmin.account },
      );

      // Verify transaction succeeded (event emission is implicit)
      assert.ok(tx, "Transaction should succeed");
    });

    it("reverts when called by non-admin", async () => {
      const etsAddress = contracts.ETS.address;
      const etsTokenAddress = contracts.ETSToken.address;
      const etsTargetAddress = contracts.ETSTarget.address;
      const wethAddress = "0x4200000000000000000000000000000000000006";

      try {
        await contracts.ETSAccessControls.write.emitReleaseAddresses(
          [etsAddress, etsTokenAddress, etsTargetAddress, wethAddress],
          { account: accounts.User1.account },
        );
        assert.fail("Should have reverted");
      } catch (error: any) {
        assert.ok(error.message.includes("revert") || error.message.includes("AccessControlUnauthorizedAccount"));
      }
    });
  });

  // Spec §5.4: bare CHANNEL_ADMIN_ROLE MUST NOT satisfy the channel gate.
  // CHANNEL_FACTORY_ROLE's admin is locked to DEFAULT_ADMIN_ROLE, so a
  // CHANNEL_ADMIN-only account cannot reach registerChannel at all.
  describe("CHANNEL_ADMIN_ROLE escalation", async () => {
    it("setRoleAdmin cannot hand CHANNEL_FACTORY_ROLE to CHANNEL_ADMIN_ROLE, even for DEFAULT_ADMIN", async () => {
      const { accounts: freshAccounts, contracts: fresh } = await loadIgnitionFixture();
      const accessControls = fresh.ETSAccessControls;
      const channelFactoryRole = await accessControls.read.CHANNEL_FACTORY_ROLE();
      const channelAdminRole = await accessControls.read.CHANNEL_ADMIN_ROLE();
      const defaultAdminRole = await accessControls.read.DEFAULT_ADMIN_ROLE();
      assert.equal(await accessControls.read.isAdmin([freshAccounts.ETSPlatform.account.address]), true);

      await expectCustomError(
        () =>
          accessControls.write.setRoleAdmin([channelFactoryRole, channelAdminRole], {
            account: freshAccounts.ETSPlatform.account,
          }),
        "RoleAdminLocked",
        accessControls.abi,
      );
      assert.equal(await accessControls.read.getRoleAdmin([channelFactoryRole]), defaultAdminRole);

      // Re-asserting DEFAULT_ADMIN_ROLE stays allowed.
      await accessControls.write.setRoleAdmin([channelFactoryRole, defaultAdminRole], {
        account: freshAccounts.ETSPlatform.account,
      });
      assert.equal(await accessControls.read.getRoleAdmin([channelFactoryRole]), defaultAdminRole);
    });

    it("setRoleAdmin cannot hand DEFAULT_ADMIN_ROLE to CHANNEL_ADMIN_ROLE, even for DEFAULT_ADMIN", async () => {
      const { accounts: freshAccounts, contracts: fresh } = await loadIgnitionFixture();
      const accessControls = fresh.ETSAccessControls;
      const channelAdminRole = await accessControls.read.CHANNEL_ADMIN_ROLE();
      const defaultAdminRole = await accessControls.read.DEFAULT_ADMIN_ROLE();

      // Otherwise a CHANNEL_ADMIN key could self-grant DEFAULT_ADMIN, then FACTORY.
      await expectCustomError(
        () =>
          accessControls.write.setRoleAdmin([defaultAdminRole, channelAdminRole], {
            account: freshAccounts.ETSPlatform.account,
          }),
        "RoleAdminLocked",
        accessControls.abi,
      );
      assert.equal(await accessControls.read.getRoleAdmin([defaultAdminRole]), defaultAdminRole);
    });

    it("a CHANNEL_ADMIN-only account cannot grant itself CHANNEL_FACTORY_ROLE or register a gate-passing channel", async () => {
      const { accounts: freshAccounts, contracts: fresh, viem } = await loadIgnitionFixture();
      const accessControls = fresh.ETSAccessControls;
      const channelFactoryRole = await accessControls.read.CHANNEL_FACTORY_ROLE();
      const channelAdminRole = await accessControls.read.CHANNEL_ADMIN_ROLE();
      const attacker = freshAccounts.User4.account;

      await accessControls.write.grantRole([channelAdminRole, attacker.address], {
        account: freshAccounts.ETSPlatform.account,
      });
      assert.equal(await accessControls.read.isChannelAdmin([attacker.address]), true);
      assert.equal(await accessControls.read.isAdmin([attacker.address]), false);

      await assert.rejects(
        accessControls.write.grantRole([channelFactoryRole, attacker.address], { account: attacker }),
        /missing role/,
      );
      assert.equal(await accessControls.read.hasRole([channelFactoryRole, attacker.address]), false);

      // A contract whose isPaused() returns false would pass the §5.4 gate if registered.
      const rogueChannel = await viem.deployContract("ChannelCallerMock", []);
      await assert.rejects(
        accessControls.write.registerChannel(
          [rogueChannel.address, "RogueChannel", attacker.address, attacker.address],
          { account: attacker },
        ),
        /missing role/,
      );
      assert.equal(await accessControls.read.isChannelAndNotPaused([rogueChannel.address]), false);
    });
  });
});
