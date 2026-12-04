import assert from "node:assert/strict";
import test from "node:test";
import type { ChannelApiConfig } from "../config/index.js";
import { loadChannelApiConfig } from "../config/index.js";
import { type ChannelApiReadinessReport, DefaultChannelApiReadinessService } from "./service.js";

function readyReport(suffix: string): ChannelApiReadinessReport {
  return {
    status: "ready",
    buildSha: `sha-${suffix}`,
    chainId: 31337,
    checks: {
      rpc: { status: "ok", latencyMs: 1, chainId: 31337 },
      postgres: { status: "ok", latencyMs: 1, schemaVersion: 1, minimumSchemaVersion: 1 },
      redis: { status: "skipped", latencyMs: 0, message: "test" },
      signers: { status: "ok", submitter: { status: "ok", latencyMs: 1 }, treasury: { status: "ok", latencyMs: 1 } },
    },
    degraded: { subgraphLagSeconds: null },
  };
}

class CountingReadinessService extends DefaultChannelApiReadinessService {
  runCalls = 0;
  delayMs = 0;
  reportFor = (i: number) => readyReport(String(i));

  protected async runCheck(): Promise<ChannelApiReadinessReport> {
    this.runCalls += 1;
    const id = this.runCalls;
    if (this.delayMs > 0) {
      await new Promise((r) => setTimeout(r, this.delayMs));
    }
    return this.reportFor(id);
  }
}

function configWithTtl(ttlMs: number): ChannelApiConfig {
  return loadChannelApiConfig({
    CHANNEL_API_ENABLED: "false",
    CHANNEL_API_HOST: "127.0.0.1",
    CHANNEL_API_PORT: "3001",
    CHAIN_ID: "31337",
    COMMIT_SHA: "test-sha",
    NODE_ENV: "test",
    CHANNEL_API_POSTGRES_URL: "postgres://test:test@localhost:5432/test",
    CHANNEL_API_RPC_URL: "http://127.0.0.1:8545",
    CHANNEL_API_READYZ_CACHE_TTL_MS: String(ttlMs),
  });
}

test("readiness cache: consecutive calls within TTL share a cached report", async () => {
  const svc = new CountingReadinessService(configWithTtl(2_000));
  const a = await svc.check();
  const b = await svc.check();
  const c = await svc.check();
  assert.equal(svc.runCalls, 1, "runCheck should fire exactly once for three sequential calls within the TTL");
  assert.equal(a.buildSha, "sha-1");
  assert.equal(b.buildSha, "sha-1", "second call returns cached report");
  assert.equal(c.buildSha, "sha-1", "third call returns cached report");
});

test("readiness cache: inflight dedupe coalesces concurrent cold-cache calls", async () => {
  const svc = new CountingReadinessService(configWithTtl(2_000));
  svc.delayMs = 30;
  const results = await Promise.all(Array.from({ length: 50 }, () => svc.check()));
  assert.equal(svc.runCalls, 1, "50 concurrent cold-cache calls should resolve to one runCheck invocation");
  for (const r of results) assert.equal(r.buildSha, "sha-1", "all concurrent callers receive the same report");
});

test("readiness cache: a new check fires after the TTL expires", async () => {
  const svc = new CountingReadinessService(configWithTtl(20));
  await svc.check();
  assert.equal(svc.runCalls, 1);
  await new Promise((r) => setTimeout(r, 40));
  await svc.check();
  assert.equal(svc.runCalls, 2, "runCheck should fire again after the cache TTL expires");
});

test("readiness cache: not_ready results are cached the same as ready results", async () => {
  const svc = new CountingReadinessService(configWithTtl(2_000));
  svc.reportFor = (i: number) => ({ ...readyReport(String(i)), status: "not_ready" });
  const a = await svc.check();
  const b = await svc.check();
  assert.equal(svc.runCalls, 1, "not_ready result is cached so the next probe doesn't burn another DB/RPC roundtrip");
  assert.equal(a.status, "not_ready");
  assert.equal(b.status, "not_ready");
});

test("readiness cache: inflight slot is released after the backing check resolves", async () => {
  const svc = new CountingReadinessService(configWithTtl(20));
  svc.delayMs = 30;
  await svc.check();
  await new Promise((r) => setTimeout(r, 40));
  await svc.check();
  assert.equal(svc.runCalls, 2, "second invocation must run when both cache and inflight are clear");
});
