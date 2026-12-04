import { type ChildProcessByStdio, execFile as execFileCallback, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import net from "node:net";
import type { Readable } from "node:stream";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { http, createPublicClient } from "viem";
import * as schema from "../src/db/schema.js";

const execFile = promisify(execFileCallback);
const { Pool } = pg;
const rootDir = fileURLToPath(new URL("../../..", import.meta.url));
const migrationsFolder = fileURLToPath(new URL("../drizzle/migrations", import.meta.url));
const BASE_SEPOLIA_CHAIN_ID = 84532;
const LOG_PREFIX = "[channel-api integration runtime]";

export interface IntegrationHarnessRuntime {
  chainId: typeof BASE_SEPOLIA_CHAIN_ID;
  postgresUrl: string;
  redisUrl: string;
  rpcUrl: string;
  cleanup(): Promise<void>;
}

type Cleanup = () => Promise<void>;
type AnvilChildProcess = ChildProcessByStdio<null, Readable, Readable>;
interface CleanupTask {
  label: string;
  run: Cleanup;
}

interface CleanupManager {
  add(label: string, run: Cleanup): void;
  run(): Promise<void>;
}

export async function startIntegrationHarnessRuntime(): Promise<IntegrationHarnessRuntime> {
  const cleanup = createCleanupManager();
  try {
    const postgresUrl = process.env.CHANNEL_API_TEST_POSTGRES_URL ?? (await startPostgres(cleanup));
    await migrateChannelApiSchema(postgresUrl);

    const redisUrl = process.env.CHANNEL_API_TEST_REDIS_URL ?? (await startRedis(cleanup));
    const rpcUrl = await resolveBaseSepoliaForkRpc(cleanup);
    assertLocalRpcUrl(rpcUrl);
    const client = createPublicClient({ transport: http(rpcUrl) });
    const chainId = await client.getChainId();
    assertBaseSepoliaChainId(chainId);

    await run("pnpm", ["--filter", "@ethereum-tag-service/contracts", "deploy:fork:baseSepolia"]);

    return {
      chainId: BASE_SEPOLIA_CHAIN_ID,
      postgresUrl,
      redisUrl,
      rpcUrl,
      cleanup: () => cleanup.run(),
    };
  } catch (error) {
    return cleanupAfterSetupFailure(cleanup, error);
  }
}

export const startSponsoredHarnessRuntime = startIntegrationHarnessRuntime;

async function startPostgres(cleanup: CleanupManager): Promise<string> {
  const image = process.env.CHANNEL_API_TEST_POSTGRES_IMAGE || "postgres:16-alpine";
  const containerName = `channel-api-integration-pg-${process.pid}-${randomUUID().slice(0, 8)}`;
  await run("docker", [
    "run",
    "--rm",
    "--detach",
    "--name",
    containerName,
    "--env",
    "POSTGRES_DB=channel_api_test",
    "--env",
    "POSTGRES_USER=channel_api",
    "--env",
    "POSTGRES_PASSWORD=channel_api",
    "--publish",
    "127.0.0.1::5432",
    image,
  ]);
  cleanup.add(`postgres container ${containerName}`, () =>
    run("docker", ["rm", "-f", containerName]).then(() => undefined),
  );

  const portMapping = await run("docker", ["port", containerName, "5432/tcp"]);
  const port = portMapping.trim().split(":").at(-1);
  if (!port) throw new Error(`Unable to resolve mapped Postgres port for ${containerName}`);

  const postgresUrl = `postgresql://channel_api:channel_api@127.0.0.1:${port}/channel_api_test`;
  const maxAttempts = 30;
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const pool = new Pool({ connectionString: postgresUrl, max: 1 });
    try {
      await pool.query("select 1");
      await pool.end();
      return postgresUrl;
    } catch (error) {
      lastError = error;
      console.warn(`${LOG_PREFIX} Postgres readiness attempt ${attempt}/${maxAttempts} failed: ${formatError(error)}`);
      await pool.end().catch(() => undefined);
      await delay(500);
    }
  }

  throw readinessError("Postgres", postgresUrl, lastError);
}

async function startRedis(cleanup: CleanupManager): Promise<string> {
  const image = process.env.CHANNEL_API_TEST_REDIS_IMAGE || "redis:7-alpine";
  const containerName = `channel-api-integration-redis-${process.pid}-${randomUUID().slice(0, 8)}`;
  await run("docker", ["run", "--rm", "--detach", "--name", containerName, "--publish", "127.0.0.1::6379", image]);
  cleanup.add(`redis container ${containerName}`, () =>
    run("docker", ["rm", "-f", containerName]).then(() => undefined),
  );

  const portMapping = await run("docker", ["port", containerName, "6379/tcp"]);
  const port = Number(portMapping.trim().split(":").at(-1));
  if (!Number.isInteger(port)) throw new Error(`Unable to resolve mapped Redis port for ${containerName}`);

  await waitForRedis("127.0.0.1", port);
  return `redis://127.0.0.1:${port}`;
}

async function resolveBaseSepoliaForkRpc(cleanup: CleanupManager): Promise<string> {
  const configured = process.env.CHANNEL_API_RPC_URL || process.env.RPC_URL;
  if (configured) return configured;
  if (process.env.CHANNEL_API_MANAGE_ANVIL !== "1") {
    throw new Error(
      "Set CHANNEL_API_RPC_URL to an Anvil Base Sepolia fork, or set CHANNEL_API_MANAGE_ANVIL=1 to start one.",
    );
  }

  const child = spawn("pnpm", ["--filter", "@ethereum-tag-service/contracts", "anvil:fork:baseSepolia"], {
    cwd: rootDir,
    env: process.env,
    detached: process.platform !== "win32",
    stdio: ["ignore", "pipe", "pipe"],
  });
  const output: string[] = [];
  let expectedAnvilExit = false;
  captureOutput(child, output);
  child.once("exit", (code, signal) => {
    console.warn(`${LOG_PREFIX} Anvil exited with code=${code ?? "null"} signal=${signal ?? "null"}`);
    if (expectedAnvilExit) return;
    console.error(`${LOG_PREFIX} Anvil exited unexpectedly; running integration cleanup.`);
    cleanup.run().catch((error) => {
      console.error(`${LOG_PREFIX} cleanup after unexpected Anvil exit failed: ${formatError(error)}`);
    });
  });
  cleanup.add("anvil fork process", async () => {
    expectedAnvilExit = true;
    await stopChildProcessGroup(child, "Anvil fork");
  });

  const rpcUrl = "http://127.0.0.1:8545";
  try {
    await waitForRpc(rpcUrl);
    return rpcUrl;
  } catch (error) {
    throw new Error(`${error instanceof Error ? error.message : String(error)}\n${output.slice(-40).join("")}`);
  }
}

async function migrateChannelApiSchema(postgresUrl: string): Promise<void> {
  const pool = new Pool({ connectionString: postgresUrl, application_name: "channel-api-integration-harness", max: 4 });
  try {
    const db = drizzle(pool, { schema });
    await migrate(db, { migrationsFolder });
  } finally {
    await pool.end();
  }
}

async function waitForRpc(rpcUrl: string): Promise<void> {
  const client = createPublicClient({ transport: http(rpcUrl) });
  const maxAttempts = 40;
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      await client.getChainId();
      return;
    } catch (error) {
      lastError = error;
      console.warn(`${LOG_PREFIX} RPC readiness attempt ${attempt}/${maxAttempts} failed: ${formatError(error)}`);
      await delay(500);
    }
  }
  throw readinessError("RPC", rpcUrl, lastError);
}

async function waitForRedis(host: string, port: number): Promise<void> {
  const maxAttempts = 30;
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      await pingRedis(host, port);
      return;
    } catch (error) {
      lastError = error;
      console.warn(`${LOG_PREFIX} Redis readiness attempt ${attempt}/${maxAttempts} failed: ${formatError(error)}`);
      await delay(250);
    }
  }
  throw readinessError("Redis", `${host}:${port}`, lastError);
}

async function pingRedis(host: string, port: number): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const socket = net.createConnection({ host, port });
    const timeout = setTimeout(() => {
      socket.destroy();
      reject(new Error("Redis ping timed out"));
    }, 2_000);

    socket.on("connect", () => socket.write("*1\r\n$4\r\nPING\r\n"));
    socket.on("data", (chunk) => {
      if (chunk.toString("utf8").includes("+PONG")) {
        clearTimeout(timeout);
        socket.end();
        resolve();
      }
    });
    socket.on("error", (error) => {
      clearTimeout(timeout);
      reject(error);
    });
  });
}

async function run(command: string, args: string[]): Promise<string> {
  const { stdout } = await execFile(command, args, { cwd: rootDir, encoding: "utf8" });
  return stdout.trim();
}

function captureOutput(child: AnvilChildProcess, output: string[]): void {
  child.stdout.on("data", (chunk) => output.push(chunk.toString("utf8")));
  child.stderr.on("data", (chunk) => output.push(chunk.toString("utf8")));
}

function createCleanupManager(): CleanupManager {
  const tasks: CleanupTask[] = [];
  let cleanupPromise: Promise<void> | undefined;
  return {
    add(label, run) {
      tasks.push({ label, run });
    },
    run() {
      cleanupPromise ??= runCleanupTasks(tasks);
      return cleanupPromise;
    },
  };
}

async function cleanupAfterSetupFailure(cleanup: CleanupManager, setupError: unknown): Promise<never> {
  try {
    await cleanup.run();
  } catch (cleanupError) {
    throw new AggregateError(
      [wrapError("Channel API integration runtime setup failed", setupError), cleanupError],
      "Channel API integration runtime setup failed and cleanup also failed",
    );
  }
  throw setupError;
}

async function runCleanupTasks(tasks: readonly CleanupTask[]): Promise<void> {
  const errors: Error[] = [];
  const snapshot = [...tasks].reverse();
  for (const task of snapshot) {
    try {
      await task.run();
    } catch (error) {
      const wrapped = wrapError(`Cleanup task failed: ${task.label}`, error);
      errors.push(wrapped);
      console.error(`${LOG_PREFIX} ${wrapped.message}`);
    }
  }
  if (errors.length > 0) {
    throw new AggregateError(errors, `Channel API integration cleanup failed (${errors.length} task(s))`);
  }
}

async function stopChildProcessGroup(child: AnvilChildProcess, label: string): Promise<void> {
  if (hasChildExited(child)) return;
  const exited = waitForChildExit(child);
  sendProcessSignal(child, "SIGTERM", label);
  const exitedAfterTerm = await Promise.race([exited.then(() => true), delay(5_000).then(() => false)]);
  if (exitedAfterTerm || hasChildExited(child)) return;

  console.warn(`${LOG_PREFIX} ${label} did not exit after SIGTERM; sending SIGKILL to its process group.`);
  sendProcessSignal(child, "SIGKILL", label);
  const exitedAfterKill = await Promise.race([exited.then(() => true), delay(1_000).then(() => false)]);
  if (!exitedAfterKill && !hasChildExited(child)) {
    throw new Error(`${label} did not exit after SIGKILL`);
  }
}

function hasChildExited(child: AnvilChildProcess): boolean {
  return child.exitCode !== null || child.signalCode !== null;
}

function waitForChildExit(child: AnvilChildProcess): Promise<void> {
  if (hasChildExited(child)) return Promise.resolve();
  return new Promise((resolve) => {
    child.once("exit", () => resolve());
  });
}

function sendProcessSignal(child: AnvilChildProcess, signal: NodeJS.Signals, label: string): void {
  const pid = child.pid;
  try {
    if (pid && process.platform !== "win32") {
      process.kill(-pid, signal);
      return;
    }
    if (pid) {
      process.kill(pid, signal);
      return;
    }
    child.kill(signal);
  } catch (error) {
    if (isNoSuchProcessError(error)) return;
    console.warn(`${LOG_PREFIX} process-group ${signal} for ${label} failed: ${formatError(error)}`);
    child.kill(signal);
  }
}

function isNoSuchProcessError(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "code" in error && error.code === "ESRCH");
}

function assertLocalRpcUrl(rpcUrl: string): void {
  let parsed: URL;
  try {
    parsed = new URL(rpcUrl);
  } catch (error) {
    throw wrapError(`Channel API integration RPC URL is invalid: ${rpcUrl}`, error);
  }

  const hostname = parsed.hostname.toLowerCase();
  const isLoopback =
    hostname === "localhost" ||
    hostname === "anvil" ||
    hostname === "::1" ||
    hostname === "[::1]" ||
    /^127(?:\.\d{1,3}){3}$/.test(hostname);
  if (!isLoopback) {
    throw new Error(
      `Channel API integration harness refuses non-local RPC URL ${rpcUrl}. Use a localhost/loopback Anvil Base Sepolia fork.`,
    );
  }
}

function assertBaseSepoliaChainId(chainId: number): asserts chainId is typeof BASE_SEPOLIA_CHAIN_ID {
  if (chainId !== BASE_SEPOLIA_CHAIN_ID) {
    throw new Error(
      `Channel API integration harness requires Base Sepolia chainId ${BASE_SEPOLIA_CHAIN_ID}, got ${chainId}`,
    );
  }
}

function readinessError(label: string, target: string, lastError: unknown): Error {
  return wrapError(`Timed out waiting for ${label} at ${target}. Last error: ${formatError(lastError)}`, lastError);
}

function wrapError(message: string, cause: unknown): Error {
  return cause === undefined ? new Error(message) : new Error(message, { cause });
}

function formatError(error: unknown): string {
  if (error instanceof AggregateError) return error.message;
  if (error instanceof Error) return error.stack ?? error.message;
  return String(error);
}
