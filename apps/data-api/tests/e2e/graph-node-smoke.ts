import { execSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import axios from "axios";

const ROOT_DIR = path.resolve(__dirname, "../../../..");
const STACK_MANAGER = path.join(ROOT_DIR, "scripts/stack/stack-manager.sh");
const ETS_CLI = path.join(ROOT_DIR, "packages/ets-cli/dist/index.js");

const SUBGRAPH_URL = process.env.ETS_SUBGRAPH_URL || "http://localhost:8000/subgraphs/name/ets-local";
const RPC_URL = process.env.RPC_URL || "http://127.0.0.1:8545";
const RUN_TARGET_DATA = process.env.ETS_E2E_TARGET_DATA !== "0";
const START_STACK = process.env.ETS_E2E_START_STACK !== "0";
const RUN_SEED = process.env.ETS_E2E_SEED !== "0";
// Opt-in for runners that may lack the local stack (ci-data-api-tests.sh):
// when prerequisites are missing, skip with the reasons listed instead of failing.
const ALLOW_SKIP = process.env.ETS_E2E_ALLOW_SKIP === "1";
const SEED_COUNT = Number.parseInt(process.env.ETS_E2E_SEED_COUNT || "2", 10);
const WAIT_FOR_COINS = process.env.ETS_E2E_WAIT_FOR_COINS === "1";
const RUN_TRADES = process.env.ETS_E2E_TRADES === "1";

const GRAPH_LOG_PATH = path.join(ROOT_DIR, ".stack/logs/graph-node.log");

function runCommand(command: string, extraEnv: Record<string, string> = {}): void {
  execSync(command, {
    stdio: "inherit",
    env: { ...process.env, ...extraEnv },
  });
}

async function graphQuery<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
  try {
    const response = await axios.post(
      SUBGRAPH_URL,
      { query, variables },
      { headers: { "Content-Type": "application/json" } },
    );

    if (response.data?.errors) {
      logFailureContext("GraphQL returned errors", query, variables, response.data.errors);
      throw new Error(JSON.stringify(response.data.errors, null, 2));
    }

    return response.data?.data as T;
  } catch (error) {
    logFailureContext(
      "GraphQL request failed",
      query,
      variables,
      error instanceof Error ? { message: error.message } : error,
    );
    throw error;
  }
}

function tailLog(filePath: string, lines = 120): string {
  if (!fs.existsSync(filePath)) {
    return `Log file not found: ${filePath}`;
  }
  const content = fs.readFileSync(filePath, "utf8");
  const parts = content.trim().split("\n");
  return parts.slice(Math.max(0, parts.length - lines)).join("\n");
}

function logFailureContext(message: string, query: string, variables: Record<string, unknown>, context: any): void {
  console.error(`\n❌ ${message}`);
  console.error(`Query:\n${query}`);
  console.error(`Variables:\n${JSON.stringify(variables, null, 2)}`);
  if (context) {
    console.error(`Context:\n${JSON.stringify(context, null, 2)}`);
  }
  console.error(`\n--- graph-node log tail ---\n${tailLog(GRAPH_LOG_PATH)}`);
}

async function waitFor<T>(fn: () => Promise<T>, predicate: (value: T) => boolean, label: string): Promise<T> {
  const timeoutMs = Number.parseInt(process.env.ETS_E2E_TIMEOUT_MS || "180000", 10);
  const start = Date.now();

  while (Date.now() - start < timeoutMs) {
    const value = await fn();
    if (predicate(value)) {
      return value;
    }
    await new Promise((resolve) => setTimeout(resolve, 3000));
  }

  console.error(`\n--- graph-node log tail (timeout: ${label}) ---\n${tailLog(GRAPH_LOG_PATH, 60)}`);
  throw new Error(`Timeout waiting for ${label}`);
}

async function ensureSubgraphReady(): Promise<void> {
  const metaQuery = "query Meta { _meta { hasIndexingErrors block { number } } }";

  const meta = await waitFor(
    () => graphQuery<{ _meta: { hasIndexingErrors: boolean } }>(metaQuery),
    (value) => value?._meta?.hasIndexingErrors === false,
    "subgraph indexing",
  );

  if (meta._meta.hasIndexingErrors) {
    throw new Error("Subgraph reports indexing errors");
  }
}

const SMOKE_QUERY = `
    query Smoke {
      tags(first: 1, orderBy: timestamp, orderDirection: desc) {
        id
        machineName
        status
        coinAddress
        channel { id name }
        creatorUser { id }
      }
      targets(first: 1, orderBy: created, orderDirection: desc) {
        id
        targetURI
        targetType
      }
      taggingRecords(first: 1, orderBy: timestamp, orderDirection: desc) {
        id
        recordType
        timestamp
        channel { id }
        taggerUser { id }
        target { id }
        tags { id }
        lastOperationId
      }
      taggingRecordOperations(first: 1, orderBy: timestamp, orderDirection: desc) {
        id
        action
        taggingRecord { id }
        taggerUser { id }
        gasSponsorUser { id }
      }
      channels(first: 1, orderBy: firstSeen, orderDirection: desc) {
        id
        name
        ownerUser { id }
        creatorUser { id }
      }
      users(first: 1, orderBy: firstSeen, orderDirection: desc) {
        id
        isCreator
        isTagger
        isSponsor
      }
      creators(first: 1, orderBy: firstSeen, orderDirection: desc) {
        id
        tagsCreated
      }
      platform(id: "ETSPlatform") {
        id
        taggingFeesRevenueEth
        tradingFeesRevenueEth
        totalRevenueEth
        mintedTagCount
      }
      tagCoinMetrics_collection(first: 1, orderBy: lastUpdated, orderDirection: desc) {
        id
        totalSupply
        holderCount
      }
      tagCoinHolders(first: 1) {
        id
        coin { id }
      }
    }
  `;

async function fetchRequiredData(): Promise<any> {
  return graphQuery<any>(SMOKE_QUERY);
}

function assertNonEmpty<T>(items: T[] | null | undefined, label: string, query: string, context: any): void {
  if (!items || items.length === 0) {
    logFailureContext(`Expected ${label} data`, query, {}, context);
    throw new Error(`Missing ${label}`);
  }
}

const OBSERVATION_QUERY = `
    query Observation($tx: Bytes!) {
      targetDataObservations(where: { transactionHash: $tx }) {
        id
        tagger
        channel
        attributionMode
        targetDataVersion
        targetDataHash
        targetData
        classification
        title
        target { id targetURI }
      }
    }
  `;

/**
 * Direct agent SELF path (spec §15.1): a fresh agent wallet signs and submits
 * one tagging input carrying a v0 observation straight to ETSChannel through
 * the CLI's --self-fund path, then the observation is read back from the graph.
 * No ETS HTTP service is involved; the only infrastructure is the RPC node and
 * graph-node.
 */
function hasCommand(command: string): boolean {
  try {
    execSync(`command -v ${command}`, { stdio: "ignore", shell: "/bin/bash" });
    return true;
  } catch {
    return false;
  }
}

async function rpcClientVersion(): Promise<string | null> {
  try {
    const response = await axios.post(
      RPC_URL,
      { jsonrpc: "2.0", id: 1, method: "web3_clientVersion", params: [] },
      { timeout: 5000 },
    );
    return typeof response.data?.result === "string" ? response.data.result : null;
  } catch {
    return null;
  }
}

async function subgraphReachable(): Promise<boolean> {
  try {
    await axios.post(SUBGRAPH_URL, { query: "{ _meta { block { number } } }" }, { timeout: 5000 });
    return true;
  } catch {
    return false;
  }
}

function isLocalUrl(url: string): boolean {
  const { hostname } = new URL(url);
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1";
}

/** Everything the selected smoke steps need, as human-readable gaps. */
async function missingPrerequisites(): Promise<string[]> {
  const missing: string[] = [];
  if (START_STACK && !hasCommand("docker")) missing.push("docker (ETS_E2E_START_STACK=1 starts Anvil and graph-node)");
  if (START_STACK && !process.env.ALCHEMY_API_KEY) missing.push("ALCHEMY_API_KEY (Base Sepolia fork source)");
  if ((RUN_SEED || RUN_TARGET_DATA) && !hasCommand("cast")) missing.push("cast (Foundry)");
  if (RUN_SEED && !(process.env.ETS_DEPLOYER_KEY && process.env.ETS_PLATFORM_KEY)) {
    missing.push("ETS_DEPLOYER_KEY and ETS_PLATFORM_KEY (seeding)");
  }
  if (RUN_TARGET_DATA && !fs.existsSync(ETS_CLI)) missing.push(`${ETS_CLI} (build @ethereum-tag-service/ets-cli)`);
  if (!START_STACK) {
    if ((await rpcClientVersion()) === null) missing.push(`a JSON-RPC node at ${RPC_URL}`);
    if (!(await subgraphReachable())) missing.push(`a subgraph at ${SUBGRAPH_URL}`);
  }
  return missing;
}

/**
 * The target-data step funds a throwaway wallet with anvil_setBalance and
 * must read back from the graph that indexes that same chain, so it only runs
 * against a local Anvil RPC and a local subgraph.
 */
async function assertLocalAnvilTarget(): Promise<void> {
  const clientVersion = await rpcClientVersion();
  if (!clientVersion || !/anvil/i.test(clientVersion) || !isLocalUrl(SUBGRAPH_URL)) {
    throw new Error(
      `The target-data step needs a local Anvil RPC and a local subgraph (RPC ${RPC_URL} reports ` +
        `"${clientVersion ?? "unreachable"}", subgraph ${SUBGRAPH_URL}). Set ETS_E2E_TARGET_DATA=0 to run without it.`,
    );
  }
}

async function smokeDirectSelfTargetData(): Promise<void> {
  await assertLocalAnvilTarget();
  const wallet = JSON.parse(execSync("cast wallet new --json", { encoding: "utf8" }))[0] as {
    address: string;
    private_key: string;
  };
  execSync(`cast rpc anvil_setBalance ${wallet.address} 0x8ac7230489e80000 --rpc-url ${RPC_URL}`, {
    stdio: "ignore",
  });

  const stamp = Date.now();
  const targetURI = `https://ets.xyz/e2e/target-data/${stamp}`;
  const metadata = JSON.stringify({ title: `ETS e2e observation ${stamp}` });
  const cliOutput = execSync(
    `node "${ETS_CLI}" --network anvilFork tags apply "${targetURI}" "#e2eTargetData${stamp}" ` +
      `--attribution self --self-fund --target-data '${metadata}'`,
    // --network anvilFork reads RPC_URL_ANVIL_FORK; pin it to the RPC funded above.
    { encoding: "utf8", env: { ...process.env, PRIVATE_KEY: wallet.private_key, RPC_URL_ANVIL_FORK: RPC_URL } },
  );
  const txHash = cliOutput.match(/Transaction:\s*(0x[0-9a-fA-F]{64})/)?.[1]?.toLowerCase();
  if (!txHash) {
    throw new Error(`CLI did not report a transaction hash:\n${cliOutput}`);
  }
  console.log(`Direct SELF target-data tx: ${txHash} (agent ${wallet.address})`);

  const result = await waitFor(
    () => graphQuery<{ targetDataObservations: any[] }>(OBSERVATION_QUERY, { tx: txHash }),
    (value) => (value?.targetDataObservations?.length ?? 0) > 0,
    "target-data observation",
  );
  const observations = result.targetDataObservations;
  const expectedBytes = `0x${Buffer.from(metadata, "utf8").toString("hex")}`;
  const observation = observations[0];
  const failures = [
    observations.length === 1 ? "" : `expected 1 observation, got ${observations.length}`,
    observation.targetData === expectedBytes ? "" : "targetData bytes differ from the submitted bytes",
    observation.tagger === wallet.address.toLowerCase() ? "" : "tagger is not the agent wallet",
    observation.attributionMode === "SELF" ? "" : `attributionMode ${observation.attributionMode}`,
    observation.targetDataVersion === 1 ? "" : `targetDataVersion ${observation.targetDataVersion}`,
    observation.classification === "VALID" ? "" : `classification ${observation.classification}`,
    observation.target.targetURI === targetURI ? "" : "target URI mismatch",
    observation.title === `ETS e2e observation ${stamp}` ? "" : "title projection mismatch",
  ].filter(Boolean);
  if (failures.length > 0) {
    logFailureContext("Target-data observation mismatch", OBSERVATION_QUERY, { tx: txHash }, { failures, observation });
    throw new Error(`Target-data observation mismatch: ${failures.join("; ")}`);
  }
  console.log(`Observation ${observation.id} indexed: ${JSON.stringify(observation)}`);
}

async function main(): Promise<void> {
  const missing = await missingPrerequisites();
  if (missing.length > 0) {
    const detail = missing.map((item) => `  - ${item}`).join("\n");
    if (ALLOW_SKIP) {
      console.warn(`SKIPPED graph-node e2e smoke (ETS_E2E_ALLOW_SKIP=1); missing prerequisites:\n${detail}`);
      return;
    }
    throw new Error(`Missing prerequisites (set ETS_E2E_ALLOW_SKIP=1 to skip instead):\n${detail}`);
  }

  if (START_STACK) {
    runCommand(`bash "${STACK_MANAGER}" start anvil --profile dev-full`);
    runCommand(`bash "${STACK_MANAGER}" start graph-node --profile dev-full`);
  }

  if (RUN_SEED) {
    runCommand(`bash "${STACK_MANAGER}" seed ${SEED_COUNT}`, {
      STACK_PROFILE: "local",
      WAIT_FOR_COINS: WAIT_FOR_COINS ? "true" : "false",
    });
    if (RUN_TRADES) {
      runCommand(`bash "${STACK_MANAGER}" seed-trades 1`, { STACK_PROFILE: "local" });
    }
  }

  await ensureSubgraphReady();

  const query = "query Smoke { tags(first: 1) { id } }";
  await waitFor(
    () => graphQuery<any>(query),
    (value) => Array.isArray(value?.tags) && value.tags.length > 0,
    "tags",
  );

  const data = await fetchRequiredData();

  assertNonEmpty(data.tags, "tags", SMOKE_QUERY, data);
  assertNonEmpty(data.targets, "targets", SMOKE_QUERY, data);
  assertNonEmpty(data.taggingRecords, "taggingRecords", SMOKE_QUERY, data);
  assertNonEmpty(data.taggingRecordOperations, "taggingRecordOperations", SMOKE_QUERY, data);
  assertNonEmpty(data.channels, "channels", SMOKE_QUERY, data);
  assertNonEmpty(data.users, "users", SMOKE_QUERY, data);
  assertNonEmpty(data.creators, "creators", SMOKE_QUERY, data);

  if (!data.platform) {
    logFailureContext("Expected platform data", SMOKE_QUERY, {}, data);
    throw new Error("Missing platform");
  }

  // If minted tags exist, ensure coin metrics/holders are present when available.
  const mintedCount = Number.parseInt(data.platform.mintedTagCount || "0", 10);
  if (mintedCount > 0) {
    assertNonEmpty(data.tagCoinMetrics_collection, "tagCoinMetrics_collection", SMOKE_QUERY, data);
  }

  if (RUN_TARGET_DATA) {
    await smokeDirectSelfTargetData();
  }

  console.log("\n✅ Graph-node e2e smoke passed.");
}

main().catch((error) => {
  console.error("\nE2E smoke failed:", error instanceof Error ? error.message : error);
  process.exit(1);
});
