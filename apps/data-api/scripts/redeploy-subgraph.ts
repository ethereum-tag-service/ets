/**
 * Fast subgraph redeploy script for local development iteration
 *
 * Reads the persisted fork block from .fork-block file and redeploys
 * the subgraph without re-indexing historical data.
 *
 * Usage: pnpm run graph:redeploy
 */

import { execSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

function runCommand(command: string, cwd?: string): void {
  console.info(`Executing: ${command}`);
  execSync(command, { stdio: "inherit", cwd: cwd || process.cwd() });
}

async function assertSubgraphQueryable(maxWaitMs = 30_000): Promise<void> {
  const start = Date.now();
  let lastMessage = "Subgraph not queryable yet";

  while (Date.now() - start < maxWaitMs) {
    const response = await fetch("http://localhost:8000/subgraphs/name/ets-local", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query: "{ _meta { block { number } } }" }),
    });

    const payload = (await response.json()) as {
      data?: { _meta?: { block?: { number?: number } } };
      errors?: Array<{ message?: string }>;
    };

    if (response.ok && payload.data?._meta?.block) {
      return;
    }

    lastMessage =
      payload.errors
        ?.map((error) => error.message)
        .filter(Boolean)
        .join("; ") || `HTTP ${response.status} from local GraphQL endpoint`;

    await new Promise((resolve) => setTimeout(resolve, 1000));
  }

  throw new Error(lastMessage);
}

async function main(): Promise<void> {
  try {
    // Read fork block from persisted file
    const forkBlockFile = path.join(__dirname, "../.fork-block");

    if (!fs.existsSync(forkBlockFile)) {
      console.error("❌ No fork block file found!");
      console.error("");
      console.error("This script requires an active Anvil fork started via start-stack.sh");
      console.error("Please run: ./scripts/start-stack.sh --network local");
      console.error("");
      console.error("The fork block is automatically saved when Anvil starts and");
      console.error("allows fast subgraph iteration without re-indexing historical blocks.");
      process.exit(1);
    }

    const forkBlock = Number.parseInt(fs.readFileSync(forkBlockFile, "utf8").trim(), 10);

    if (Number.isNaN(forkBlock)) {
      console.error("❌ Invalid fork block in .fork-block file");
      process.exit(1);
    }

    console.info("");
    console.info("🚀 Fast Subgraph Redeploy");
    console.info("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━");
    console.info(`📍 Fork Block: ${forkBlock}`);
    console.info("⚡ Skipping historical indexing for fast iteration");
    console.info("");

    // Generate YAML with fork block
    console.info("📝 Generating subgraph.yaml with fork block as startBlock...");
    runCommand(`ts-node scripts/generate-yaml.ts --target localhost --environment localhost --dev-block ${forkBlock}`);

    // Codegen
    console.info("🔧 Generating code from schema...");
    runCommand("graph codegen --output-dir src/generated");

    // Build
    console.info("🏗️  Building subgraph...");
    runCommand("graph build");

    // Remove existing deployment
    console.info("🗑️  Removing existing subgraph...");
    try {
      runCommand("graph remove --node http://localhost:8020/ ets-local");
    } catch {
      // Ignore error if subgraph doesn't exist
      console.info("   (no existing subgraph to remove)");
    }

    // Create fresh
    console.info("✨ Creating fresh subgraph...");
    runCommand("graph create --node http://localhost:8020/ ets-local");

    // Deploy
    console.info("🚢 Deploying subgraph...");
    runCommand("graph deploy --node http://localhost:8020/ --ipfs http://localhost:5001 ets-local --version-label dev");

    console.info("🔎 Verifying local GraphQL deployment...");
    await assertSubgraphQueryable();

    console.info("");
    console.info("✅ Subgraph redeployed successfully!");
    console.info("📊 GraphQL endpoint: http://localhost:8000/subgraphs/name/ets-local");
    console.info("");
  } catch (error) {
    console.error("❌ Redeploy failed:");
    if (error instanceof Error) {
      console.error(error.message);
    }
    process.exit(1);
  }
}

main();
