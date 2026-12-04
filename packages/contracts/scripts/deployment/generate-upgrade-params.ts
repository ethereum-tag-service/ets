#!/usr/bin/env tsx
/**
 * Generate upgrade parameters from deployment journal + chain params.
 *
 * Reads proxy/beacon addresses from deployed_addresses.json and Clanker config
 * from the chain's parameters file. Writes a single JSON file that Ignition
 * upgrade modules can consume directly.
 *
 * This eliminates hand-maintained *-upgrade.json files that drift from reality.
 *
 * Usage:
 *   npx tsx scripts/deployment/generate-upgrade-params.ts <chain>
 *   npx tsx scripts/deployment/generate-upgrade-params.ts baseSepolia
 *   npx tsx scripts/deployment/generate-upgrade-params.ts base
 *
 * Output: ignition/parameters/<chain>-upgrade.json (overwritten)
 */

import * as fs from "node:fs";
import * as path from "node:path";

const CONTRACTS_DIR = path.resolve(import.meta.dirname, "../..");

// Map from deployed_addresses.json keys to the proxy/beacon addresses we need.
// Ignition records contractAt references with module-scoped keys.
// We check both the original deploy keys and upgrade module keys,
// preferring the original deploy (canonical) addresses.
const ADDRESS_MAP = {
  accessControlsProxy: ["ETSAccessControls#ETSAccessControlsProxy"],
  tokenProxy: ["ETSToken#ETSTokenProxy"],
  etsProxy: ["ETSCore#ETSCoreProxy"],
  channelBeacon: ["ETSChannelFactory#ETSChannelBeacon"],
} as const;

function loadJson(filePath: string): Record<string, any> {
  if (!fs.existsSync(filePath)) {
    console.error(`❌ File not found: ${filePath}`);
    process.exit(1);
  }
  return JSON.parse(fs.readFileSync(filePath, "utf-8"));
}

function resolveAddress(deployedAddresses: Record<string, string>, keys: readonly string[], label: string): string {
  for (const key of keys) {
    if (deployedAddresses[key]) {
      return deployedAddresses[key];
    }
  }
  console.error(`❌ Cannot find ${label} in deployed_addresses.json`);
  console.error(`   Looked for: ${keys.join(", ")}`);
  process.exit(1);
}

function main() {
  const chain = process.argv[2];
  if (!chain) {
    console.error("Usage: generate-upgrade-params.ts <chain>");
    console.error("  e.g.: generate-upgrade-params.ts baseSepolia");
    process.exit(1);
  }

  // Resolve chain ID for deployment folder
  const chainIds: Record<string, number> = {
    baseSepolia: 84532,
    base: 8453,
  };
  const chainId = chainIds[chain];
  if (!chainId) {
    console.error(`❌ Unknown chain: ${chain}. Supported: ${Object.keys(chainIds).join(", ")}`);
    process.exit(1);
  }

  const deploymentDir = path.join(CONTRACTS_DIR, `ignition/deployments/chain-${chainId}`);
  const deployedAddressesPath = path.join(deploymentDir, "deployed_addresses.json");
  const chainParamsPath = path.join(CONTRACTS_DIR, `ignition/parameters/${chain}.json`);
  const outputPath = path.join(CONTRACTS_DIR, `ignition/parameters/${chain}-upgrade.json`);

  console.log(`📋 Generating upgrade params for ${chain} (chain ${chainId})`);
  console.log(`   Deployment: ${deployedAddressesPath}`);
  console.log(`   Chain params: ${chainParamsPath}`);

  const deployedAddresses = loadJson(deployedAddressesPath);
  const chainParams = loadJson(chainParamsPath);
  const tokenParams = chainParams.ETSToken || {};

  // Resolve proxy/beacon addresses from deployment journal
  const accessControlsProxy = resolveAddress(
    deployedAddresses,
    ADDRESS_MAP.accessControlsProxy,
    "AccessControls proxy",
  );
  const tokenProxy = resolveAddress(deployedAddresses, ADDRESS_MAP.tokenProxy, "ETSToken proxy");
  const etsProxy = resolveAddress(deployedAddresses, ADDRESS_MAP.etsProxy, "ETS Core proxy");
  const channelBeacon = resolveAddress(deployedAddresses, ADDRESS_MAP.channelBeacon, "ETSChannel beacon");

  console.log("\n   Resolved addresses:");
  console.log(`   AccessControls: ${accessControlsProxy}`);
  console.log(`   ETSToken:       ${tokenProxy}`);
  console.log(`   ETS Core:       ${etsProxy}`);
  console.log(`   Channel Beacon: ${channelBeacon}`);

  // Validate required Clanker params exist
  const requiredClankerKeys = [
    "clankerFactory",
    "clankerHook",
    "clankerPairedToken",
    "clankerLocker",
    "clankerMevModule",
  ];
  const missingKeys = requiredClankerKeys.filter((k) => !tokenParams[k]);
  if (missingKeys.length > 0) {
    console.error(`\n❌ Missing Clanker config in ${chain}.json ETSToken section:`);
    console.error(`   ${missingKeys.join(", ")}`);
    process.exit(1);
  }

  // Warn if DevBuy extension is not configured
  if (!tokenParams.clankerDevBuyExtension) {
    console.warn("\n⚠️  clankerDevBuyExtension not set — DevBuy will be DISABLED for this upgrade");
  }

  // Validate reward BPS sum
  const creatorBps = tokenParams.rewardCreatorBps ?? 2000;
  const minterBps = tokenParams.rewardMinterBps ?? 2000;
  const channelBps = tokenParams.rewardChannelBps ?? 2000;
  const protocolBps = tokenParams.rewardProtocolBps ?? 4000;
  const totalBps = creatorBps + minterBps + channelBps + protocolBps;
  if (totalBps !== 10000) {
    console.error(`\n❌ Reward BPS sum is ${totalBps}, must be 10000`);
    process.exit(1);
  }

  // Build the upgrade params
  const upgradeParams: Record<string, any> = {
    ETSAccessControlsUpgrade: {
      proxyAddress: accessControlsProxy,
    },
    ETSTokenUpgrade: {
      proxyAddress: tokenProxy,
    },
    ETSChannelBeaconUpgrade: {
      beaconAddress: channelBeacon,
    },
    ETSChannelProfileUpgrade: {
      channelBeaconAddress: channelBeacon,
    },
    ETSCoreV2Upgrade: {
      proxyAddress: etsProxy,
    },
    ETSTokenMintUpgrade: {
      tokenProxyAddress: tokenProxy,
      etsProxyAddress: etsProxy,
      channelBeaconAddress: channelBeacon,
      clankerChain: chain,
      clankerFactory: tokenParams.clankerFactory,
      clankerHook: tokenParams.clankerHook,
      clankerPairedToken: tokenParams.clankerPairedToken,
      clankerLocker: tokenParams.clankerLocker,
      clankerMevModule: tokenParams.clankerMevModule,
      clankerDevBuyExtension: tokenParams.clankerDevBuyExtension || "0x0000000000000000000000000000000000000000",
      rewardCreatorBps: creatorBps,
      rewardMinterBps: minterBps,
      rewardChannelBps: channelBps,
      rewardProtocolBps: protocolBps,
    },
  };

  fs.writeFileSync(outputPath, `${JSON.stringify(upgradeParams, null, 2)}\n`);
  console.log(`\n✅ Wrote ${outputPath}`);
}

main();
