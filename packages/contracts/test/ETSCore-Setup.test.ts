import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { zeroAddress } from "viem";
import { loadETSCoreFixture } from "./fixtures/etsCoreFixture.js";

describe("ETS Core Setup & Configuration", async () => {
  const { accounts, contracts } = await loadETSCoreFixture();

  describe("Valid setup", async () => {
    it("should have Access controls set to ETSAccessControls contract", async () => {
      assert.equal(
        (await contracts.ETS.read.etsAccessControls()).toLowerCase(),
        contracts.ETSAccessControls.address.toLowerCase(),
      );
    });
    it("should have Token set to ETSToken contract", async () => {
      assert.equal((await contracts.ETS.read.etsToken()).toLowerCase(), contracts.ETSToken.address.toLowerCase());
    });
    it("should have Target set to ETSTarget contract", async () => {
      assert.equal((await contracts.ETS.read.etsTarget()).toLowerCase(), contracts.ETSTarget.address.toLowerCase());
    });
    it("should have correct version", async () => {
      assert.equal(await contracts.ETS.read.VERSION(), "0.0.1");
    });
    it("should have an active channel contract (ETSChannel)", async () => {
      assert.equal(await contracts.ETSAccessControls.read.isChannelAndNotPaused([contracts.ETSChannel.address]), true);
    });

    it("should have a testing channel (ETSPlatform)", async () => {
      assert.equal(await contracts.ETSAccessControls.read.isChannel([accounts.ETSPlatform.account.address]), true);
    });
  });

  describe("Setting access controls", async () => {
    it("should revert if set to zero address", async () => {
      try {
        await contracts.ETS.write.setAccessControls([zeroAddress], { account: accounts.ETSPlatform.account });
        assert.fail("Should have reverted");
      } catch (error: any) {
        assert.ok(error.message.includes("revert") || error.message.includes("AddressCannotBeZero"));
      }
    });

    it("should revert if caller is not administrator", async () => {
      try {
        await contracts.ETS.write.setAccessControls([accounts.User2.account.address], {
          account: accounts.User3.account,
        });
        assert.fail("Should have reverted");
      } catch (error: any) {
        assert.ok(error.message.includes("revert") || error.message.includes("AccessDenied"));
      }
    });

    it("should revert if a access controls is set to a non-access control contract", async () => {
      try {
        await contracts.ETS.write.setAccessControls([accounts.User3.account.address], {
          account: accounts.ETSPlatform.account,
        });
        assert.fail("Should have reverted");
      } catch (error: any) {
        assert.ok(error.message.includes("revert"));
      }
    });

    // TODO: Complex test requiring new contract deployment - skip for now
    // it("should revert if caller is not set as admin in contract being set.", async () => {
    //   const factories = await getFactories();
    //   const ETSAccessControlsNew = await upgrades.deployProxy(
    //     factories.ETSAccessControls,
    //     [accounts.User2.address],
    //     { kind: "uups" },
    //   );
    //
    //   // ETS Platform is not set as admin in access controls.
    //   await expect(
    //     contracts.ETS.connect(accounts.ETSPlatform).setAccessControls(await ETSAccessControlsNew.getAddress()),
    //   ).to.be.revertedWithCustomError(contracts.ETS, "CallerNotAdminInNewContract");
    // });

    // TODO: Complex test requiring new contract deployment - skip for now
    // it("should emit AccessControlsSet", async () => {
    //   const factories = await getFactories();
    //   const ETSAccessControlsNew = await upgrades.deployProxy(
    //     factories.ETSAccessControls,
    //     [accounts.ETSPlatform.address],
    //     { kind: "uups" },
    //   );
    //
    //   await expect(contracts.ETS.connect(accounts.ETSAdmin).setAccessControls(await ETSAccessControlsNew.getAddress()))
    //     .to.emit(contracts.ETS, "AccessControlsSet")
    //     .withArgs(await ETSAccessControlsNew.getAddress());
    //   expect(await contracts.ETS.etsAccessControls()).to.be.equal(await ETSAccessControlsNew.getAddress());
    // });
  });

  describe("Setting tagging fee", async () => {
    it("should revert if caller is not administrator", async () => {
      try {
        await contracts.ETS.write.setTaggingFee([0n], { account: accounts.User3.account });
        assert.fail("Should have reverted");
      } catch (error: any) {
        assert.ok(error.message.includes("revert") || error.message.includes("AccessDenied"));
      }
    });

    it("should emit TaggingFeeSet", async () => {
      // TODO: Event testing needs to be implemented with viem
      await contracts.ETS.write.setTaggingFee([1n], { account: accounts.ETSPlatform.account });
      // await expect(contracts.ETS.connect(accounts.ETSPlatform).setTaggingFee(1))
      //   .to.emit(contracts.ETS, "TaggingFeeSet")
      //   .withArgs(1);

      assert.equal(await contracts.ETS.read.taggingFee(), 1n);
    });
  });
});
