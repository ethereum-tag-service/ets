import assert from "node:assert/strict";
import { execFile as execFileCallback } from "node:child_process";
import { randomUUID } from "node:crypto";
import test, { after, before, beforeEach } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { type ChannelApiOperationRecord, operations, schemaMetadata } from "../db/schema.js";
import {
  CHANNEL_API_MIN_SCHEMA_VERSION,
  CHANNEL_API_SCHEMA_NAME,
  ChannelApiSchemaVersionError,
} from "../db/version.js";
import { DrizzleChannelApiOperationRepository, IdempotencyConflictError } from "./operations.js";

const execFile = promisify(execFileCallback);
const { Pool } = pg;
const migrationsFolder = fileURLToPath(new URL("../../drizzle/migrations", import.meta.url));
const dockerImage = process.env.CHANNEL_API_TEST_POSTGRES_IMAGE || "postgres:16-alpine";

let pool: pg.Pool;
let db: ReturnType<typeof drizzle<typeof import("../db/schema.js")>>;
let repository: DrizzleChannelApiOperationRepository;
let containerName: string | null = null;

before(async () => {
  const postgresUrl = await provisionPostgresUrl();
  pool = new Pool({
    connectionString: postgresUrl,
    application_name: "channel-api-repository-tests",
    max: 10,
  });
  db = drizzle(pool, { schema: await import("../db/schema.js") });
});

beforeEach(async () => {
  await resetDatabase();
  repository = new DrizzleChannelApiOperationRepository(db);
});

after(async () => {
  await pool?.end();
  if (containerName) {
    await docker(["rm", "-f", containerName]).catch(() => undefined);
  }
});

test("createIdempotentOperation replays return created=false when bodyHash matches", async () => {
  const first = await repository.createIdempotentOperation(createOperationInput());
  const replay = await repository.createIdempotentOperation(
    createOperationInput({
      id: createUuid(2),
      idempotencyKey: "idem-1",
      bodyHash: "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    }),
  );

  assert.equal(first.created, true);
  assert.equal(replay.created, false);
  assert.equal(replay.operation.id, first.operation.id);
});

test("createIdempotentOperation throws IdempotencyConflictError when bodyHash differs", async () => {
  const created = await repository.createIdempotentOperation(createOperationInput());

  await assert.rejects(
    async () =>
      repository.createIdempotentOperation(
        createOperationInput({
          id: createUuid(2),
          idempotencyKey: "idem-1",
          bodyHash: "0xcccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
        }),
      ),
    (error: unknown) => {
      assert.ok(error instanceof IdempotencyConflictError);
      assert.equal(error.operationId, created.operation.id);
      assert.equal(error.idempotencyKey, "idem-1");
      return true;
    },
  );
});

test("createIdempotentOperation concurrent inserts produce one created=true and one created=false", async () => {
  const [first, second] = await Promise.all([
    repository.createIdempotentOperation(createOperationInput()),
    repository.createIdempotentOperation(createOperationInput({ id: createUuid(2), idempotencyKey: "idem-1" })),
  ]);

  const createdCount = [first, second].filter((result) => result.created).length;
  const replayCount = [first, second].filter((result) => !result.created).length;

  assert.equal(createdCount, 1);
  assert.equal(replayCount, 1);
  assert.equal(first.operation.id, second.operation.id);
});

test("createIdempotentOperation surfaces primary-key collisions cleanly", async () => {
  const original = createOperationInput({ id: createUuid(77), idempotencyKey: "idem-original" });
  await repository.createIdempotentOperation(original);

  await assert.rejects(
    async () =>
      repository.createIdempotentOperation(
        createOperationInput({
          id: original.id,
          idempotencyKey: "idem-collision",
          bodyHash: "0xdddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd",
        }),
      ),
    (error: unknown) => {
      const wrapped = error as { code?: string; message?: string; cause?: { code?: string; message?: string } };
      assert.equal(wrapped.cause?.code ?? wrapped.code, "23505");
      assert.match(String(wrapped.cause?.message ?? wrapped.message), /operations_pkey/);
      return true;
    },
  );
});

test("transitionOperation rejects illegal transitions and persists no event row", async () => {
  const { operation } = await repository.createIdempotentOperation(createOperationInput());

  await assert.rejects(
    async () =>
      repository.transitionOperation(operation.id, {
        toStatus: "completed",
        source: "test.invalid-transition",
      }),
    /Invalid Channel API operation transition: planned -> completed/,
  );

  const reloaded = await repository.getOperationById(operation.id);
  const events = await repository.listOperationEvents(operation.id);

  assert.equal(reloaded?.status, "planned");
  assert.equal(events.length, 1);
  assert.equal(events[0]?.toState, "planned");
});

test("transitionOperation rejects illegal status pairs across the state machine", async () => {
  const cases = [
    { from: "planned", to: "completed" },
    { from: "authorized", to: "confirmed" },
    { from: "submitted", to: "planned" },
    { from: "finalized", to: "failed" },
    { from: "reorged", to: "confirmed" },
  ] as const;

  for (const [index, { from, to }] of cases.entries()) {
    const { operation } = await repository.createIdempotentOperation(
      createOperationInput({
        id: createUuid(60 + index),
        idempotencyKey: `idem-illegal-${index}`,
        status: from,
        finalityStatus:
          from === "confirmed"
            ? "confirmed"
            : from === "finalized" || from === "completed" || from === "externally_completed"
              ? "finalized"
              : from === "reorged"
                ? "reorged"
                : "pending",
      }),
    );

    await assert.rejects(
      async () =>
        repository.transitionOperation(operation.id, {
          toStatus: to,
          source: `test.illegal-transition-${index}`,
        }),
      new RegExp(`Invalid Channel API operation transition: ${from} -> ${to}`),
    );

    const reloaded = await repository.getOperationById(operation.id);
    const events = await repository.listOperationEvents(operation.id);

    assert.equal(reloaded?.status, from);
    assert.equal(events.length, 1);
    assert.equal(events[0]?.toState, from);
  }
});

test("transitionOperation writes terminalAt on first terminal transition and preserves an existing terminalAt", async () => {
  const first = await repository.createIdempotentOperation(
    createOperationInput({
      id: createUuid(10),
      idempotencyKey: "idem-terminal-first",
      status: "confirmed",
      finalityStatus: "confirmed",
    }),
  );
  const firstUpdated = await repository.transitionOperation(first.operation.id, {
    toStatus: "failed",
    source: "test.first-terminal",
    errorCode: "ONCHAIN_REVERT",
  });

  assert.equal(firstUpdated.status, "failed");
  assert.equal(firstUpdated.finalityStatus, "confirmed");
  assert.ok(firstUpdated.terminalAt instanceof Date);

  const second = await repository.createIdempotentOperation(
    createOperationInput({
      id: createUuid(11),
      idempotencyKey: "idem-terminal-preserve",
      status: "confirmed",
      finalityStatus: "confirmed",
    }),
  );
  const seededTerminalAt = new Date("2026-05-01T00:00:00.000Z");
  await db.update(operations).set({ terminalAt: seededTerminalAt }).where(eq(operations.id, second.operation.id));

  const secondUpdated = await repository.transitionOperation(second.operation.id, {
    toStatus: "failed",
    source: "test.preserved-terminal",
    errorCode: "ONCHAIN_REVERT",
  });

  assert.deepEqual(secondUpdated.terminalAt, seededTerminalAt);
});

test("transitionOperation appends an operation_events row with from/to/source/detailJson", async () => {
  const { operation } = await repository.createIdempotentOperation(createOperationInput());

  await repository.transitionOperation(operation.id, {
    toStatus: "external_submitted",
    source: "watcher.observed",
    gasSponsor: "0x9999999999999999999999999999999999999999",
    detailJson: { txHash: "0x1234", actor: "watcher" },
  });

  const reloaded = await repository.getOperationById(operation.id);
  const events = await repository.listOperationEvents(operation.id);
  const transitionEvent = events.find((event) => event.toState === "external_submitted");

  assert.ok(transitionEvent);
  assert.equal(reloaded?.gasSponsor, "0x9999999999999999999999999999999999999999");
  assert.equal(transitionEvent.fromState, "planned");
  assert.equal(transitionEvent.toState, "external_submitted");
  assert.equal(transitionEvent.source, "watcher.observed");
  assert.deepEqual(transitionEvent.detailJson, { txHash: "0x1234", actor: "watcher" });
});

test("transitionOperation same-status with conflicting evidence throws and writes no event row", async () => {
  const { operation } = await repository.createIdempotentOperation(
    createOperationInput({
      status: "submitted",
      txHash: "0xaaaa",
    }),
  );

  await assert.rejects(
    async () =>
      repository.transitionOperation(operation.id, {
        toStatus: "submitted",
        source: "submitter.retry",
        txHash: "0xbbbb",
      }),
    /conflicting evidence/,
  );

  const events = await repository.listOperationEvents(operation.id);
  assert.equal(events.length, 1);
});

test("findOperationByTxHash and listOperationsByStatuses expose reconciliation slices", async () => {
  const first = await repository.createIdempotentOperation(
    createOperationInput({
      id: createUuid(50),
      idempotencyKey: "idem-find-1",
      status: "planned",
      txHash: null,
    }),
  );
  await repository.createIdempotentOperation(
    createOperationInput({
      id: createUuid(51),
      idempotencyKey: "idem-find-2",
      status: "confirmed",
      txHash: "0xfeed",
      observedBlockNumber: "100",
      finalityStatus: "confirmed",
    }),
  );

  const byTxHash = await repository.findOperationByTxHash("0xfeed");
  const listed = await repository.listOperationsByStatuses(["planned", "confirmed"]);

  assert.equal(byTxHash?.status, "confirmed");
  assert.ok(listed.some((operation) => operation.id === first.operation.id));
  assert.ok(listed.some((operation) => operation.txHash === "0xfeed"));
});

test("assertMinimumSchemaVersion throws when schema metadata is missing or below minimum", async () => {
  const current = await repository.assertMinimumSchemaVersion();
  assert.equal(current.schemaVersion, CHANNEL_API_MIN_SCHEMA_VERSION);

  await db.delete(schemaMetadata).where(eq(schemaMetadata.schemaName, CHANNEL_API_SCHEMA_NAME));
  await assert.rejects(
    async () => repository.assertMinimumSchemaVersion(),
    (error: unknown) => {
      assert.ok(error instanceof ChannelApiSchemaVersionError);
      assert.equal(error.currentVersion, null);
      assert.equal(error.minimumVersion, CHANNEL_API_MIN_SCHEMA_VERSION);
      return true;
    },
  );

  await db.insert(schemaMetadata).values({
    schemaName: CHANNEL_API_SCHEMA_NAME,
    schemaVersion: CHANNEL_API_MIN_SCHEMA_VERSION - 1,
  });
  await assert.rejects(
    async () => repository.assertMinimumSchemaVersion(),
    (error: unknown) => {
      assert.ok(error instanceof ChannelApiSchemaVersionError);
      assert.equal(error.currentVersion, CHANNEL_API_MIN_SCHEMA_VERSION - 1);
      assert.equal(error.minimumVersion, CHANNEL_API_MIN_SCHEMA_VERSION);
      return true;
    },
  );
});

function createOperationInput(overrides: Partial<ChannelApiOperationRecord> = {}): ChannelApiOperationRecord {
  const idempotencyKey = overrides.idempotencyKey ?? "idem-1";

  return {
    id: overrides.id ?? createUuid(1),
    kind: overrides.kind ?? "tx-plan",
    channelId: overrides.channelId ?? "0x1111111111111111111111111111111111111111",
    fundingMode: overrides.fundingMode ?? "router",
    attributionMode: overrides.attributionMode ?? "self",
    gasSponsor: overrides.gasSponsor ?? "0x2222222222222222222222222222222222222222",
    feeSponsor: overrides.feeSponsor ?? "0x3333333333333333333333333333333333333333",
    settlementPayer: overrides.settlementPayer ?? "0x4444444444444444444444444444444444444444",
    status: overrides.status ?? "planned",
    finalityStatus: overrides.finalityStatus ?? "pending",
    idempotencyKey,
    requestHash: overrides.requestHash ?? "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    bodyHash: overrides.bodyHash ?? "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    txHash: overrides.txHash ?? null,
    observedBlockNumber: overrides.observedBlockNumber ?? null,
    policyRevision: overrides.policyRevision ?? "7",
    maxTotalFeeWei: overrides.maxTotalFeeWei ?? "99",
    quotedTotalFeeWei: overrides.quotedTotalFeeWei ?? "15",
    maxUsdcIn: overrides.maxUsdcIn ?? "300",
    errorCode: overrides.errorCode ?? null,
    createdAt: overrides.createdAt ?? new Date("2026-05-01T00:00:00.000Z"),
    updatedAt: overrides.updatedAt ?? new Date("2026-05-01T00:00:00.000Z"),
    terminalAt: overrides.terminalAt ?? null,
  };
}

function createUuid(sequence: number): string {
  return `00000000-0000-4000-8000-${sequence.toString().padStart(12, "0")}`;
}

async function provisionPostgresUrl(): Promise<string> {
  const explicitUrl = process.env.CHANNEL_API_TEST_POSTGRES_URL;
  if (explicitUrl) {
    return explicitUrl;
  }

  containerName = `channel-api-test-${process.pid}-${randomUUID().slice(0, 8)}`;
  await docker([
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
    dockerImage,
  ]);

  const portMapping = await docker(["port", containerName, "5432/tcp"]);
  const port = portMapping.trim().split(":").at(-1);
  if (!port) {
    throw new Error(`Unable to resolve mapped Postgres port for ${containerName}`);
  }

  const postgresUrl = `postgresql://channel_api:channel_api@127.0.0.1:${port}/channel_api_test`;
  await waitForPostgres(postgresUrl);

  return postgresUrl;
}

async function waitForPostgres(postgresUrl: string): Promise<void> {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const candidate = new Pool({ connectionString: postgresUrl, max: 1 });
    try {
      await candidate.query("select 1");
      await candidate.end();
      return;
    } catch {
      await candidate.end().catch(() => undefined);
      await delay(500);
    }
  }

  throw new Error(`Timed out waiting for Postgres at ${postgresUrl}`);
}

async function resetDatabase(): Promise<void> {
  await pool.query('drop schema if exists "channel_api" cascade');
  await pool.query('drop schema if exists "drizzle" cascade');
  await migrate(db, { migrationsFolder });
}

async function docker(args: string[]): Promise<string> {
  const { stdout } = await execFile("docker", args, { encoding: "utf8" });
  return stdout.trim();
}
