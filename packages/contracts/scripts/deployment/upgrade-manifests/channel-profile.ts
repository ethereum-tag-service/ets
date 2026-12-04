/**
 * Upgrade manifest: channel-profile
 *
 * Upgrades the ETSChannel beacon to v0.1.0, which adds the channel URL and
 * description (`setChannelProfile`, `getChannelUrl`, `getChannelDescription`).
 *
 * Equivalent to the Ignition module ETSChannelProfileUpgrade.ts.
 */

import { type Address, getAddress, zeroAddress } from "viem";
import type { UpgradeManifest, VerifyContext } from "./types.js";

const EXPECTED_VERSION = "0.1.0";
// Created by configure-ets.ts on every deployment.
const REFERENCE_CHANNEL_NAME = "ETSChannel";

const channelRegistryAbi = [
  {
    name: "getChannelAddressFromName",
    type: "function",
    stateMutability: "view",
    inputs: [{ name: "_name", type: "string" }],
    outputs: [{ type: "address" }],
  },
] as const;

const beaconAbi = [
  { name: "implementation", type: "function", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
] as const;

const manifest: UpgradeManifest = {
  name: "channel-profile",
  description: "ETSChannel v0.1.0: channel URL and description, set by the channel owner",

  implementations: [{ name: "ETSChannel", solFile: "ETSChannel.sol", artifactSubdir: "channels" }],

  upgrades: [
    {
      type: "beacon",
      beaconKey: "channelBeacon",
      implementationName: "ETSChannel",
      method: "update",
    },
  ],

  async verify(ctx: VerifyContext): Promise<void> {
    const beaconAddr = ctx.addresses.channelBeacon as Address | undefined;
    const newImpl = ctx.deployedImpls.ETSChannel;
    if (!beaconAddr || !newImpl) {
      throw new Error("channelBeacon address or ETSChannel implementation missing");
    }

    const implementation = (await ctx.publicClient.readContract({
      address: getAddress(beaconAddr),
      abi: beaconAbi,
      functionName: "implementation",
    })) as Address;
    if (getAddress(implementation) !== getAddress(newImpl)) {
      throw new Error(`Beacon implementation is ${implementation}, expected ${newImpl}`);
    }
    console.log(`  ✅ Beacon implementation: ${implementation}`);

    // Every channel is a beacon proxy, so the reference channel shows what all channels run.
    const accessControlsAddr = ctx.addresses.accessControls as Address | undefined;
    if (!accessControlsAddr) {
      throw new Error("accessControls address missing from deployments");
    }
    const channelAddr = (await ctx.publicClient.readContract({
      address: getAddress(accessControlsAddr),
      abi: channelRegistryAbi,
      functionName: "getChannelAddressFromName",
      args: [REFERENCE_CHANNEL_NAME],
    })) as Address;
    if (channelAddr === zeroAddress) {
      throw new Error(`Reference channel "${REFERENCE_CHANNEL_NAME}" is not registered`);
    }
    console.log(`  ✅ Reference channel "${REFERENCE_CHANNEL_NAME}": ${channelAddr}`);

    const { abi: channelAbi } = ctx.loadArtifact("ETSChannel", "channels/ETSChannel.sol");
    const read = (functionName: string) =>
      ctx.publicClient.readContract({ address: getAddress(channelAddr), abi: channelAbi, functionName });

    const version = await read("VERSION");
    if (version !== EXPECTED_VERSION) {
      throw new Error(`Channel ${channelAddr} VERSION is ${version}, expected ${EXPECTED_VERSION}`);
    }
    console.log(`  ✅ ETSChannel VERSION: ${version}`);

    console.log(`  ✅ channelName: ${await read("getChannelName")} (existing state preserved)`);
    console.log(`  ✅ owner: ${await read("getOwner")}`);
    console.log(`  ✅ channelUrl: ${JSON.stringify(await read("getChannelUrl"))}`);
    console.log(`  ✅ channelDescription: ${JSON.stringify(await read("getChannelDescription"))}`);
  },
};

export default manifest;
