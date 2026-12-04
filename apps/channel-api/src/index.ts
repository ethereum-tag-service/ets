import { buildChannelApiApp } from "./app.js";
import { loadChannelApiConfig, validateChannelApiConfig } from "./config/index.js";
import { closeChannelApiDb } from "./db/client.js";
import { DrizzleChannelApiOperationRepository } from "./repositories/operations.js";

const config = loadChannelApiConfig();
let app: Awaited<ReturnType<typeof buildChannelApiApp>> | undefined;

async function shutdown(signal: string, error?: Error): Promise<never> {
  if (error) {
    app?.log.error({ err: error, signal }, "Channel API shutting down after fatal error");
  } else {
    app?.log.info({ signal }, "Channel API shutting down");
  }

  if (app) {
    try {
      await app.close();
    } catch (closeError) {
      // Don't let app.close() failures block DB cleanup; surface them in logs
      // but keep going so the pool gets released.
      app?.log.error({ err: closeError, signal }, "Channel API app.close() failed during shutdown");
    }
  }
  try {
    await closeChannelApiDb();
  } catch (dbError) {
    app?.log.error({ err: dbError, signal }, "Channel API closeChannelApiDb() failed during shutdown");
  }

  process.exit(error ? 1 : 0);
}

try {
  // Validate config BEFORE any DB pre-flight. With CHANNEL_API_ENABLED=false
  // the validator returns []; skip the schema-version assertion entirely so
  // the disabled mode actually runs without requiring a Postgres URL. With
  // CHANNEL_API_ENABLED=true the validator surfaces a curated error list
  // ("Invalid Channel API configuration: …") instead of the bare runtime
  // throw from db/client.ts when the URL is missing.
  const validationErrors = validateChannelApiConfig(config);
  if (validationErrors.length > 0) {
    throw new Error(`Invalid Channel API configuration:\n${validationErrors.map((e) => `- ${e}`).join("\n")}`);
  }

  if (config.features.enabled) {
    await new DrizzleChannelApiOperationRepository().assertMinimumSchemaVersion();
  }
  app = await buildChannelApiApp({ config });

  process.once("SIGINT", () => {
    void shutdown("SIGINT");
  });
  process.once("SIGTERM", () => {
    void shutdown("SIGTERM");
  });

  await app.listen({
    host: config.service.host,
    port: config.service.port,
  });

  app.log.info(
    {
      buildSha: config.runtime.buildSha,
      chainId: config.blockchain.chainId,
      host: config.service.host,
      port: config.service.port,
    },
    "Channel API server listening",
  );
} catch (error) {
  await shutdown("startup", error instanceof Error ? error : new Error(String(error)));
}
