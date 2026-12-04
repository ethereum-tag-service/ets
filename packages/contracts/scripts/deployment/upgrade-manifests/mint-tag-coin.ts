/**
 * Upgrade manifest: mint-tag-coin
 *
 * Upgrades ETSToken, ETS Core, and ETSChannel to enable TAG Coin minting
 * via Clanker v4. Sets ClankerConfig and RewardSlots on ETSToken.
 *
 * Equivalent to the Ignition module ETSTokenMintUpgrade.ts + manual beacon update.
 */

import { type Address, encodeFunctionData, keccak256, toBytes } from "viem";
import type { ManifestContext, UpgradeManifest, VerifyContext } from "./types.js";

const REWARD_ROLE_CREATOR = keccak256(toBytes("CREATOR"));
const REWARD_ROLE_MINTER = keccak256(toBytes("MINTER"));
const REWARD_ROLE_CHANNEL = keccak256(toBytes("CHANNEL"));
const REWARD_ROLE_PROTOCOL = keccak256(toBytes("PROTOCOL"));

const manifest: UpgradeManifest = {
  name: "mint-tag-coin",
  description:
    "Enable TAG Coin minting: ClankerConfig + RewardSlots on ETSToken, ETS Core upgrade, ETSChannel beacon update",

  implementations: [
    { name: "ETSToken" },
    { name: "ETS" },
    { name: "ETSChannel", solFile: "ETSChannel.sol", artifactSubdir: "channels" },
  ],

  upgrades: [
    {
      type: "proxy",
      proxyKey: "token",
      implementationName: "ETSToken",
      initFunction: "initializeV2ClankerConfig",
    },
    {
      type: "proxy",
      proxyKey: "core",
      implementationName: "ETS",
    },
    {
      type: "beacon",
      beaconKey: "channelBeacon",
      implementationName: "ETSChannel",
      method: "update",
    },
  ],

  buildInitArgs(context: ManifestContext): Record<string, readonly unknown[]> {
    const p = context.params.ETSTokenMintUpgrade;
    if (!p) throw new Error("Missing ETSTokenMintUpgrade section in params");

    const clankerConfig = {
      factory: p.clankerFactory as Address,
      hook: p.clankerHook as Address,
      pairedToken: p.clankerPairedToken as Address,
      locker: p.clankerLocker as Address,
      mevModule: p.clankerMevModule as Address,
    };

    const rewardSlots = [
      { role: REWARD_ROLE_CREATOR, bps: p.rewardCreatorBps },
      { role: REWARD_ROLE_MINTER, bps: p.rewardMinterBps },
      { role: REWARD_ROLE_CHANNEL, bps: p.rewardChannelBps },
      { role: REWARD_ROLE_PROTOCOL, bps: p.rewardProtocolBps },
    ];

    return {
      ETSToken: [clankerConfig, rewardSlots],
    };
  },

  buildPostUpgradeCalls(context: ManifestContext) {
    const p = context.params.ETSTokenMintUpgrade;
    if (!p || !p.clankerDevBuyExtension) return [];
    return [
      {
        contractName: "ETSToken",
        addressKey: "token",
        functionName: "setClankerDevBuyExtension",
        args: [p.clankerDevBuyExtension],
      },
    ];
  },

  async verify(ctx: VerifyContext): Promise<void> {
    const tokenAddr = ctx.addresses.token as Address;
    if (!tokenAddr) {
      console.error("  ❌ token address missing from deployments");
      return;
    }
    const { abi: tokenAbi } = ctx.loadArtifact("ETSToken");

    try {
      const version = await ctx.publicClient.readContract({
        address: tokenAddr,
        abi: tokenAbi,
        functionName: "VERSION",
      });
      console.log(`  ✅ ETSToken VERSION: ${version}`);
    } catch (e: any) {
      console.error(`  ❌ ETSToken VERSION read failed: ${e.shortMessage || e.message}`);
    }

    try {
      const factory = await ctx.publicClient.readContract({
        address: tokenAddr,
        abi: tokenAbi,
        functionName: "clankerFactory",
      });
      console.log(`  ✅ clankerFactory: ${factory}`);
    } catch (e: any) {
      console.error(`  ❌ clankerFactory read failed: ${e.shortMessage || e.message}`);
    }

    try {
      const totalTags = await ctx.publicClient.readContract({
        address: tokenAddr,
        abi: tokenAbi,
        functionName: "totalTagsCreated",
      });
      console.log(`  ✅ totalTagsCreated: ${totalTags} (existing state preserved)`);
    } catch (e: any) {
      console.error(`  ❌ totalTagsCreated read failed: ${e.shortMessage || e.message}`);
    }
  },
};

export default manifest;
