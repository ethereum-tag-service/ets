#!/usr/bin/env tsx
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

/**
 * Verify all deployed contracts on Basescan/Blockscout.
 *
 * Reads the Ignition journal to extract contract names and constructor args,
 * then runs `hardhat verify` for each non-proxy contract. Proxies (ERC1967)
 * are skipped because Basescan auto-detects them.
 *
 * Usage:
 *   npx tsx scripts/deployment/verify-contracts.ts --network baseSepolia
 *   npx tsx scripts/deployment/verify-contracts.ts --network base --deployment-id staging
 */

interface JournalEntry {
  type: string;
  futureId?: string;
  futureType?: string;
  contractName?: string;
  constructorArgs?: string[];
}

interface VerifyResult {
  futureId: string;
  address: string;
  status: "verified" | "already_verified" | "failed";
  error?: string;
}

function parseArgs(): { network: string; deploymentId?: string; chainId: number } {
  const args = process.argv.slice(2);
  let network = "";
  let deploymentId: string | undefined;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--network" && args[i + 1]) {
      network = args[i + 1];
      i++;
    } else if (args[i] === "--deployment-id" && args[i + 1]) {
      deploymentId = args[i + 1];
      i++;
    }
  }

  if (!network) {
    console.error("Usage: npx tsx scripts/deployment/verify-contracts.ts --network <network> [--deployment-id <id>]");
    process.exit(1);
  }

  const chainIdMap: Record<string, number> = {
    baseSepolia: 84532,
    base: 8453,
  };

  const chainId = chainIdMap[network];
  if (!chainId) {
    console.error(`Unknown network: ${network}. Supported: ${Object.keys(chainIdMap).join(", ")}`);
    process.exit(1);
  }

  return { network, deploymentId, chainId };
}

function getDeploymentFolder(chainId: number, deploymentId?: string): string {
  return deploymentId ? `chain-${chainId}-${deploymentId}` : `chain-${chainId}`;
}

function parseJournal(journalPath: string): Map<string, { contractName: string; constructorArgs: string[] }> {
  const contracts = new Map<string, { contractName: string; constructorArgs: string[] }>();
  const content = fs.readFileSync(journalPath, "utf-8");

  const lines = content.split("\n");
  for (let lineNum = 0; lineNum < lines.length; lineNum++) {
    const line = lines[lineNum];
    if (!line.trim()) continue;

    let entry: JournalEntry;
    try {
      entry = JSON.parse(line);
    } catch (err) {
      console.warn(`  Warning: Skipping malformed journal entry at line ${lineNum + 1}: ${(err as Error).message}`);
      continue;
    }

    // Only collect NAMED_ARTIFACT_CONTRACT_DEPLOYMENT entries — proxy entries
    // (ERC1967Proxy) are skipped during verification via the contractName check
    // in the main loop, not filtered here.
    if (
      entry.type === "DEPLOYMENT_EXECUTION_STATE_INITIALIZE" &&
      entry.futureType === "NAMED_ARTIFACT_CONTRACT_DEPLOYMENT" &&
      entry.futureId &&
      entry.contractName
    ) {
      contracts.set(entry.futureId, {
        contractName: entry.contractName,
        constructorArgs: entry.constructorArgs || [],
      });
    }
  }

  return contracts;
}

function main() {
  const { network, deploymentId, chainId } = parseArgs();
  const folder = getDeploymentFolder(chainId, deploymentId);
  const deploymentsDir = path.join(process.cwd(), "ignition", "deployments", folder);

  const addressesPath = path.join(deploymentsDir, "deployed_addresses.json");
  const journalPath = path.join(deploymentsDir, "journal.jsonl");

  if (!fs.existsSync(addressesPath)) {
    console.error(`No deployment found at: ${addressesPath}`);
    process.exit(1);
  }
  if (!fs.existsSync(journalPath)) {
    console.error(`No journal found at: ${journalPath}`);
    process.exit(1);
  }

  const deployed: Record<string, string> = JSON.parse(fs.readFileSync(addressesPath, "utf-8"));
  const journal = parseJournal(journalPath);

  console.log(`\n🔍 Verifying contracts on ${network}...`);
  console.log(`   Deployment: ${folder}`);
  console.log(`   Contracts:  ${Object.keys(deployed).length}\n`);

  const results: VerifyResult[] = [];

  for (const [futureId, address] of Object.entries(deployed)) {
    const journalEntry = journal.get(futureId);

    // Skip ERC1967 proxies — Basescan auto-detects them
    if (!journalEntry || journalEntry.contractName === "ERC1967Proxy") {
      console.log(`⏭️  ${futureId} — skipping (proxy, auto-detected by explorer)`);
      results.push({ futureId, address, status: "already_verified" });
      continue;
    }

    const args = journalEntry.constructorArgs;

    console.log(`📤 ${futureId} (${address})...`);

    try {
      const cmdArgs = ["hardhat", "verify", "--network", network, address, ...args];
      const output = execFileSync("npx", cmdArgs, { encoding: "utf-8", stdio: "pipe" });

      if (output.includes("already been verified")) {
        console.log("   ✅ Already verified\n");
        results.push({ futureId, address, status: "already_verified" });
      } else {
        console.log("   ✅ Verified\n");
        results.push({ futureId, address, status: "verified" });
      }
    } catch (error: any) {
      const stderr = error.stderr || "";
      const stdout = error.stdout || "";
      const combined = stdout + stderr;

      if (combined.includes("already been verified")) {
        console.log("   ✅ Already verified\n");
        results.push({ futureId, address, status: "already_verified" });
      } else if (combined.includes("verified successfully")) {
        console.log("   ✅ Verified\n");
        results.push({ futureId, address, status: "verified" });
      } else {
        // Extract a useful error message
        const match = combined.match(/Error [A-Z0-9]+:.*$/m) || combined.match(/Error:.*$/m);
        const errorMsg = match
          ? match[0]
          : combined.trim().split("\n").slice(-3).join("\n") || `Process exited with code ${error.status}`;
        console.log(`   ❌ Failed: ${errorMsg}\n`);
        results.push({ futureId, address, status: "failed", error: errorMsg });
      }
    }
  }

  // Summary
  const verified = results.filter((r) => r.status === "verified").length;
  const alreadyVerified = results.filter((r) => r.status === "already_verified").length;
  const failed = results.filter((r) => r.status === "failed");

  console.log("━".repeat(60));
  console.log(
    `✅ Verified: ${verified}  |  ⏭️ Already verified/skipped: ${alreadyVerified}  |  ❌ Failed: ${failed.length}`,
  );

  if (failed.length > 0) {
    console.log("\nFailed contracts:");
    for (const f of failed) {
      console.log(`  ${f.futureId}: ${f.error}`);
    }
  }

  console.log();
  return failed.length === 0 ? 0 : 1;
}

process.exit(main());
