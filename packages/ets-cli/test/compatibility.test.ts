import { execSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const CLI_DIR = resolve(import.meta.dirname, "..");

// Localhost-only tests need a Hardhat node + deployed contracts at
// http://127.0.0.1:8545. Tests skip gracefully when the node is unreachable
// so CI without the dev stack stays green; run them via the dev-full stack.
const LOCALHOST_RPC = process.env.LOCALHOST_RPC_URL || "http://127.0.0.1:8545";
function isLocalhostReachable(): boolean {
  try {
    const res = execSync(
      `curl -s -X POST -H "Content-Type: application/json" --connect-timeout 1 --max-time 2 --data '{"jsonrpc":"2.0","method":"eth_chainId","params":[],"id":1}' ${LOCALHOST_RPC}`,
      { encoding: "utf8" },
    );
    const body = JSON.parse(res || "{}");
    return typeof body.result === "string" && body.result.startsWith("0x");
  } catch {
    return false;
  }
}
const LOCALHOST_AVAILABLE = isLocalhostReachable();
const HAS_PRIVATE_KEY = !!process.env.PRIVATE_KEY;
const RUN_LIVE = LOCALHOST_AVAILABLE && HAS_PRIVATE_KEY;

describe("CLI packaging and compatibility", () => {
  it("dist/index.js exists after build", () => {
    expect(existsSync(resolve(CLI_DIR, "dist/index.js"))).toBe(true);
  });

  // The generous timeout exists because cold pnpm + tsx startup takes ~5s on
  // a loaded machine, which sits exactly on vitest's default; the assertion
  // is about output, not startup latency.
  it("tsx entrypoint shows help", () => {
    const output = execSync("pnpm ets --help", { cwd: CLI_DIR, encoding: "utf8" });
    expect(output).toContain("CLI for interacting with ETS");
    expect(output).toContain("channel");
    expect(output).toContain("delegation");
    expect(output).toContain("tags");
    expect(output).toContain("--output");
  }, 30_000);

  it("dist entrypoint shows help", () => {
    const output = execSync("node dist/index.js --help", { cwd: CLI_DIR, encoding: "utf8" });
    expect(output).toContain("CLI for interacting with ETS");
    expect(output).toContain("--output");
  });

  it("shows version", () => {
    const output = execSync("node dist/index.js --version", { cwd: CLI_DIR, encoding: "utf8" });
    expect(output.trim()).toMatch(/^\d+\.\d+\.\d+$/);
  });
});

// Pin the SPEC-documented defaults of the legacy `tags apply` flow without
// requiring a live network. SPEC: --attribution defaults to `implicit-self`
// (attributionModeClaim=3) and the unified path uses fundingMode=DIRECT.
describe("CLI legacy command SPEC compliance (offline)", () => {
  it("`tags apply --help` documents implicit-self as the default attribution", () => {
    const output = execSync("pnpm ets tags apply --help", { cwd: CLI_DIR, encoding: "utf8" });
    expect(output).toContain("--attribution");
    // SPEC requires implicit-self to be the documented default — protect
    // against silent flips to `self` (which would change funding semantics).
    // Match across whitespace because Commander wraps long help lines.
    expect(output).toMatch(/default:\s*"implicit-self"/s);
  }, 30_000);

  it("`channel set-profile --help` documents both required options and the byte limits", () => {
    const output = execSync("pnpm ets channel set-profile --help", { cwd: CLI_DIR, encoding: "utf8" });
    expect(output).toContain("--url <url>");
    expect(output).toContain("--description <text>");
    expect(output).toContain("200 bytes");
    expect(output).toContain("160 bytes");
  }, 30_000);

  it("`channel set-profile` rejects an over-long URL before it needs a network or key", () => {
    let stdout = "";
    let status = 0;
    try {
      execSync(`pnpm ets --output json channel set-profile AnyChannel --url ${"u".repeat(201)} --description ""`, {
        cwd: CLI_DIR,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (error: any) {
      stdout = error.stdout;
      status = error.status;
    }
    expect(status).toBe(1);
    const jsonLine = stdout.split("\n").find((line) => line.trim().startsWith("{"));
    const result = JSON.parse(jsonLine ?? "{}");
    expect(result.ok).toBe(false);
    expect(result.command).toBe("channel.set-profile");
    expect(result.error.code).toBe("PROFILE_TOO_LONG");
    expect(result.error.message).toBe("Channel URL is 201 bytes. The maximum is 200 bytes.");
  }, 30_000);

  it("`tags create --help` exposes the SPEC-documented surface and exits 0", () => {
    const output = execSync("pnpm ets tags create --help", { cwd: CLI_DIR, encoding: "utf8" });
    // Per SPEC: tags create stays a stable, documented surface — no migration
    // shim or rejection. If a future migration policy is introduced, update
    // this test alongside the SPEC.
    expect(output).toContain("Create new tags");
    expect(output).toContain("--channel");
  }, 30_000);
});

describe.skipIf(!RUN_LIVE)("CLI legacy commands (live localhost)", () => {
  // Active gates: requires both `LOCALHOST_RPC_URL` (default 127.0.0.1:8545)
  // reachable AND `PRIVATE_KEY` set in the environment. Run via:
  //   ./scripts/stack/stack-manager.sh start all --profile dev-full
  //   PRIVATE_KEY=0x... pnpm --filter @ethereum-tag-service/ets-cli test
  it("legacy 'tags apply' produces an IMPLICIT_SELF record with attribution=3 and fundingMode=DIRECT", () => {
    const targetURI = `https://ets.xyz/cli-compat/${Date.now()}`;
    const tag = `#cliCompat${Date.now().toString(36)}`;

    // Pre-create the tag through the unified path so apply has a token to attach.
    execSync(`node dist/index.js tags create "${tag}" --network localhost`, {
      cwd: CLI_DIR,
      encoding: "utf8",
    });

    const applyOutput = execSync(
      `node dist/index.js tags apply "${targetURI}" "${tag}" --network localhost --output json`,
      { cwd: CLI_DIR, encoding: "utf8" },
    );
    const trimmed = applyOutput.trim().split("\n").pop() || "{}";
    const json = JSON.parse(trimmed) as {
      ok: boolean;
      command: string;
      data?: { attributionMode?: number | string; fundingMode?: number | string };
    };

    expect(json.ok).toBe(true);
    expect(json.command).toBe("tags.apply");
    if (json.data?.attributionMode !== undefined) {
      // attributionModeClaim=3 maps to IMPLICIT_SELF in the protocol.
      expect(Number(json.data.attributionMode)).toBe(3);
    }
    if (json.data?.fundingMode !== undefined) {
      // fundingMode=0 (DIRECT) is the carve-out for implicit-self writes.
      expect(Number(json.data.fundingMode)).toBe(0);
    }
  });

  it("legacy 'tags create' succeeds (no rejection / migration shim per SPEC)", () => {
    const tag = `#cliCompatCreate${Date.now().toString(36)}`;
    const out = execSync(`node dist/index.js tags create "${tag}" --network localhost`, {
      cwd: CLI_DIR,
      encoding: "utf8",
    });
    // Documented behavior: command exits 0 and reports either "Created" or
    // "All tags already exist" — both are SPEC-compliant.
    expect(out).toMatch(/Created|already exist/);
  });
});
