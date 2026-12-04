import { sql } from "drizzle-orm";
import { type NodePgDatabase, drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { type ChannelApiConfig, loadChannelApiConfig } from "../config/index.js";
import * as schema from "./schema.js";

const { Pool } = pg;

export type ChannelApiDatabase = NodePgDatabase<typeof schema>;

export class ChannelApiConfigError extends Error {
  constructor(message: string, cause?: unknown) {
    super(message, { cause });
    this.name = "ChannelApiConfigError";
  }
}

let pool: pg.Pool | null = null;
let db: ChannelApiDatabase | null = null;
let activePostgresUrl: string | null = null;

function resolvePostgresUrl(config: ChannelApiConfig): string {
  if (!config.storage.postgresUrl) {
    throw new ChannelApiConfigError(
      "CHANNEL_API_POSTGRES_URL is required before Channel API database access is attempted",
    );
  }

  return config.storage.postgresUrl;
}

export function getChannelApiPool(config: ChannelApiConfig = loadChannelApiConfig()): pg.Pool {
  const postgresUrl = resolvePostgresUrl(config);
  if (pool !== null && activePostgresUrl === postgresUrl) {
    return pool;
  }

  if (pool !== null) {
    throw new ChannelApiConfigError("Channel API database pool already initialized with a different Postgres URL");
  }

  pool = new Pool({
    connectionString: postgresUrl,
    application_name: "channel-api",
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
  });
  activePostgresUrl = postgresUrl;

  return pool;
}

export function getChannelApiDb(config: ChannelApiConfig = loadChannelApiConfig()): ChannelApiDatabase {
  if (db === null) {
    db = drizzle(getChannelApiPool(config), { schema });
  }

  return db;
}

export async function pingChannelApiDb(database: ChannelApiDatabase = getChannelApiDb()): Promise<number> {
  const startedAt = Date.now();
  await database.execute(sql`select 1`);
  return Date.now() - startedAt;
}

export async function closeChannelApiDb(): Promise<void> {
  if (pool === null) {
    return;
  }

  await pool.end();
  pool = null;
  db = null;
  activePostgresUrl = null;
}
