import { spawn } from "node:child_process";
import process from "node:process";
import { buildChannelApiApp } from "../../src/app.ts";
import { loadChannelApiConfig } from "../../src/config/index.ts";

const DEFAULT_PORT = 34123;
const DISCOVERY_PAY_TO = "0x2222222222222222222222222222222222222222";

async function main(): Promise<void> {
  const externalUrl = trimSlash(process.env.CHANNEL_API_DISCOVERY_CHECK_URL ?? "");
  const channelRef =
    process.env.CHANNEL_API_DISCOVERY_CHECK_CHANNEL_REF ?? process.env.CHANNEL_API_E2E_CHANNEL_REF ?? "ETSChannel";
  if (externalUrl) {
    await runAgentCashDiscoveryCheck(externalUrl, channelRef);
    return;
  }

  const port = Number.parseInt(process.env.CHANNEL_API_DISCOVERY_VALIDATE_PORT ?? String(DEFAULT_PORT), 10);
  if (!Number.isFinite(port) || port <= 0) {
    throw new Error("CHANNEL_API_DISCOVERY_VALIDATE_PORT must be a positive integer");
  }

  const baseUrl = `http://127.0.0.1:${port}`;
  const app = await buildChannelApiApp({
    config: loadChannelApiConfig({
      CHANNEL_API_ENABLED: "false",
      CHANNEL_API_HOST: "127.0.0.1",
      CHANNEL_API_PORT: String(port),
      CHANNEL_API_PUBLIC_BASE_URL: baseUrl,
      CHANNEL_API_DISCOVERY_PAY_TO: DISCOVERY_PAY_TO,
      CHANNEL_API_DISCOVERY_PRICE_USD: "0.07",
      CHAIN_ID: "84532",
      COMMIT_SHA: "discovery-check",
      NODE_ENV: "test",
    }),
    balancePollerService: {
      close: async () => {},
      runOnce: async () => ({ channelsObserved: 0, failures: 0, submittersObserved: 0, tiersObserved: [] }),
      start: async () => {},
    },
    capabilitiesService: {
      close: async () => {},
      getCapabilities: async () => {
        throw new Error("discovery validator must not call live capabilities");
      },
      invalidateChannel: () => {},
      listChannels: async () => ({
        channels: [],
        total: 0,
        _meta: { limit: 25, nextCursor: null, readBlockNumber: 0 },
      }),
    },
    quoteService: {
      getQuote: async () => {
        throw new Error("discovery validator must not call quote");
      },
    },
    readinessService: {
      check: async () => ({
        buildSha: "discovery-check",
        chainId: 84532,
        checks: {},
        degraded: {},
        status: "ready",
      }),
    } as any,
    reconciliationService: {
      attestOperation: async () => {
        throw new Error("discovery validator must not call operation attestation");
      },
      close: async () => {},
      runOnce: async () => ({ attempted: 0, completed: 0, failed: 0, recovered: 0 }),
      start: async () => {},
    } as any,
    tagService: {
      submitTag: async () => {
        throw new Error("discovery validator must not call tag submission");
      },
    },
    txPlanService: {
      createPlan: async () => {
        throw new Error("discovery validator must not call tx-plan");
      },
    },
  });

  try {
    await app.listen({ host: "127.0.0.1", port });
    await runAgentCashDiscoveryCheck(baseUrl, channelRef);
  } finally {
    await app.close();
  }
}

async function runAgentCashDiscoveryCheck(baseUrl: string, channelRef: string): Promise<void> {
  const checkUrl = `${baseUrl}/channels/${encodeURIComponent(channelRef)}/tag`;
  await runCommand("npx", ["@agentcash/discovery", "discover", baseUrl], baseUrl);
  await runCommand("npx", ["@agentcash/discovery", "check", checkUrl], checkUrl);
}

async function runCommand(command: string, args: string[], channelApiUrl: string): Promise<void> {
  console.log(`Running: ${command} ${args.join(" ")}`);
  await new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, {
      env: { ...process.env, CHANNEL_API_URL: channelApiUrl, npm_config_yes: "true" },
      stdio: "inherit",
    });
    child.once("error", reject);
    child.once("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${command} ${args.join(" ")} exited with code ${code ?? "unknown"}`));
    });
  });
}

function trimSlash(value: string): string {
  return value.trim().replace(/\/+$/, "");
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
