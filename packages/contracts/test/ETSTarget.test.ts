import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseEventLogs, zeroAddress } from "viem";
import { loadIgnitionFixture } from "./fixtures/ignitionFixture.js";
import { expectCustomError } from "./helpers/customErrors.js";

describe("ETS Target tests", () => {
  describe("Valid setup", () => {
    it("should have Access controls set to ETSAccessControls contract", async () => {
      const { contracts } = await loadIgnitionFixture();
      const accessControls = await contracts.ETSTarget.read.etsAccessControls();
      assert.equal(accessControls.toLowerCase(), contracts.ETSAccessControls.address.toLowerCase());
    });
  });

  describe("ETS Core emitter address", () => {
    it("rejects an EOA so no keyholder can emit observations from ETSTarget", async () => {
      const { accounts, contracts } = await loadIgnitionFixture();

      await expectCustomError(
        () =>
          contracts.ETSTarget.write.setETSCore([accounts.User1.account.address], {
            account: accounts.ETSPlatform.account,
          }),
        "ETSCoreNotContract",
        contracts.ETSTarget.abi,
      );
      const ets = await contracts.ETSTarget.read.ets();
      assert.equal(ets.toLowerCase(), contracts.ETS.address.toLowerCase());
    });

    it("rejects the zero address", async () => {
      const { accounts, contracts } = await loadIgnitionFixture();

      await expectCustomError(
        () => contracts.ETSTarget.write.setETSCore([zeroAddress], { account: accounts.ETSPlatform.account }),
        "AddressCannotBeZero",
        contracts.ETSTarget.abi,
      );
    });

    it("accepts a contract address from an admin and emits ETSCoreSet", async () => {
      const { accounts, contracts, publicClient } = await loadIgnitionFixture();

      const txHash = await contracts.ETSTarget.write.setETSCore([contracts.ETS.address], {
        account: accounts.ETSPlatform.account,
      });
      const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
      const logs = parseEventLogs({ abi: contracts.ETSTarget.abi, logs: receipt.logs, eventName: "ETSCoreSet" });
      assert.equal(logs.length, 1);
      assert.equal((logs[0].args as any).ets.toLowerCase(), contracts.ETS.address.toLowerCase());
    });

    it("rejects a non-admin caller", async () => {
      const { accounts, contracts } = await loadIgnitionFixture();

      await expectCustomError(
        () => contracts.ETSTarget.write.setETSCore([contracts.ETS.address], { account: accounts.User1.account }),
        "AccessDenied",
        contracts.ETSTarget.abi,
      );
    });
  });

  describe("Target creation", () => {
    it("should create target and emit TargetCreated event", async () => {
      const { accounts, contracts, publicClient } = await loadIgnitionFixture();

      const newTargetURI = "https://example.com/new-target";
      const expectedId = await contracts.ETSTarget.read.computeTargetId([newTargetURI]);

      // Create target
      const txHash = await contracts.ETSTarget.write.getOrCreateTargetId([newTargetURI], {
        account: accounts.User2.account,
      });

      const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
      const logs = parseEventLogs({
        abi: contracts.ETSTarget.abi,
        logs: receipt.logs,
      });

      const targetCreated = logs.find((log) => log.eventName === "TargetCreated");
      assert.ok(targetCreated, "TargetCreated event should be emitted");

      const eventArgs = targetCreated.args as any;
      assert.equal(eventArgs.targetId, expectedId);
    });

    it("should not create duplicate targets", async () => {
      const { accounts, contracts } = await loadIgnitionFixture();

      const duplicateURI = "https://example.com/duplicate";

      // Create first
      await contracts.ETSTarget.write.getOrCreateTargetId([duplicateURI], {
        account: accounts.User2.account,
      });

      const id1 = await contracts.ETSTarget.read.computeTargetId([duplicateURI]);

      // Try to create again (will return same ID)
      await contracts.ETSTarget.write.getOrCreateTargetId([duplicateURI], {
        account: accounts.User3.account,
      });

      const id2 = await contracts.ETSTarget.read.computeTargetId([duplicateURI]);

      assert.equal(id1, id2, "Should return same ID for duplicate URI");
    });
  });
});
