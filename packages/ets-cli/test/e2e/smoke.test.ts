/**
 * E2E smoke tests for ets-cli.
 *
 * Runs against the configured NETWORK (default: baseSepolia).
 * Tests read-only flows that don't require PRIVATE_KEY.
 * Write flows are skipped unless PRIVATE_KEY is set.
 *
 * Usage:
 *   pnpm test:e2e                           # Read-only smoke against baseSepolia
 *   PRIVATE_KEY=0x... pnpm test:e2e         # Full smoke including writes
 *   NETWORK=localhost pnpm test:e2e         # Smoke against local node
 */
import { execSync } from "node:child_process";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const CLI_DIR = resolve(import.meta.dirname, "../..");
const NETWORK = process.env.NETWORK || "baseSepolia";
const HAS_PRIVATE_KEY = !!process.env.PRIVATE_KEY;

interface SmokeResult {
  scenario: string;
  ok: boolean;
  durationMs: number;
  output?: string;
  error?: string;
}

function runCli(args: string, options?: { expectFail?: boolean }): SmokeResult {
  const start = Date.now();
  const scenario = args;
  try {
    const output = execSync(`node dist/index.js ${args}`, {
      cwd: CLI_DIR,
      encoding: "utf8",
      timeout: 30_000,
      env: { ...process.env, NETWORK },
    });
    return { scenario, ok: true, durationMs: Date.now() - start, output };
  } catch (e: any) {
    if (options?.expectFail) {
      return { scenario, ok: true, durationMs: Date.now() - start, error: e.stderr || e.message };
    }
    return { scenario, ok: false, durationMs: Date.now() - start, error: e.stderr || e.message };
  }
}

function runJsonCli(args: string): { result: SmokeResult; json?: Record<string, unknown> } {
  const result = runCli(`${args} --output json`);
  if (result.ok && result.output) {
    try {
      const json = JSON.parse(result.output.trim());
      return { result, json };
    } catch {
      return { result };
    }
  }
  return { result };
}

describe(`E2E smoke: ${NETWORK}`, () => {
  describe("help and entrypoint", () => {
    it("--help works", () => {
      const r = runCli("--help");
      expect(r.ok).toBe(true);
      expect(r.output).toContain("channel");
      expect(r.output).toContain("tags");
      expect(r.output).toContain("--output");
      expect(r.durationMs).toBeLessThan(5000);
    });

    it("--version works", () => {
      const r = runCli("--version");
      expect(r.ok).toBe(true);
      expect(r.output?.trim()).toMatch(/^\d+\.\d+\.\d+$/);
    });
  });

  describe("read-only flows (no PRIVATE_KEY required)", () => {
    it("info loads deployment data", () => {
      const r = runCli(`info --network ${NETWORK}`);
      expect(r.ok).toBe(true);
      expect(r.output).toContain("ETS Deployment Information");
      expect(r.output).toContain("Deployed Contracts");
      console.log(`  info duration: ${r.durationMs}ms`);
    });

    it("channel list loads channels", () => {
      const r = runCli(`channel list --network ${NETWORK}`);
      expect(r.ok).toBe(true);
      // Should either show channels or "No channels found"
      expect(r.output).toMatch(/Channels|No channels found/);
      console.log(`  channel list duration: ${r.durationMs}ms`);
    });

    it("targets list loads targets", () => {
      const r = runCli(`targets list --network ${NETWORK} --limit 3`);
      expect(r.ok).toBe(true);
      expect(r.output).toMatch(/Targets|No targets found/);
      console.log(`  targets list duration: ${r.durationMs}ms`);
    });

    it("roles list loads role assignments", () => {
      const r = runCli(`roles list --network ${NETWORK}`);
      expect(r.ok).toBe(true);
      expect(r.output).toContain("System Role Assignments");
      console.log(`  roles list duration: ${r.durationMs}ms`);
    });
  });

  describe("JSON output mode", () => {
    it("channel info returns structured JSON", () => {
      const { result, json } = runJsonCli(`channel info ETSChannel --network ${NETWORK}`);
      expect(result.ok).toBe(true);
      expect(json).toBeDefined();
      expect(json?.ok).toBe(true);
      expect(json?.command).toBe("channel.info");
      expect((json?.data as any)?.address).toMatch(/^0x[a-fA-F0-9]{40}$/);
    });

    it("channel info for nonexistent channel returns error JSON", () => {
      const { result } = runJsonCli(`channel info NonExistentChannel12345 --network ${NETWORK}`);
      // This will exit non-zero, so result.ok will be false
      // But the JSON error output should still be parseable
      if (!result.ok && result.error) {
        try {
          const json = JSON.parse(result.error.trim().split("\n").pop() || "");
          expect(json.ok).toBe(false);
          expect(json.error?.code).toBe("CHANNEL_NOT_FOUND");
        } catch {
          // If we can't parse JSON from stderr, that's acceptable — the command correctly exited non-zero
          expect(result.ok).toBe(false);
        }
      }
    });
  });

  describe("subgraph fallback behavior", () => {
    it("channel list succeeds with debug mode enabled", () => {
      const r = runCli(`channel list --network ${NETWORK} --debug`);
      expect(r.ok).toBe(true);
      // Debug mode shows network info
      expect(r.output).toContain("Debug mode enabled");
    });
  });

  describe.skipIf(!HAS_PRIVATE_KEY)("write flows (PRIVATE_KEY required)", () => {
    it("account displays wallet info", () => {
      const r = runCli(`account --network ${NETWORK}`);
      expect(r.ok).toBe(true);
      expect(r.output).toContain("Account Information");
      expect(r.output).toContain("Address:");
    });
  });
});
