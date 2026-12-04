import { defineConfig } from "drizzle-kit";

// No embedded credential: the ets_core password was rotated 2026-10-07 and the
// connection URL now lives in the repo-root .env.
const postgresUrl = process.env.CHANNEL_API_POSTGRES_URL;
if (!postgresUrl) {
  throw new Error("CHANNEL_API_POSTGRES_URL is not set. Set it in the repo-root .env.");
}

export default defineConfig({
  schema: "./src/db/schema.ts",
  out: "./drizzle/migrations",
  dialect: "postgresql",
  dbCredentials: {
    url: postgresUrl,
  },
  // Scope schema-introspection to channel_api. Without this, drizzle-kit push
  // sees every schema in the shared ets_core database and proposes destructive
  // ALTERs to align them with channel-api's schema.ts.
  schemaFilter: ["channel_api"],
  // Track applied migrations inside channel_api so the metadata table doesn't
  // pollute public and stays adjacent to the tables it owns.
  migrations: {
    schema: "channel_api",
    table: "__drizzle_migrations",
  },
});
