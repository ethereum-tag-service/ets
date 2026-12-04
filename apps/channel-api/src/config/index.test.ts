import assert from "node:assert/strict";
import test from "node:test";
import { loadChannelApiConfig, validateChannelApiConfig } from "./index.js";

const PAY_TO = "0x2222222222222222222222222222222222222222";
const PRIVATE_KEY = `0x${"11".repeat(32)}`;

function createProductionConfig(overrides: NodeJS.ProcessEnv = {}) {
  return loadChannelApiConfig({
    CHANNEL_API_ENABLED: "true",
    CHANNEL_API_ENV: "production",
    CHANNEL_API_POSTGRES_URL: "postgres://channel-api",
    CHANNEL_API_PUBLIC_BASE_URL: "https://api.ets.xyz",
    CHANNEL_API_DISCOVERY_PAY_TO: PAY_TO,
    CHANNEL_API_DISCOVERY_PRICE_USD: "0.10",
    CHANNEL_API_RPC_URL: "https://base-mainnet.example/rpc",
    CHAIN_ID: "8453",
    ETS_CHANNEL_API_KEY: PRIVATE_KEY,
    ETS_CHANNEL_API_TREASURY_KEY: PRIVATE_KEY,
    NODE_ENV: "production",
    ...overrides,
  });
}

test("production discovery config fails closed for unsafe x402 metadata", () => {
  assert.deepEqual(validateChannelApiConfig(createProductionConfig()), []);

  const cases: [string, NodeJS.ProcessEnv, RegExp][] = [
    ["missing public base URL", { CHANNEL_API_PUBLIC_BASE_URL: "" }, /CHANNEL_API_PUBLIC_BASE_URL is required/],
    ["localhost public base URL", { CHANNEL_API_PUBLIC_BASE_URL: "https://localhost:3001" }, /localhost or private/],
    ["http public base URL", { CHANNEL_API_PUBLIC_BASE_URL: "http://api.ets.xyz" }, /must use https/],
    ["staging production host", { CHANNEL_API_PUBLIC_BASE_URL: "https://staging.ets.xyz" }, /staging or test/],
    ["zero payTo", { CHANNEL_API_DISCOVERY_PAY_TO: "0x0000000000000000000000000000000000000000" }, /non-zero address/],
    ["default placeholder price", { CHANNEL_API_DISCOVERY_PRICE_USD: "" }, /default 0\.02 USD placeholder/],
    ["invalid price", { CHANNEL_API_DISCOVERY_PRICE_USD: "free" }, /positive USD decimal/],
    ["Base Sepolia production chain", { CHAIN_ID: "84532" }, /Base mainnet in production/],
  ];

  for (const [name, overrides, expected] of cases) {
    assert.match(validateChannelApiConfig(createProductionConfig(overrides)).join("\n"), expected, name);
  }
});

test("staging x402 validation allows explicit Base Sepolia metadata", () => {
  const config = createProductionConfig({
    CHANNEL_API_ENV: "staging",
    CHANNEL_API_PUBLIC_BASE_URL: "https://staging.ets.xyz",
    CHANNEL_API_RPC_URL: "https://base-sepolia.example/rpc",
    CHAIN_ID: "84532",
  });

  assert.deepEqual(validateChannelApiConfig(config), []);
});

test("test faucet config is static public metadata", () => {
  const config = loadChannelApiConfig({
    CHANNEL_API_TEST_FAUCET_URL: "https://faucet.circle.com",
  });

  assert.deepEqual(config.discovery.testFaucet, {
    type: "circle-testnet",
    url: "https://faucet.circle.com/",
    note: "Base Sepolia testnet USDC. Required for router-mode tagging.",
  });

  assert.throws(
    () => loadChannelApiConfig({ CHANNEL_API_TEST_FAUCET_URL: "https://user:secret@faucet.circle.com/" }),
    /must not include credentials/,
  );
  assert.throws(
    () => loadChannelApiConfig({ CHANNEL_API_TEST_FAUCET_URL: "https://faucet.circle.com/?api_key=secret" }),
    /must not include credentials/,
  );
});
