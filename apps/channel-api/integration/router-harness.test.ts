import assert from "node:assert/strict";
import test from "node:test";
import pino from "pino";
import { buildChannelApiApp } from "../src/app.js";
import { loadChannelApiConfig } from "../src/config/index.js";
import { closeChannelApiDb } from "../src/db/client.js";
import { routerIntegrationScenarios, validateRouterScenarioMatrix } from "./router-scenario-matrix.js";
import { startSponsoredHarnessRuntime } from "./runtime.js";

const DEFAULT_SUBMITTER_KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const DEFAULT_TREASURY_KEY = "0x59c6995e998f97a5a0044966f094538dbf0f4ab25f52e36f5f2b7c2c8a5a9f16";

test("router integration matrix covers attested, watcher, finality, and tamper scope", () => {
  const errors = validateRouterScenarioMatrix();
  assert.deepEqual(errors, []);
  assert.equal(
    routerIntegrationScenarios.some((scenario) => scenario.id === "router-attested-happy"),
    true,
  );
  assert.equal(
    routerIntegrationScenarios.some((scenario) => scenario.id === "router-watcher-happy"),
    true,
  );
  assert.equal(
    routerIntegrationScenarios.some((scenario) => scenario.surface === "observability"),
    true,
  );
});

test(
  "router harness boots two API instances against the shared live integration runtime",
  { skip: integrationSkipReason() },
  async () => {
    const runtime = await startSponsoredHarnessRuntime();
    const config = loadChannelApiConfig({
      ...process.env,
      CHANNEL_API_ENABLED: "true",
      CHANNEL_API_ENV: "development",
      CHANNEL_API_FINALITY_DEPTH_BASE_SEPOLIA: "1",
      CHANNEL_API_OPERATION_RECONCILIATION_BACKFILL_BLOCKS: "500",
      CHANNEL_API_OPERATION_RECONCILIATION_POLL_MS: "1000",
      CHANNEL_API_POSTGRES_URL: runtime.postgresUrl,
      CHANNEL_API_REDIS_URL: runtime.redisUrl,
      CHANNEL_API_RPC_URL: runtime.rpcUrl,
      CHAIN_ID: String(runtime.chainId),
      ETS_CHANNEL_API_KEY: process.env.ETS_CHANNEL_API_KEY ?? DEFAULT_SUBMITTER_KEY,
      ETS_CHANNEL_API_TREASURY_KEY: process.env.ETS_CHANNEL_API_TREASURY_KEY ?? DEFAULT_TREASURY_KEY,
      NODE_ENV: "test",
    });

    const logger = pino({ level: "silent" });
    const first = await buildChannelApiApp({ config, logger });
    const second = await buildChannelApiApp({ config, logger });

    try {
      await Promise.all([first.listen({ host: "127.0.0.1", port: 0 }), second.listen({ host: "127.0.0.1", port: 0 })]);

      const [firstReady, secondReady] = await Promise.all([fetchJson(first, "/readyz"), fetchJson(second, "/readyz")]);
      assert.equal(firstReady.body.status, "ready");
      assert.equal(secondReady.body.status, "ready");
      assert.equal(firstReady.body.checks.rpc.chainId, 84532);
      assert.equal(firstReady.body.checks.postgres.status, "ok");
      assert.equal(firstReady.body.checks.redis.status, "ok");
    } finally {
      await Promise.allSettled([first.close(), second.close()]);
      await closeChannelApiDb();
      await runtime.cleanup();
    }
  },
);

function integrationSkipReason(): string | false {
  if (process.env.CHANNEL_API_ROUTER_INTEGRATION === "1") return false;
  return "set CHANNEL_API_ROUTER_INTEGRATION=1 with an Anvil Base Sepolia fork to run the live router harness";
}

async function fetchJson(app: Awaited<ReturnType<typeof buildChannelApiApp>>, path: string) {
  const address = app.server.address();
  if (!address || typeof address === "string") throw new Error("Fastify app did not bind to a TCP port");
  const response = await fetch(`http://127.0.0.1:${address.port}${path}`);
  const body = await response.json();
  return { body, statusCode: response.status };
}
