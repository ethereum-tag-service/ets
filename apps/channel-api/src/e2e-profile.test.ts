import assert from "node:assert/strict";
import test from "node:test";
import { assertDistinctSponsoredAccounts, loadAccounts, loadConfig } from "../scripts/e2e/config.js";

const TAGGER_KEY = `0x${"11".repeat(32)}`;
const SIGNER_KEY = `0x${"22".repeat(32)}`;
const PAYER_KEY = `0x${"33".repeat(32)}`;
const E2E_ENV_KEYS = [
  "CHANNEL_API_E2E_BASE_URL",
  "CHANNEL_API_E2E_CHANNEL_REF",
  "CHANNEL_API_E2E_RPC_URL",
  "CHANNEL_API_E2E_TAGGER_KEY",
  "CHANNEL_API_E2E_AUTHORIZED_SIGNER_KEY",
  "CHANNEL_API_E2E_ROUTER_PAYER_KEY",
  "CHANNEL_API_E2E_ROUTER_SUBMITTER_KEY",
] as const;

function withE2EEnv(values: Partial<Record<(typeof E2E_ENV_KEYS)[number], string>>, run: () => void): void {
  const saved = Object.fromEntries(E2E_ENV_KEYS.map((key) => [key, process.env[key]]));
  try {
    for (const key of E2E_ENV_KEYS) delete process.env[key];
    Object.assign(process.env, {
      CHANNEL_API_E2E_BASE_URL: "https://channel-api.example",
      CHANNEL_API_E2E_CHANNEL_REF: "ETSAgent",
      CHANNEL_API_E2E_RPC_URL: "https://base-sepolia.example/rpc",
      CHANNEL_API_E2E_TAGGER_KEY: TAGGER_KEY,
      ...values,
    });
    run();
  } finally {
    for (const key of E2E_ENV_KEYS) {
      const value = saved[key];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test("launch profile needs only the tagger key and excludes the router", () => {
  withE2EEnv({}, () => {
    const config = loadConfig("launch");
    const accounts = loadAccounts(config);

    assert.equal(config.skipRouter, true);
    assert.equal(accounts.authorizedSigner.address, accounts.tagger.address);
    assert.equal(accounts.routerPayer.address, accounts.tagger.address);
    assert.equal(accounts.routerSubmitter.address, accounts.tagger.address);
  });
});

test("extended profile requires distinct attribution and router identities", () => {
  withE2EEnv({}, () => {
    assert.throws(() => loadAccounts(loadConfig("extended")), /CHANNEL_API_E2E_AUTHORIZED_SIGNER_KEY/);
  });

  withE2EEnv(
    {
      CHANNEL_API_E2E_AUTHORIZED_SIGNER_KEY: SIGNER_KEY,
      CHANNEL_API_E2E_ROUTER_PAYER_KEY: PAYER_KEY,
    },
    () => {
      const config = loadConfig("extended");
      const accounts = loadAccounts(config);

      assert.equal(config.skipRouter, false);
      assert.doesNotThrow(() => assertDistinctSponsoredAccounts(accounts));
      assert.notEqual(accounts.authorizedSigner.address, accounts.tagger.address);
      assert.notEqual(accounts.routerPayer.address, accounts.tagger.address);
    },
  );
});
