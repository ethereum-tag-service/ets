import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { encodeFunctionData, zeroAddress } from "viem";
import {
  applyBackfillTarget,
  discoverBackfillTargets,
  inspectBackfillTarget,
} from "../scripts/deployment/channel-api-policy-backfill-lib.js";
import { loadIgnitionFixture } from "./fixtures/ignitionFixture.js";

describe("Channel API policy backfill helpers", async () => {
  const { accounts, contracts, publicClient, viem } = await loadIgnitionFixture();

  async function deployLegacyChannel(name: string, owner: `0x${string}`) {
    const defaults = await contracts.ETSPluginDefaults.read.getDefaults();
    const beaconAddress = await contracts.ETSChannelFactory.read.getBeacon();
    const initData = encodeFunctionData({
      abi: contracts.ETSChannelImplementation.abi,
      functionName: "initialize",
      args: [
        name,
        contracts.ETS.address,
        contracts.ETSToken.address,
        contracts.ETSTarget.address,
        contracts.ETSAccessControls.address,
        owner,
        owner,
        defaults,
        zeroAddress,
      ],
    });
    const proxy = await viem.deployContract("BeaconProxy", [beaconAddress, initData]);
    return viem.getContractAt("ETSChannel", proxy.address);
  }

  it("discovers every channel from ChannelAdded history and tags the ETS reference channel", async () => {
    const targets = await discoverBackfillTargets({
      accessControls: contracts.ETSAccessControls,
      publicClient,
      referenceChannelName: "ETSChannel",
    });

    assert.ok(targets.some((target) => target.roles.includes("ETS Reference Channel")));
    assert.ok(targets.some((target) => target.channelName === "SecondTestChannel"));
    assert.ok(targets.every((target) => target.channelAddress));
    assert.equal(targets[0]?.roles.includes("ETS Reference Channel"), true);
  });

  it("wires the singleton policy into a legacy channel and reports reruns as already-installed", async () => {
    const legacyChannel = await deployLegacyChannel("LegacyBackfillChannel", accounts.User1.account.address);
    const target = {
      channelAddress: legacyChannel.address,
      channelName: "LegacyBackfillChannel",
      roles: ["audit-surfaced"],
      source: "audit" as const,
    };

    const preview = await inspectBackfillTarget({
      policyAddress: contracts.ChannelApiPolicyPlugin.address,
      signerAddress: accounts.User1.account.address,
      target,
      viem,
    });

    assert.equal(preview.status, "ready");
    assert.deepEqual(preview.actions, ["set-channel-api-policy"]);

    const applied = await applyBackfillTarget({
      policyAddress: contracts.ChannelApiPolicyPlugin.address,
      target,
      viem,
      walletClient: accounts.User1,
    });

    assert.equal(applied.status, "applied");
    assert.equal(applied.txHashes.length, 1);
    assert.equal(
      (await legacyChannel.read.channelApiPolicy()).toLowerCase(),
      contracts.ChannelApiPolicyPlugin.address.toLowerCase(),
    );
    assert.equal(await contracts.ChannelApiPolicyPlugin.read.isInstalled([legacyChannel.address]), true);

    const rerun = await inspectBackfillTarget({
      policyAddress: contracts.ChannelApiPolicyPlugin.address,
      signerAddress: accounts.User1.account.address,
      target,
      viem,
    });

    assert.equal(rerun.status, "already-installed");
    assert.deepEqual(rerun.actions, []);
  });

  it("blocks backfill when the current signer is not the legacy channel owner", async () => {
    const legacyChannel = await deployLegacyChannel("WrongSignerLegacyChannel", accounts.User1.account.address);
    const target = {
      channelAddress: legacyChannel.address,
      channelName: "WrongSignerLegacyChannel",
      roles: ["audit-surfaced"],
      source: "audit" as const,
    };

    const preview = await inspectBackfillTarget({
      policyAddress: contracts.ChannelApiPolicyPlugin.address,
      signerAddress: accounts.User2.account.address,
      target,
      viem,
    });

    assert.equal(preview.status, "blocked-not-owner");
    assert.ok(preview.error?.includes(accounts.User2.account.address));
    assert.equal(await contracts.ChannelApiPolicyPlugin.read.isInstalled([legacyChannel.address]), false);
  });
});
