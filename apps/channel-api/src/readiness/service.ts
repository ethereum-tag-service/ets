import { Socket } from "node:net";
import { connect as connectTls } from "node:tls";
import { http, createPublicClient } from "viem";
import { base, baseSepolia } from "viem/chains";
import { type ChannelApiConfig, isRedisRequiredForChannelApi } from "../config/index.js";
import { getChannelApiDb, pingChannelApiDb } from "../db/client.js";
import { ChannelApiRepository } from "../db/repository.js";
import { CHANNEL_API_MIN_SCHEMA_VERSION } from "../db/version.js";
import { recordChannelApiDbError, recordChannelApiRedisError } from "../observability/metrics.js";
import {
  type ChannelApiDependencyCheck,
  type ChannelApiSignerHealthReport,
  checkChannelApiSignerHealth,
} from "../signers/health.js";

export interface ChannelApiReadinessReport {
  status: "ready" | "not_ready";
  buildSha: string;
  chainId: number;
  checks: {
    rpc: ChannelApiDependencyCheck & { chainId?: number };
    postgres: ChannelApiDependencyCheck & { schemaVersion?: number; minimumSchemaVersion: number };
    redis: ChannelApiDependencyCheck;
    signers: ChannelApiSignerHealthReport;
  };
  degraded: {
    subgraphLagSeconds: number | null;
  };
}

export interface ChannelApiReadinessService {
  check(): Promise<ChannelApiReadinessReport>;
}

function createErrorCheck(message: string): ChannelApiDependencyCheck {
  return {
    status: "error",
    latencyMs: 0,
    message,
  };
}

function buildRedisCommand(parts: string[]): string {
  return `*${parts.length}\r\n${parts.map((part) => `$${Buffer.byteLength(part)}\r\n${part}\r\n`).join("")}`;
}

async function pingRedis(redisUrl: string): Promise<number> {
  const startedAt = Date.now();
  const url = new URL(redisUrl);
  const port = url.port ? Number.parseInt(url.port, 10) : 6379;
  const password = decodeURIComponent(url.password || "");
  const username = decodeURIComponent(url.username || "");
  const useTls = url.protocol === "rediss:";

  return new Promise<number>((resolve, reject) => {
    let settled = false;
    const socket: Socket = useTls
      ? (connectTls({
          host: url.hostname,
          port,
          servername: url.hostname,
        }) as unknown as Socket)
      : new Socket();

    const fail = (error: Error) => {
      if (settled) {
        return;
      }

      settled = true;
      socket.destroy();
      reject(error);
    };

    const succeed = () => {
      if (settled) {
        return;
      }

      settled = true;
      socket.end();
      resolve(Date.now() - startedAt);
    };

    const timeout = setTimeout(() => {
      fail(new Error("Redis ping timed out"));
    }, 5_000);

    let responseBuffer = "";

    socket.on("connect", () => {
      const commands: string[] = [];
      if (password) {
        commands.push(buildRedisCommand(username ? ["AUTH", username, password] : ["AUTH", password]));
      }
      commands.push(buildRedisCommand(["PING"]));
      socket.write(commands.join(""));
    });

    socket.on("data", (chunk) => {
      responseBuffer += chunk.toString("utf8");
      if (responseBuffer.includes("+PONG")) {
        clearTimeout(timeout);
        succeed();
      } else if (responseBuffer.startsWith("-")) {
        clearTimeout(timeout);
        fail(new Error(responseBuffer.trim()));
      }
    });

    socket.on("error", (error) => {
      clearTimeout(timeout);
      fail(error);
    });

    socket.on("end", () => {
      if (!settled) {
        clearTimeout(timeout);
        fail(new Error("Redis connection closed before PONG was received"));
      }
    });

    if (!useTls) {
      socket.connect(port, url.hostname);
    }
  });
}

export class DefaultChannelApiReadinessService implements ChannelApiReadinessService {
  private readonly repository: ChannelApiRepository;
  private cached: { report: ChannelApiReadinessReport; expiresAt: number } | null = null;
  private inflight: Promise<ChannelApiReadinessReport> | null = null;

  constructor(private readonly config: ChannelApiConfig) {
    this.repository = new ChannelApiRepository(getChannelApiDb(config));
  }

  async check(): Promise<ChannelApiReadinessReport> {
    // Fresh cached result wins. A short TTL trades 1-2s of staleness for
    // orders-of-magnitude reduction in DB/RPC/signer pings under concurrent
    // probes (LB + K8s + monitoring all hit /readyz simultaneously).
    const now = Date.now();
    if (this.cached && this.cached.expiresAt > now) {
      return this.cached.report;
    }

    // Coalesce concurrent in-flight checks: 50 simultaneous probes on a cold
    // cache all await the same single backing check rather than each firing
    // its own DB/RPC/signer pings.
    if (this.inflight) {
      return this.inflight;
    }

    this.inflight = (async () => {
      try {
        const report = await this.runCheck();
        // Cache both ready and not_ready results — a not_ready result that
        // expires faster than the TTL would defeat the dedupe under sustained
        // failure (back to per-request DB/RPC pings). LB / K8s probes already
        // tolerate one stale tick before marking unhealthy.
        this.cached = { report, expiresAt: Date.now() + this.config.thresholds.readyzCacheTtlMs };
        return report;
      } finally {
        this.inflight = null;
      }
    })();
    return this.inflight;
  }

  protected async runCheck(): Promise<ChannelApiReadinessReport> {
    const [rpc, postgres, redis, signers] = await Promise.all([
      this.checkRpc(),
      this.checkPostgres(),
      this.checkRedis(),
      checkChannelApiSignerHealth(this.config),
    ]);

    return {
      status:
        rpc.status === "ok" && postgres.status === "ok" && redis.status !== "error" && signers.status === "ok"
          ? "ready"
          : "not_ready",
      buildSha: this.config.runtime.buildSha,
      chainId: rpc.chainId ?? this.config.blockchain.chainId,
      checks: {
        rpc,
        postgres,
        redis,
        signers,
      },
      degraded: {
        subgraphLagSeconds: null,
      },
    };
  }

  private async checkRpc(): Promise<ChannelApiDependencyCheck & { chainId?: number }> {
    if (!this.config.blockchain.rpcUrl) {
      return createErrorCheck("CHANNEL_API_RPC_URL or RPC_URL is not configured");
    }

    const startedAt = Date.now();

    try {
      const client = createPublicClient({
        // Bind chain so viem knows multicall3 / contract config for the target chain.
        // Mirrors capabilities.ts; readiness probe currently only uses getChainId
        // but pairing the fix keeps all PublicClient constructions consistent.
        chain: this.config.blockchain.chainId === 8453 ? base : baseSepolia,
        transport: http(this.config.blockchain.rpcUrl, {
          timeout: this.config.thresholds.readyzMaxRpcLatencyMs,
        }),
      });

      const chainId = await client.getChainId();
      const latencyMs = Date.now() - startedAt;

      if (latencyMs > this.config.thresholds.readyzMaxRpcLatencyMs) {
        return {
          status: "error",
          latencyMs,
          chainId,
          message: `RPC latency ${latencyMs}ms exceeded threshold ${this.config.thresholds.readyzMaxRpcLatencyMs}ms`,
        };
      }

      // Verify the RPC's reported chainId matches the configured chain. If
      // CHANNEL_API_RPC_URL points at the wrong network we'd otherwise
      // happily report ready while request hashing + settlement constants
      // come from the configured chain and live reads come from the wrong
      // chain — the API would produce quotes and capabilities for the wrong
      // network with no surfaced signal.
      if (chainId !== this.config.blockchain.chainId) {
        return {
          status: "error",
          latencyMs,
          chainId,
          message: `RPC chainId mismatch: configured=${this.config.blockchain.chainId} but RPC reports ${chainId}. CHANNEL_API_RPC_URL probably points at the wrong network.`,
        };
      }

      return {
        status: "ok",
        latencyMs,
        chainId,
      };
    } catch (error) {
      return {
        status: "error",
        latencyMs: Date.now() - startedAt,
        message: error instanceof Error ? error.message : String(error),
      };
    }
  }

  private async checkPostgres(): Promise<
    ChannelApiDependencyCheck & { schemaVersion?: number; minimumSchemaVersion: number }
  > {
    try {
      const latencyMs = await pingChannelApiDb(getChannelApiDb(this.config));
      const schemaVersion = await this.repository.assertMinimumSchemaVersion(CHANNEL_API_MIN_SCHEMA_VERSION);

      if (latencyMs > this.config.thresholds.readyzMaxDbPingMs) {
        return {
          status: "error",
          latencyMs,
          schemaVersion: schemaVersion.schemaVersion,
          minimumSchemaVersion: CHANNEL_API_MIN_SCHEMA_VERSION,
          message: `Database latency ${latencyMs}ms exceeded threshold ${this.config.thresholds.readyzMaxDbPingMs}ms`,
        };
      }

      return {
        status: "ok",
        latencyMs,
        schemaVersion: schemaVersion.schemaVersion,
        minimumSchemaVersion: CHANNEL_API_MIN_SCHEMA_VERSION,
      };
    } catch (error) {
      recordChannelApiDbError();
      return {
        status: "error",
        latencyMs: 0,
        minimumSchemaVersion: CHANNEL_API_MIN_SCHEMA_VERSION,
        message: error instanceof Error ? error.message : String(error),
      };
    }
  }

  private async checkRedis(): Promise<ChannelApiDependencyCheck> {
    if (!this.config.storage.redisUrl) {
      if (isRedisRequiredForChannelApi(this.config)) {
        return createErrorCheck("CHANNEL_API_REDIS_URL is required in staging/production");
      }

      return {
        status: "skipped",
        latencyMs: 0,
        message: "Redis readiness is skipped outside staging/production",
      };
    }

    try {
      const latencyMs = await pingRedis(this.config.storage.redisUrl);
      if (latencyMs > this.config.thresholds.readyzMaxRedisPingMs) {
        return {
          status: "error",
          latencyMs,
          message: `Redis latency ${latencyMs}ms exceeded threshold ${this.config.thresholds.readyzMaxRedisPingMs}ms`,
        };
      }

      return {
        status: "ok",
        latencyMs,
      };
    } catch (error) {
      recordChannelApiRedisError();
      return {
        status: "error",
        latencyMs: 0,
        message: error instanceof Error ? error.message : String(error),
      };
    }
  }
}

export function createChannelApiReadinessService(config: ChannelApiConfig): ChannelApiReadinessService {
  return new DefaultChannelApiReadinessService(config);
}
