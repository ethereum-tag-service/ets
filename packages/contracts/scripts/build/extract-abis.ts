#!/usr/bin/env tsx
/**
 * Extract ABI arrays from Hardhat compilation artifacts into committed
 * src/abi-data/ JSON files. This decouples the contracts package build
 * from Hardhat compilation — critical for Docker/CI where Hardhat
 * artifacts (gitignored) are not available.
 *
 * Run after `pnpm compile` to update ABI data.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const contractsDir = path.join(__dirname, "../..");
const artifactsDir = path.join(contractsDir, "artifacts/contracts");
const abiDataDir = path.join(contractsDir, "src/abi-data");

// Map: output filename -> artifact path (relative to artifacts/contracts/)
const ABI_SOURCES: Record<string, string> = {
  "ChannelApiSettlementRouter.abi.json": "channels/ChannelApiSettlementRouter.sol/ChannelApiSettlementRouter.json",
  "ETS.abi.json": "ETS.sol/ETS.json",
  "ETSAccessControls.abi.json": "ETSAccessControls.sol/ETSAccessControls.json",
  "ETSChannel.abi.json": "channels/ETSChannel.sol/ETSChannel.json",
  "ETSChannelFactory.abi.json": "ETSChannelFactory.sol/ETSChannelFactory.json",
  "IChannelApiPolicy.abi.json": "channels/interfaces/IChannelApiPolicy.sol/IChannelApiPolicy.json",
  "ISwapRouter02.abi.json": "interfaces/ISwapRouter02.sol/ISwapRouter02.json",
  "IUSDCWithAuthorization.abi.json": "interfaces/IUSDCWithAuthorization.sol/IUSDCWithAuthorization.json",
  "ChannelApiPolicyPlugin.abi.json": "channels/plugins/ChannelApiPolicyPlugin.sol/ChannelApiPolicyPlugin.json",
  "ETSTarget.abi.json": "ETSTarget.sol/ETSTarget.json",
  "ETSToken.abi.json": "ETSToken.sol/ETSToken.json",
};

function main() {
  // Check if artifacts exist (they won't in Docker/CI)
  if (!fs.existsSync(artifactsDir)) {
    console.log("⏭️  No Hardhat artifacts found — preserving existing abi-data/");
    return;
  }

  // Ensure output directory exists
  fs.mkdirSync(abiDataDir, { recursive: true });

  let updated = 0;
  let skipped = 0;

  for (const [outputFile, artifactPath] of Object.entries(ABI_SOURCES)) {
    const fullArtifactPath = path.join(artifactsDir, artifactPath);
    const fullOutputPath = path.join(abiDataDir, outputFile);

    if (!fs.existsSync(fullArtifactPath)) {
      console.warn(`⚠️  Artifact not found: ${artifactPath}`);
      skipped++;
      continue;
    }

    const artifact = JSON.parse(fs.readFileSync(fullArtifactPath, "utf-8"));
    const abi = artifact.abi;

    if (!abi) {
      console.warn(`⚠️  No ABI in artifact: ${artifactPath}`);
      skipped++;
      continue;
    }

    const newContent = JSON.stringify(abi, null, 2) + "\n";

    // Only write if content changed
    if (fs.existsSync(fullOutputPath)) {
      const existing = fs.readFileSync(fullOutputPath, "utf-8");
      if (existing === newContent) {
        skipped++;
        continue;
      }
    }

    fs.writeFileSync(fullOutputPath, newContent);
    console.log(`✅  Updated ${outputFile}`);
    updated++;
  }

  console.log(`\nABI extraction: ${updated} updated, ${skipped} unchanged/skipped`);
}

main();
