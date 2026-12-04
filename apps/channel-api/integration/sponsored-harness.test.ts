import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { fileURLToPath } from "node:url";
import type { FastifyInstance } from "fastify";
import pino from "pino";
import { buildChannelApiApp } from "../src/app.js";
import { loadChannelApiConfig } from "../src/config/index.js";
import { closeChannelApiDb } from "../src/db/client.js";
import { startSponsoredHarnessRuntime } from "./runtime.js";
import {
  type SponsoredIntegrationScenario,
  sponsoredIntegrationScenarios,
  validateSponsoredScenarioMatrix,
} from "./scenario-matrix.js";

const DEFAULT_SUBMITTER_KEY = "0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba";
const DEFAULT_TREASURY_KEY = "0x59c6995e998f97a5a0044966f094538dbf0f4ab25f52e36f5f2b7c2c8a5a9f16";
const MULTI_INSTANCE_SCENARIO_ID = "multi-instance-idempotency";
const packageDir = fileURLToPath(new URL("..", import.meta.url));
const appModuleUrl = new URL("../src/app.js", import.meta.url).href;
const configModuleUrl = new URL("../src/config/index.js", import.meta.url).href;

test("sponsored integration matrix is internally consistent for the v2.5 harness scope", () => {
  const errors = validateSponsoredScenarioMatrix();
  assert.deepEqual(errors, []);
  assert.equal(
    sponsoredIntegrationScenarios.some((scenario) => scenario.surface === "observability"),
    true,
  );
  assert.equal(
    sponsoredIntegrationScenarios.some((scenario) => scenario.surface === "multi-instance"),
    true,
  );
});

test(
  "sponsored live harness executes each non-multi-instance matrix scenario",
  { skip: integrationSkipReason() },
  async (t) => {
    const harness = await startInProcessHarness();
    const scenarios = sponsoredIntegrationScenarios.filter((scenario) => scenario.id !== MULTI_INSTANCE_SCENARIO_ID);
    const executedScenarioIds = new Set<string>();
    try {
      for (const scenario of scenarios) {
        await t.test(`${scenario.id}: ${scenario.title}`, async () => {
          await runExecutableScenario(scenario, harness.context);
          executedScenarioIds.add(scenario.id);
        });
      }
    } finally {
      await harness.cleanup();
    }

    assert.deepEqual([...executedScenarioIds].sort(), scenarios.map((scenario) => scenario.id).sort());
  },
);

test(
  "sponsored multi-instance idempotency scenario runs through two child API processes",
  { skip: integrationSkipReason() },
  async () => {
    const runtime = await startSponsoredHarnessRuntime();
    const env = createHarnessEnv(runtime);
    const children: ApiChildProcess[] = [];

    try {
      children.push(await startApiChildProcess("first", env));
      children.push(await startApiChildProcess("second", env));
      const [firstReady, secondReady] = await Promise.all(
        children.map((child) => fetchJsonUrl(child.baseUrl, "/readyz")),
      );
      assert.equal(firstReady.statusCode, 200);
      assert.equal(secondReady.statusCode, 200);
      assert.equal(firstReady.body.status, "ready");
      assert.equal(secondReady.body.status, "ready");
      assert.equal(firstReady.body.checks.postgres.status, "ok");
      assert.equal(firstReady.body.checks.redis.status, "ok");
      assert.equal(firstReady.body.checks.rpc.chainId, 84532);

      await runExecutableScenario(scenarioById(MULTI_INSTANCE_SCENARIO_ID), {
        runtime,
        env,
        apps: children.map(({ baseUrl, name }) => ({ baseUrl, name })),
        childProcesses: children,
        fetchJson: fetchJsonUrl,
        idempotencyKey: `sponsored-multi-instance-${randomUUID()}`,
        assert: createScenarioAssertions(MULTI_INSTANCE_SCENARIO_ID),
      });
    } finally {
      await throwAfterCleanup([
        ...children.map((child) => () => stopApiChildProcess(child)),
        () => closeChannelApiDb(),
        () => runtime.cleanup(),
      ]);
    }
  },
);

function integrationSkipReason(): string | false {
  if (process.env.CHANNEL_API_SPONSORED_INTEGRATION === "1") return false;
  return "set CHANNEL_API_SPONSORED_INTEGRATION=1 with an Anvil Base Sepolia fork to run the live harness";
}

async function fetchJsonUrl(baseUrl: string, path: string, init?: RequestInit) {
  const response = await fetch(`${baseUrl}${path}`, init);
  const body = await response.json();
  return { body, statusCode: response.status };
}

type Runtime = Awaited<ReturnType<typeof startSponsoredHarnessRuntime>>;
type HarnessEnv = ReturnType<typeof createHarnessEnv>;
type ScenarioAssert = ReturnType<typeof createScenarioAssertions>;
type ExecutableSponsoredScenario = SponsoredIntegrationScenario & {
  execute?: SponsoredScenarioRunner;
  run?: SponsoredScenarioRunner;
};
type SponsoredScenarioRunner = (context: SponsoredScenarioContext) => Promise<void> | void;

interface SponsoredScenarioContext {
  runtime: Runtime;
  env: HarnessEnv;
  apps: readonly ApiInstance[];
  childProcesses?: readonly ApiChildProcess[];
  fetchJson: typeof fetchJsonUrl;
  idempotencyKey: string;
  assert: ScenarioAssert;
}

interface ApiInstance {
  name: string;
  baseUrl: string;
  app?: FastifyInstance;
}

interface ApiChildProcess {
  name: string;
  baseUrl: string;
  child: ChildProcess;
  output: string[];
}

async function startInProcessHarness(): Promise<{
  context: SponsoredScenarioContext;
  cleanup(): Promise<void>;
}> {
  const runtime = await startSponsoredHarnessRuntime();
  const env = createHarnessEnv(runtime);
  const config = loadChannelApiConfig(env);
  const logger = pino({ level: "silent" });
  const first = await buildChannelApiApp({ config, logger });
  const second = await buildChannelApiApp({ config, logger });

  await Promise.all([first.listen({ host: "127.0.0.1", port: 0 }), second.listen({ host: "127.0.0.1", port: 0 })]);

  const apps = [
    { app: first, baseUrl: apiBaseUrl(first), name: "first" },
    { app: second, baseUrl: apiBaseUrl(second), name: "second" },
  ];
  const [firstReady, secondReady] = await Promise.all(apps.map((app) => fetchJsonUrl(app.baseUrl, "/readyz")));
  assert.equal(firstReady.statusCode, 200);
  assert.equal(secondReady.statusCode, 200);
  assert.equal(firstReady.body.status, "ready");
  assert.equal(secondReady.body.status, "ready");
  assert.equal(firstReady.body.checks.postgres.status, "ok");
  assert.equal(firstReady.body.checks.redis.status, "ok");
  assert.equal(firstReady.body.checks.rpc.chainId, 84532);

  return {
    context: {
      runtime,
      env,
      apps,
      fetchJson: fetchJsonUrl,
      idempotencyKey: `sponsored-scenario-${randomUUID()}`,
      assert: createScenarioAssertions("harness"),
    },
    async cleanup() {
      await throwAfterCleanup([
        () => first.close(),
        () => second.close(),
        () => closeChannelApiDb(),
        () => runtime.cleanup(),
      ]);
    },
  };
}

function createHarnessEnv(runtime: Runtime): NodeJS.ProcessEnv {
  return {
    ...process.env,
    CHANNEL_API_ENABLED: "true",
    CHANNEL_API_ENV: "development",
    CHANNEL_API_FINALITY_DEPTH_BASE_SEPOLIA: "1",
    CHANNEL_API_OPERATION_RECONCILIATION_POLL_MS: "1000",
    CHANNEL_API_POSTGRES_URL: runtime.postgresUrl,
    CHANNEL_API_REDIS_URL: runtime.redisUrl,
    CHANNEL_API_RPC_URL: runtime.rpcUrl,
    CHAIN_ID: String(runtime.chainId),
    ETS_CHANNEL_API_KEY: process.env.ETS_CHANNEL_API_KEY ?? DEFAULT_SUBMITTER_KEY,
    ETS_CHANNEL_API_TREASURY_KEY: process.env.ETS_CHANNEL_API_TREASURY_KEY ?? DEFAULT_TREASURY_KEY,
    NODE_ENV: "test",
  };
}

async function runExecutableScenario(
  scenario: SponsoredIntegrationScenario,
  context: SponsoredScenarioContext,
): Promise<void> {
  const executable = scenario as ExecutableSponsoredScenario;
  const runner = executable.execute ?? executable.run;
  if (!runner) {
    throw new Error(
      `Sponsored scenario "${scenario.id}" does not expose an executable runner; add execute(context) or run(context) in scenario-matrix.ts`,
    );
  }

  const scenarioAssert = createScenarioAssertions(scenario.id);
  await runner({
    ...context,
    assert: scenarioAssert,
    idempotencyKey: `${context.idempotencyKey}-${scenario.id}`,
  });
  assert.ok(scenarioAssert.count > 0, `Sponsored scenario "${scenario.id}" completed without recorded assertions`);
}

function scenarioById(id: string): SponsoredIntegrationScenario {
  const scenario = sponsoredIntegrationScenarios.find((candidate) => candidate.id === id);
  if (!scenario) throw new Error(`Missing sponsored integration scenario: ${id}`);
  return scenario;
}

function createScenarioAssertions(scenarioId: string) {
  let count = 0;
  const counted = <T extends (...args: never[]) => unknown>(fn: T) =>
    ((...args: Parameters<T>): ReturnType<T> => {
      count += 1;
      return fn(...args) as ReturnType<T>;
    }) as T;

  return {
    get count() {
      return count;
    },
    equal: counted(assert.equal),
    deepEqual: counted(assert.deepEqual),
    match: counted(assert.match),
    notEqual: counted(assert.notEqual),
    ok: counted(assert.ok),
    rejects: counted(assert.rejects),
    scenarioId,
  };
}

function apiBaseUrl(app: FastifyInstance): string {
  const address = app.server.address();
  if (!address || typeof address === "string") throw new Error("Fastify app did not bind to a TCP port");
  return `http://127.0.0.1:${address.port}`;
}

async function startApiChildProcess(name: string, env: HarnessEnv): Promise<ApiChildProcess> {
  const childScript = `
const { buildChannelApiApp } = await import(${JSON.stringify(appModuleUrl)});
const { loadChannelApiConfig } = await import(${JSON.stringify(configModuleUrl)});
const pino = (await import("pino")).default;

const logger = pino({ level: "silent" });
const config = loadChannelApiConfig(process.env);
const app = await buildChannelApiApp({ config, logger });

async function shutdown() {
  await app.close();
  process.exit(0);
}

process.on("message", (message) => {
  if (message && message.type === "shutdown") {
    shutdown().catch((error) => {
      console.error(error);
      process.exit(1);
    });
  }
});
process.on("SIGTERM", () => {
  shutdown().catch((error) => {
    console.error(error);
    process.exit(1);
  });
});

await app.listen({ host: "127.0.0.1", port: 0 });
const address = app.server.address();
if (!address || typeof address === "string") throw new Error("Fastify child app did not bind to a TCP port");
process.send?.({ type: "ready", port: address.port });
`;
  const child = spawn(process.execPath, ["--import", "tsx", "--input-type=module", "--eval", childScript], {
    cwd: packageDir,
    env,
    stdio: ["ignore", "pipe", "pipe", "ipc"],
  });
  const output: string[] = [];
  child.stdout?.on("data", (chunk) => output.push(chunk.toString("utf8")));
  child.stderr?.on("data", (chunk) => output.push(chunk.toString("utf8")));

  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`Timed out waiting for ${name} API child process\n${output.slice(-40).join("")}`));
    }, 15_000);
    const onExit = (code: number | null, signal: NodeJS.Signals | null) => {
      clearTimeout(timeout);
      reject(
        new Error(
          `${name} API child exited before ready: code=${code} signal=${signal}\n${output.slice(-40).join("")}`,
        ),
      );
    };
    child.once("exit", onExit);
    child.once("message", (message: unknown) => {
      if (!isReadyMessage(message)) return;
      clearTimeout(timeout);
      child.off("exit", onExit);
      resolve({ baseUrl: `http://127.0.0.1:${message.port}`, child, name, output });
    });
  });
}

async function stopApiChildProcess(processInfo: ApiChildProcess): Promise<void> {
  if (processInfo.child.exitCode !== null || processInfo.child.signalCode !== null) {
    if (processInfo.child.exitCode === 0) return;
    throw new Error(
      `${processInfo.name} API child exited before shutdown: code=${processInfo.child.exitCode} signal=${
        processInfo.child.signalCode
      }\n${processInfo.output.slice(-40).join("")}`,
    );
  }

  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => {
      processInfo.child.kill("SIGKILL");
      reject(new Error(`Timed out shutting down ${processInfo.name} API child process`));
    }, 5_000);

    processInfo.child.once("exit", (code, signal) => {
      clearTimeout(timeout);
      if (code === 0) {
        resolve();
        return;
      }
      reject(
        new Error(
          `${processInfo.name} API child exited during shutdown: code=${code} signal=${signal}\n${processInfo.output
            .slice(-40)
            .join("")}`,
        ),
      );
    });
    processInfo.child.send?.({ type: "shutdown" });
  });
}

async function throwAfterCleanup(tasks: readonly (() => Promise<void>)[]): Promise<void> {
  const results = await Promise.allSettled(tasks.map((task) => task()));
  const errors = results.flatMap((result) => (result.status === "rejected" ? [result.reason] : []));
  if (errors.length > 0) throw new AggregateError(errors, "Sponsored harness cleanup failed");
}

function isReadyMessage(message: unknown): message is { type: "ready"; port: number } {
  return (
    typeof message === "object" &&
    message !== null &&
    "type" in message &&
    "port" in message &&
    message.type === "ready" &&
    typeof message.port === "number"
  );
}
