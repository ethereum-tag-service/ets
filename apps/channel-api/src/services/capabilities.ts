import {
  type AttributionMode,
  type ChannelCapabilities,
  type HexAddress,
  channelCapabilitiesSchema,
  isChannelApiErrorException,
  throwChannelApiError,
} from "@ethereum-tag-service/channel-api-types";
import { ETSAccessControlsABI, ETSChannelABI, IChannelApiPolicyABI } from "@ethereum-tag-service/contracts/abis";
import { getChannelApiSettlementConfig, getContractAddresses } from "@ethereum-tag-service/contracts/deployments";
import {
  http,
  type Abi,
  type Block,
  type PublicClient,
  createPublicClient,
  getAddress,
  isAddress,
  parseAbi,
  parseAbiItem,
  zeroAddress,
} from "viem";
import { base, baseSepolia } from "viem/chains";
import type { ChannelApiConfig } from "../config/index.js";
import { getChannelApiLogger } from "../logging/logger.js";

const POLICY_VERSION_ABI = parseAbi(["function VERSION() view returns (string)"]);
const POLICY_REVISION_BUMPED_EVENT = parseAbiItem(
  "event PolicyRevisionBumped(address indexed channel, uint64 newRevision, bytes32 reasonCode)",
);
const CHANNEL_ADDED_EVENT = parseAbiItem(
  "event ChannelAdded(address indexed channel, string name, address indexed owner, address indexed creator)",
);
const CHANNEL_POLICY_INSTALLED_EVENT = parseAbiItem(
  "event ChannelPolicyInstalled(address indexed channel, address indexed installer, uint256 blockNumber)",
);
const SIGNER_ADDED_EVENT = parseAbiItem(
  "event SignerAdded(address indexed channel, address indexed signer, uint64 validUntil)",
);
const SIGNER_REMOVED_EVENT = parseAbiItem("event SignerRemoved(address indexed channel, address indexed signer)");
const ROUTER_SUBMITTER_ADDED_EVENT = parseAbiItem(
  "event RouterSubmitterAdded(address indexed channel, address indexed submitter, uint64 validUntil)",
);
const ROUTER_SUBMITTER_REMOVED_EVENT = parseAbiItem(
  "event RouterSubmitterRemoved(address indexed channel, address indexed submitter)",
);
const ROUTER_SUBMITTER_EMERGENCY_DISABLED_EVENT = parseAbiItem(
  "event RouterSubmitterDisabledByEmergency(address indexed channel, address indexed submitter)",
);
const CACHE_TTL_MS = 60_000;
// Live block lookup happens on every read; ~2s block time on Base means a 1s
// cache halves the RPC pressure under burst without serving stale block data.
const LIVE_BLOCK_CACHE_TTL_MS = 1_000;
// Channel-list page summaries: cache for a short window so concurrent /channels
// requests share one multicall result. 5s is well below the typical channel-add
// cadence and below the channel-registry cache TTL.
const CHANNEL_LIST_SUMMARIES_CACHE_TTL_MS = 5_000;
const CHANNEL_LIST_DEFAULT_LIMIT = 25;
const CHANNEL_LIST_MAX_LIMIT = 50;

type ChannelApiPublicClient = Pick<
  PublicClient,
  "getBalance" | "getBlock" | "getLogs" | "multicall" | "readContract" | "watchContractEvent"
>;
interface ChannelApiLogQuery {
  address: HexAddress;
  event: unknown;
  args: Record<string, unknown>;
  fromBlock: bigint;
  toBlock: bigint;
}

interface ChannelApiEventLog {
  args: Record<string, any>;
  eventName?: string;
  blockNumber?: bigint | null;
  logIndex?: number | null;
  transactionIndex?: number | null;
}

type ChannelApiLogResult = ChannelApiEventLog[];
type ChannelApiMulticallResult<T> =
  | {
      status: "success";
      result: T;
    }
  | {
      status: "failure";
      error: unknown;
    };

interface CachedValue<T> {
  expiresAtMs: number;
  value: T;
}

/**
 * Cache + inflight-promise dedupe for keyed lookups. Used by capabilities,
 * resolution, channel-registry, live-block, and channel-list-summaries paths
 * to coalesce concurrent reads that would otherwise each fire their own
 * RPC / multicall. Eliminates the cache-stampede class observed in the
 * 2026-05-18 stress test (cold-cache c=50 produced p99 ~3s on /capabilities
 * because all 50 callers raced to populate the same key).
 *
 * Semantics:
 * - getOrLoad returns the cached value if fresh.
 * - Otherwise, if another caller is already loading the same key, the new
 *   caller awaits that single in-flight promise.
 * - Otherwise, starts a new load; stores the result on success; clears the
 *   inflight slot in finally so failures don't permanently mark the key
 *   "loading".
 */
class Singleflight<K, V> {
  private readonly cache = new Map<K, CachedValue<V>>();
  private readonly inflight = new Map<K, Promise<V>>();

  constructor(
    private readonly ttlMs: number,
    private readonly nowMs: () => number,
  ) {}

  async getOrLoad(key: K, loader: () => Promise<V>): Promise<V> {
    const cached = this.cache.get(key);
    if (cached && cached.expiresAtMs > this.nowMs()) {
      return cached.value;
    }
    const existing = this.inflight.get(key);
    if (existing) {
      return existing;
    }
    const promise = (async () => {
      try {
        const value = await loader();
        this.cache.set(key, { value, expiresAtMs: this.nowMs() + this.ttlMs });
        return value;
      } finally {
        this.inflight.delete(key);
      }
    })();
    this.inflight.set(key, promise);
    return promise;
  }

  invalidate(key: K): void {
    this.cache.delete(key);
    this.inflight.delete(key);
  }

  clear(): void {
    this.cache.clear();
    this.inflight.clear();
  }
}

interface RegisteredChannel {
  blockNumber?: bigint | null;
  channelId: HexAddress;
  channelName: string;
  logIndex?: number | null;
  transactionIndex?: number | null;
}

interface ResolvedChannelRef {
  channelId: HexAddress;
  channelName: string;
}

interface SettlementMetadata {
  routerAddress: HexAddress;
  usdc: HexAddress;
  chainId: number;
}

interface LogQueryContext {
  channelId: HexAddress;
  policyPlugin?: HexAddress;
  query: string;
}

export type ChannelListFundingMode = "router" | "sponsored";
export type ChannelListAttributionMode = Extract<AttributionMode, "asserted" | "delegated" | "self">;

export interface ChannelListOptions {
  cursor?: number | string;
  limit?: number | string;
}

export interface ChannelListSummary {
  channelId: HexAddress;
  channelName: string;
  apiEnabled: boolean;
  fundingModes: ChannelListFundingMode[];
  attribution: ChannelListAttributionMode[];
  capabilities: string;
}

export interface ChannelListResponse {
  channels: ChannelListSummary[];
  total: number;
  _meta: {
    readBlockNumber: number;
    limit: number;
    nextCursor: string | null;
  };
}

export interface ChannelApiCapabilitiesService {
  getCapabilities(channelRef: string, requestId: string): Promise<ChannelCapabilities>;
  listChannels(options: ChannelListOptions, requestId: string): Promise<ChannelListResponse>;
  invalidateChannel(channelId: HexAddress): void;
  close(): Promise<void>;
}

export interface ChannelApiCapabilitiesServiceOptions {
  config: ChannelApiConfig;
  publicClient?: ChannelApiPublicClient;
  accessControlsAddress?: HexAddress;
  settlement?: SettlementMetadata;
  now?: () => number;
}

function normalizeEnvironment(environment: string, chainId: number): string {
  const normalized = environment.trim().toLowerCase();
  if (normalized === "staging" || normalized === "production" || normalized === "basesepolia") {
    return normalized === "basesepolia" ? "baseSepolia" : normalized;
  }

  if (chainId === 84532) return "staging";
  if (chainId === 8453) return "production";
  return "local";
}

// Deployments today are keyed by "baseSepolia" and "staging" only. When the
// normalized environment is "local" (Hardhat) or "production" (Base Mainnet),
// there are no entries yet — the lookup returns undefined and downstream
// /channels/* calls fail with UPSTREAM_UNAVAILABLE. As a foundation-tranche
// fallback, surface a usable address from baseSepolia and log loudly so an
// operator can spot the substitution. Explicit env-var overrides still win.
function resolveDeploymentAddresses(
  environment: string,
  chainId: number,
): { addresses: ReturnType<typeof getContractAddresses>; usedFallback: boolean; resolvedKey: string } {
  const primaryKey = normalizeEnvironment(environment, chainId);
  const primary = getContractAddresses(primaryKey);
  if (primary) {
    return { addresses: primary, usedFallback: false, resolvedKey: primaryKey };
  }

  const fallbackKey = "baseSepolia";
  const fallback = getContractAddresses(fallbackKey);
  if (fallback) {
    getChannelApiLogger().warn(
      { primaryKey, fallbackKey, chainId, environment },
      "Channel API deployment lookup missing for resolved key — falling back to baseSepolia. Set CHANNEL_API_ACCESS_CONTROLS_ADDRESS / CHANNEL_API_SETTLEMENT_* env vars to override.",
    );
    return { addresses: fallback, usedFallback: true, resolvedKey: fallbackKey };
  }

  return { addresses: undefined, usedFallback: false, resolvedKey: primaryKey };
}

function normalizeOptionalAddress(value: string | undefined): HexAddress | undefined {
  if (!value) return undefined;
  return isAddress(value, { strict: false }) ? (getAddress(value) as HexAddress) : undefined;
}

function getDefaultSettlementMetadata(config: ChannelApiConfig): SettlementMetadata {
  const { addresses } = resolveDeploymentAddresses(config.runtime.environment, config.blockchain.chainId);
  const fallbackChainId = config.blockchain.chainId === 8453 ? 8453 : 84532;
  const settlement =
    getChannelApiSettlementConfig(config.blockchain.chainId) ?? getChannelApiSettlementConfig(fallbackChainId);

  const envRouter = normalizeOptionalAddress(process.env.CHANNEL_API_SETTLEMENT_ROUTER_ADDRESS);
  const envUsdc = normalizeOptionalAddress(process.env.CHANNEL_API_SETTLEMENT_USDC_ADDRESS);
  const deploymentRouter = normalizeOptionalAddress(addresses?.channelApiSettlementRouter);
  const settlementUsdc = normalizeOptionalAddress(settlement?.usdc);

  // If neither env override nor deployment entry produces a real address, log
  // loudly. Returning zeroAddress would advertise router.enabled with a payable
  // null target — clients reading only `enabled` would settle to 0x0.
  if (!envRouter && !deploymentRouter) {
    getChannelApiLogger().warn(
      { chainId: config.blockchain.chainId, environment: config.runtime.environment },
      "Channel API settlement routerAddress unresolved — falling back to zeroAddress. Set CHANNEL_API_SETTLEMENT_ROUTER_ADDRESS or ensure the deployment entry has channelApiSettlementRouter.",
    );
  }
  if (!envUsdc && !settlementUsdc) {
    getChannelApiLogger().warn(
      { chainId: config.blockchain.chainId, environment: config.runtime.environment },
      "Channel API settlement usdc unresolved — falling back to zeroAddress. Set CHANNEL_API_SETTLEMENT_USDC_ADDRESS or extend the settlement config.",
    );
  }

  return {
    routerAddress: envRouter ?? deploymentRouter ?? (zeroAddress as HexAddress),
    usdc: envUsdc ?? settlementUsdc ?? (zeroAddress as HexAddress),
    chainId: settlement?.chainId ?? config.blockchain.chainId,
  };
}

function getDefaultAccessControlsAddress(config: ChannelApiConfig): HexAddress | undefined {
  const { addresses } = resolveDeploymentAddresses(config.runtime.environment, config.blockchain.chainId);
  return (
    normalizeOptionalAddress(process.env.CHANNEL_API_ACCESS_CONTROLS_ADDRESS) ??
    normalizeOptionalAddress(addresses?.accessControls)
  );
}

function getConfirmationDepth(config: ChannelApiConfig): number {
  return config.blockchain.chainId === 8453 ? config.finality.baseMainnetDepth : config.finality.baseSepoliaDepth;
}

function isHexAddressCandidate(value: string): boolean {
  return /^0x[a-fA-F0-9]{40}$/.test(value);
}

function deriveProvenanceTier(accepted: AttributionMode[]): ChannelCapabilities["attribution"]["provenanceTier"] {
  if (accepted.includes("asserted")) return "any";
  if (accepted.includes("delegated")) return "consent-required";
  return "self-only";
}

function toOrderingNumber(value: bigint | number | null | undefined): bigint {
  if (typeof value === "bigint") return value;
  if (typeof value === "number") return BigInt(value);
  return 0n;
}

function compareLogs(
  left: { blockNumber?: bigint | null; logIndex?: number | null; transactionIndex?: number | null },
  right: { blockNumber?: bigint | null; logIndex?: number | null; transactionIndex?: number | null },
): number {
  const deltas = [
    toOrderingNumber(left.blockNumber) - toOrderingNumber(right.blockNumber),
    toOrderingNumber(left.transactionIndex) - toOrderingNumber(right.transactionIndex),
    toOrderingNumber(left.logIndex) - toOrderingNumber(right.logIndex),
  ];

  for (const delta of deltas) {
    if (delta < 0n) return -1;
    if (delta > 0n) return 1;
  }

  return 0;
}

function isUpstreamError(error: unknown): boolean {
  return error instanceof Error || typeof error === "string";
}

function collectErrorMessages(error: unknown, seen = new Set<object>()): string[] {
  if (typeof error === "string") return [error];
  if (error instanceof Error) {
    const messages = [error.message];
    if (error.cause) {
      messages.push(...collectErrorMessages(error.cause, seen));
    }
    return messages;
  }
  if (typeof error !== "object" || error === null) return [];
  if (seen.has(error)) return [];
  seen.add(error);

  const messages: string[] = [];
  for (const key of ["message", "shortMessage", "details"] as const) {
    const value = (error as Record<string, unknown>)[key];
    if (typeof value === "string" && value.length > 0) {
      messages.push(value);
    }
  }

  const metaMessages = (error as Record<string, unknown>).metaMessages;
  if (Array.isArray(metaMessages)) {
    for (const value of metaMessages) {
      if (typeof value === "string" && value.length > 0) {
        messages.push(value);
      }
    }
  }

  const cause = (error as Record<string, unknown>).cause;
  if (cause) {
    messages.push(...collectErrorMessages(cause, seen));
  }

  return messages;
}

function isBlockRangeTooLargeError(error: unknown): boolean {
  const message = collectErrorMessages(error).join(" | ").toLowerCase();
  return (
    message.includes("block range too large") ||
    message.includes("block range is too wide") ||
    message.includes("exceed maximum block range") ||
    message.includes("query exceeds max block range") ||
    (message.includes("block range") &&
      (message.includes("too large") ||
        message.includes("too wide") ||
        message.includes("limit") ||
        message.includes("maximum") ||
        message.includes("exceed")))
  );
}

function toBigInt(value: bigint | number | string | null | undefined): bigint | undefined {
  if (typeof value === "bigint") return value;
  if (typeof value === "number") return BigInt(value);
  if (typeof value === "string" && value.length > 0) return BigInt(value);
  return undefined;
}

function parseNonNegativeInteger(value: number | string | undefined, field: string, requestId: string): number {
  if (value === undefined) return 0;
  const normalized = String(value).trim();
  if (!/^\d+$/.test(normalized)) {
    throwChannelApiError({
      code: "BAD_REQUEST",
      requestId,
      reason: { field, detail: `${field} must be a non-negative integer` },
    });
  }

  const parsed = Number(normalized);
  if (!Number.isSafeInteger(parsed)) {
    throwChannelApiError({
      code: "BAD_REQUEST",
      requestId,
      reason: { field, detail: `${field} is too large` },
    });
  }

  return parsed;
}

function parseChannelListLimit(value: number | string | undefined, requestId: string): number {
  if (value === undefined) return CHANNEL_LIST_DEFAULT_LIMIT;
  const parsed = parseNonNegativeInteger(value, "limit", requestId);
  if (parsed < 1) {
    throwChannelApiError({
      code: "BAD_REQUEST",
      requestId,
      reason: { field: "limit", detail: "limit must be at least 1" },
    });
  }
  return Math.min(parsed, CHANNEL_LIST_MAX_LIMIT);
}

function getSuccessfulBoolean(result: ChannelApiMulticallResult<unknown> | undefined): boolean {
  return result?.status === "success" && result.result === true;
}

function getSuccessfulAddress(result: ChannelApiMulticallResult<unknown> | undefined): HexAddress | undefined {
  if (result?.status !== "success" || typeof result.result !== "string") {
    return undefined;
  }

  if (!isAddress(result.result, { strict: false }) || result.result.toLowerCase() === zeroAddress) {
    return undefined;
  }

  return getAddress(result.result) as HexAddress;
}

function getRouterTestFaucet(
  config: ChannelApiConfig,
  routerEnabled: boolean,
): ChannelCapabilities["fundingModes"]["router"]["testFaucet"] {
  if (!routerEnabled || config.blockchain.chainId !== baseSepolia.id) {
    return undefined;
  }
  return config.discovery.testFaucet;
}

export class DefaultChannelApiCapabilitiesService implements ChannelApiCapabilitiesService {
  private readonly publicClient?: ChannelApiPublicClient;
  private readonly accessControlsAddress?: HexAddress;
  private readonly settlement: SettlementMetadata;
  private readonly now: () => number;
  // Live-block lookup happens on EVERY read (getCapabilities, listChannels).
  // Block time is ~2s on Base/Base Sepolia, so a 1s TTL halves the RPC
  // pressure under burst without serving meaningfully stale block data.
  private readonly liveBlockCache: Singleflight<"current", Block>;
  // Channel registry is a heavy ChannelAdded log scan; 60s TTL was already in
  // place but cold-cache stampede let N concurrent /channels requests each
  // fire their own scan. Singleflight collapses concurrent misses to one.
  private readonly channelRegistry: Singleflight<"all", RegisteredChannel[]>;
  // Per-channelRef resolution (name → address, or address validation).
  private readonly resolutions: Singleflight<string, ResolvedChannelRef>;
  // Per-channelId capabilities. Pre-fix p99 was ~3s under c=50 cold cache;
  // post-fix only one cold miss per channelId per TTL window fires RPC.
  private readonly capabilities: Singleflight<HexAddress, ChannelCapabilities>;
  // Per-(offset, limit) page summaries for GET /channels. The cached value
  // includes the readBlockNumber so the response's _meta.readBlockNumber
  // matches the block the cached data was actually read at (otherwise a cache
  // hit at a later block would lie about its as-of marker, which downstream
  // consumers such as app adapters use as a consistency check). Invalidated on
  // PolicyRevisionBumped so /channels and /capabilities don't diverge during
  // the 5s TTL window after a policy bump.
  private readonly channelListSummaries: Singleflight<
    `${number}_${number}`,
    { channels: ChannelListSummary[]; readBlockNumber: bigint }
  >;
  private readonly policyInstalledAtBlockCache = new Map<string, bigint>();
  private readonly policyWatchers = new Map<HexAddress, () => void>();
  private readonly capabilitiesLogChunkBlocks: bigint;
  private readonly capabilitiesLogFromBlock: bigint;

  constructor(private readonly options: ChannelApiCapabilitiesServiceOptions) {
    this.publicClient =
      options.publicClient ??
      (options.config.blockchain.rpcUrl
        ? (createPublicClient({
            // Bind chain so viem knows multicall3 / contract config for the target chain.
            // Local Anvil forks of Base Sepolia keep chainId 84532, so baseSepolia's
            // multicall address (canonical multicall3 at 0xcA11bde0...) applies.
            chain: options.config.blockchain.chainId === 8453 ? base : baseSepolia,
            transport: http(options.config.blockchain.rpcUrl, {
              timeout: options.config.thresholds.readyzMaxRpcLatencyMs,
            }),
          }) as unknown as ChannelApiPublicClient)
        : undefined);
    this.accessControlsAddress =
      normalizeOptionalAddress(options.accessControlsAddress) ?? getDefaultAccessControlsAddress(options.config);
    this.settlement = options.settlement
      ? {
          routerAddress: getAddress(options.settlement.routerAddress) as HexAddress,
          usdc: getAddress(options.settlement.usdc) as HexAddress,
          chainId: options.settlement.chainId,
        }
      : getDefaultSettlementMetadata(options.config);
    this.now = options.now ?? Date.now;
    this.capabilitiesLogChunkBlocks = BigInt(Math.max(1, options.config.thresholds.capabilitiesLogChunkBlocks));
    this.capabilitiesLogFromBlock = options.config.thresholds.capabilitiesLogFromBlock ?? 0n;
    this.liveBlockCache = new Singleflight<"current", Block>(LIVE_BLOCK_CACHE_TTL_MS, this.now);
    this.channelRegistry = new Singleflight<"all", RegisteredChannel[]>(CACHE_TTL_MS, this.now);
    this.resolutions = new Singleflight<string, ResolvedChannelRef>(CACHE_TTL_MS, this.now);
    this.capabilities = new Singleflight<HexAddress, ChannelCapabilities>(CACHE_TTL_MS, this.now);
    this.channelListSummaries = new Singleflight<
      `${number}_${number}`,
      { channels: ChannelListSummary[]; readBlockNumber: bigint }
    >(CHANNEL_LIST_SUMMARIES_CACHE_TTL_MS, this.now);
  }

  async getCapabilities(channelRef: string, requestId: string): Promise<ChannelCapabilities> {
    const block = await this.getLiveBlock(requestId);
    const resolved = await this.resolveChannel(channelRef, block, requestId);
    return this.capabilities.getOrLoad(resolved.channelId, () => this.readCapabilities(resolved, block, requestId));
  }

  async listChannels(options: ChannelListOptions, requestId: string): Promise<ChannelListResponse> {
    const limit = parseChannelListLimit(options.limit, requestId);
    const offset = parseNonNegativeInteger(options.cursor, "cursor", requestId);
    const block = await this.getLiveBlock(requestId);
    const blockNumber = block.number;
    if (blockNumber === null) {
      throwChannelApiError({
        code: "UPSTREAM_UNAVAILABLE",
        requestId,
        reason: { dependency: "rpc", detail: "Live block number is unavailable" },
      });
    }

    const registeredChannels = await this.getRegisteredChannels(blockNumber, requestId);
    const pageEnd = offset + limit;
    const pageChannels = registeredChannels.slice(offset, pageEnd);

    // Skip caching out-of-range pages so user-influenced cursor values
    // (offset=999999) can't accumulate empty-array entries in the cache
    // unboundedly across TTL windows.
    if (pageChannels.length === 0) {
      return {
        channels: [],
        total: registeredChannels.length,
        _meta: {
          readBlockNumber: Number(blockNumber),
          limit,
          nextCursor: null,
        },
      };
    }

    // Cache page summaries by (offset, limit). Page contents are a
    // deterministic function of the registry + blockNumber; the registry has
    // its own 60s TTL, and the block changes every ~2s. The cached value
    // carries the readBlockNumber so the response's _meta.readBlockNumber
    // reflects the block the data was actually read at, not the current
    // live block at cache-hit time.
    const summariesKey: `${number}_${number}` = `${offset}_${limit}`;
    const page = await this.channelListSummaries.getOrLoad(summariesKey, async () => ({
      channels: await this.readChannelListSummaries(pageChannels, blockNumber, requestId),
      readBlockNumber: blockNumber,
    }));

    return {
      channels: page.channels,
      total: registeredChannels.length,
      _meta: {
        readBlockNumber: Number(page.readBlockNumber),
        limit,
        nextCursor: pageEnd < registeredChannels.length ? String(pageEnd) : null,
      },
    };
  }

  invalidateChannel(channelId: HexAddress): void {
    this.capabilities.invalidate(channelId);
    // Page summaries derive from the same per-channel policy state that
    // PolicyRevisionBumped invalidates the capabilities cache for, so clear
    // them too. Otherwise /channels and /capabilities can serve divergent
    // apiEnabled / fundingModes / attribution for the affected channel for
    // up to the channelListSummaries TTL after a policy bump.
    this.channelListSummaries.clear();
  }

  async close(): Promise<void> {
    for (const unwatch of this.policyWatchers.values()) {
      unwatch();
    }
    this.policyWatchers.clear();
  }

  private async getLiveBlock(requestId: string): Promise<Block> {
    if (!this.publicClient) {
      throwChannelApiError({
        code: "UPSTREAM_UNAVAILABLE",
        requestId,
        reason: { dependency: "rpc", detail: "CHANNEL_API_RPC_URL or RPC_URL is not configured" },
      });
    }

    return this.liveBlockCache.getOrLoad("current", async () => {
      try {
        return await this.publicClient!.getBlock();
      } catch (error) {
        throwChannelApiError({
          code: "UPSTREAM_UNAVAILABLE",
          requestId,
          reason: {
            dependency: "rpc",
            detail: error instanceof Error ? error.message : String(error),
          },
        });
      }
    });
  }

  private async resolveChannel(channelRef: string, block: Block, requestId: string): Promise<ResolvedChannelRef> {
    if (!this.publicClient || !this.accessControlsAddress) {
      throwChannelApiError({
        code: "UPSTREAM_UNAVAILABLE",
        requestId,
        reason: { dependency: "access_controls", detail: "ETSAccessControls address is not configured" },
      });
    }

    const isAddressRef = isHexAddressCandidate(channelRef);
    if (isAddressRef && !isAddress(channelRef)) {
      throwChannelApiError({
        code: "BAD_REQUEST",
        requestId,
        reason: { channelRef, detail: "channelRef address must be checksummed" },
      });
    }

    const blockNumber = block.number;
    if (blockNumber === null) {
      throwChannelApiError({
        code: "UPSTREAM_UNAVAILABLE",
        requestId,
        reason: { dependency: "rpc", detail: "Live block number is unavailable" },
      });
    }

    return this.resolutions.getOrLoad(channelRef, async () => {
      try {
        return isAddressRef
          ? await this.resolveChannelAddress(channelRef as HexAddress, blockNumber)
          : await this.resolveChannelName(channelRef, blockNumber);
      } catch (error) {
        if (error instanceof Error && error.name === "ChannelNotFoundError") {
          throwChannelApiError({
            code: "CHANNEL_NOT_FOUND",
            requestId,
            reason: { channelRef },
          });
        }

        if (isUpstreamError(error)) {
          throwChannelApiError({
            code: "UPSTREAM_UNAVAILABLE",
            requestId,
            reason: {
              dependency: "access_controls",
              detail: error instanceof Error ? error.message : String(error),
            },
          });
        }

        throw error;
      }
    });
  }

  private async resolveChannelAddress(channelId: HexAddress, blockNumber: bigint): Promise<ResolvedChannelRef> {
    const channelName = await this.publicClient!.readContract({
      address: this.accessControlsAddress!,
      abi: ETSAccessControlsABI,
      functionName: "getChannelNameFromAddress",
      args: [channelId],
      blockNumber,
    });

    if (typeof channelName !== "string" || channelName.length === 0) {
      const error = new Error("Channel not found");
      error.name = "ChannelNotFoundError";
      throw error;
    }

    return { channelId, channelName };
  }

  private async resolveChannelName(channelRef: string, blockNumber: bigint): Promise<ResolvedChannelRef> {
    const channelId = await this.publicClient!.readContract({
      address: this.accessControlsAddress!,
      abi: ETSAccessControlsABI,
      functionName: "getChannelAddressFromName",
      args: [channelRef],
      blockNumber,
    });

    if (!channelId || typeof channelId !== "string" || channelId.toLowerCase() === zeroAddress) {
      const error = new Error("Channel not found");
      error.name = "ChannelNotFoundError";
      throw error;
    }

    const checksummedChannelId = getAddress(channelId) as HexAddress;
    const channelName = await this.publicClient!.readContract({
      address: this.accessControlsAddress!,
      abi: ETSAccessControlsABI,
      functionName: "getChannelNameFromAddress",
      args: [checksummedChannelId],
      blockNumber,
    });

    return {
      channelId: checksummedChannelId,
      channelName: typeof channelName === "string" && channelName.length > 0 ? channelName : channelRef,
    };
  }

  private async getRegisteredChannels(blockNumber: bigint, requestId: string): Promise<RegisteredChannel[]> {
    if (!this.publicClient || !this.accessControlsAddress) {
      throwChannelApiError({
        code: "UPSTREAM_UNAVAILABLE",
        requestId,
        reason: { dependency: "access_controls", detail: "ETSAccessControls address is not configured" },
      });
    }

    const scanFromBlock = this.capabilitiesLogFromBlock <= blockNumber ? this.capabilitiesLogFromBlock : blockNumber;

    return this.channelRegistry.getOrLoad("all", async () => {
      try {
        const logs = await this.getLogsBounded(
          {
            address: this.accessControlsAddress!,
            event: CHANNEL_ADDED_EVENT,
            args: {},
            fromBlock: scanFromBlock,
            toBlock: blockNumber,
          },
          { channelId: zeroAddress as HexAddress, query: "ChannelAdded" },
        );

        const channelsByAddress = new Map<string, RegisteredChannel>();
        for (const log of [...logs].sort(compareLogs)) {
          const channel = typeof log.args.channel === "string" ? log.args.channel : undefined;
          const name = typeof log.args.name === "string" ? log.args.name : undefined;
          if (!channel || !name || !isAddress(channel, { strict: false })) {
            continue;
          }

          const channelId = getAddress(channel) as HexAddress;
          const key = channelId.toLowerCase();
          if (!channelsByAddress.has(key)) {
            channelsByAddress.set(key, {
              blockNumber: log.blockNumber,
              channelId,
              channelName: name,
              logIndex: log.logIndex,
              transactionIndex: log.transactionIndex,
            });
          }
        }

        return [...channelsByAddress.values()].sort(compareLogs);
      } catch (error) {
        if (isChannelApiErrorException(error)) {
          throw error;
        }

        throwChannelApiError({
          code: "UPSTREAM_UNAVAILABLE",
          requestId,
          reason: {
            dependency: "access_controls.channel_registry",
            detail: error instanceof Error ? error.message : String(error),
          },
        });
      }
    });
  }

  private async readChannelListSummaries(
    channels: RegisteredChannel[],
    blockNumber: bigint,
    requestId: string,
  ): Promise<ChannelListSummary[]> {
    if (channels.length === 0) {
      return [];
    }

    if (!this.publicClient || !this.accessControlsAddress) {
      throwChannelApiError({
        code: "UPSTREAM_UNAVAILABLE",
        requestId,
        reason: { dependency: "access_controls", detail: "ETSAccessControls address is not configured" },
      });
    }

    const channelStateResults = (await this.publicClient.multicall({
      allowFailure: true,
      contracts: channels.flatMap((channel) => [
        {
          address: this.accessControlsAddress!,
          abi: ETSAccessControlsABI as Abi,
          functionName: "isChannelAndNotPaused",
          args: [channel.channelId],
          blockNumber,
        },
        {
          address: channel.channelId,
          abi: ETSChannelABI as Abi,
          functionName: "channelApiPolicy",
          args: [],
          blockNumber,
        },
      ]),
    })) as readonly ChannelApiMulticallResult<unknown>[];

    const channelStates = channels.map((channel, index) => {
      const baseIndex = index * 2;
      return {
        channel,
        isLive: getSuccessfulBoolean(channelStateResults[baseIndex]),
        policyPlugin: getSuccessfulAddress(channelStateResults[baseIndex + 1]),
      };
    });

    const policyContracts = channelStates.flatMap(({ channel, policyPlugin }) => {
      if (!policyPlugin) return [];
      return [
        {
          address: policyPlugin,
          abi: IChannelApiPolicyABI as Abi,
          functionName: "apiEnabled",
          args: [channel.channelId],
        },
        {
          address: policyPlugin,
          abi: IChannelApiPolicyABI as Abi,
          functionName: "isFundingModeEnabled",
          args: [channel.channelId, 1],
        },
        {
          address: policyPlugin,
          abi: IChannelApiPolicyABI as Abi,
          functionName: "isFundingModeEnabled",
          args: [channel.channelId, 2],
        },
        {
          address: policyPlugin,
          abi: IChannelApiPolicyABI as Abi,
          functionName: "isAttributionModeAccepted",
          args: [channel.channelId, 0],
        },
        {
          address: policyPlugin,
          abi: IChannelApiPolicyABI as Abi,
          functionName: "isAttributionModeAccepted",
          args: [channel.channelId, 1],
        },
        {
          address: policyPlugin,
          abi: IChannelApiPolicyABI as Abi,
          functionName: "isAttributionModeAccepted",
          args: [channel.channelId, 2],
        },
      ];
    });

    const policyResults =
      policyContracts.length > 0
        ? ((await this.publicClient.multicall({
            allowFailure: true,
            contracts: policyContracts,
          })) as readonly ChannelApiMulticallResult<unknown>[])
        : [];

    let policyResultOffset = 0;
    return channelStates.map(({ channel, isLive, policyPlugin }) => {
      const fundingModes: ChannelListFundingMode[] = [];
      const attribution: ChannelListAttributionMode[] = [];
      let apiEnabled = false;

      if (policyPlugin) {
        const [
          apiEnabledResult,
          routerEnabledResult,
          sponsoredEnabledResult,
          assertedAcceptedResult,
          delegatedAcceptedResult,
          selfAcceptedResult,
        ] = policyResults.slice(policyResultOffset, policyResultOffset + 6);
        policyResultOffset += 6;

        apiEnabled = isLive && getSuccessfulBoolean(apiEnabledResult);
        if (getSuccessfulBoolean(routerEnabledResult)) fundingModes.push("router");
        if (getSuccessfulBoolean(sponsoredEnabledResult)) fundingModes.push("sponsored");
        if (getSuccessfulBoolean(assertedAcceptedResult)) attribution.push("asserted");
        if (getSuccessfulBoolean(delegatedAcceptedResult)) attribution.push("delegated");
        if (getSuccessfulBoolean(selfAcceptedResult)) attribution.push("self");
      }

      return {
        channelId: channel.channelId,
        channelName: channel.channelName,
        apiEnabled,
        fundingModes,
        attribution,
        capabilities: `/channels/${encodeURIComponent(channel.channelName)}/capabilities`,
      };
    });
  }

  private async readCapabilities(
    resolved: ResolvedChannelRef,
    block: Block,
    requestId: string,
  ): Promise<ChannelCapabilities> {
    const blockNumber = block.number;
    if (blockNumber === null) {
      throwChannelApiError({
        code: "UPSTREAM_UNAVAILABLE",
        requestId,
        reason: { dependency: "rpc", detail: "Live block number is unavailable" },
      });
    }

    try {
      const policyPlugin = await this.getPolicyPluginAddress(resolved.channelId, blockNumber, requestId);
      this.ensurePolicyWatcher(policyPlugin);
      const policyInstalledAtBlock = await this.getChannelPolicyInstalledAtBlock(
        policyPlugin,
        resolved.channelId,
        blockNumber,
      );

      // Read at chain head, not a pinned historical block. Local Anvil forks
      // forward eth_call for historical blocks to the upstream RPC, which
      // doesn't know about contracts deployed only on the fork — every read
      // returns the type's default (false for bool, 0 for uint), making
      // capabilities appear all-disabled. Live capability reads should reflect
      // current chain state per the SPEC ("Safety-critical capability reads
      // come from live chain state."), so we omit blockNumber here. The
      // readBlockNumber reported in the response remains block.number for
      // operator visibility into how recent the read is.
      const capabilitySnapshot = (await this.publicClient!.multicall({
        allowFailure: true,
        contracts: [
          { address: policyPlugin, abi: IChannelApiPolicyABI, functionName: "apiEnabled", args: [resolved.channelId] },
          {
            address: policyPlugin,
            abi: IChannelApiPolicyABI,
            functionName: "isFundingModeEnabled",
            args: [resolved.channelId, 1],
          },
          {
            address: policyPlugin,
            abi: IChannelApiPolicyABI,
            functionName: "isFundingModeEnabled",
            args: [resolved.channelId, 2],
          },
          {
            address: policyPlugin,
            abi: IChannelApiPolicyABI,
            functionName: "isAttributionModeAccepted",
            args: [resolved.channelId, 0],
          },
          {
            address: policyPlugin,
            abi: IChannelApiPolicyABI,
            functionName: "isAttributionModeAccepted",
            args: [resolved.channelId, 1],
          },
          {
            address: policyPlugin,
            abi: IChannelApiPolicyABI,
            functionName: "isAttributionModeAccepted",
            args: [resolved.channelId, 2],
          },
          {
            address: policyPlugin,
            abi: IChannelApiPolicyABI,
            functionName: "policyRevision",
            args: [resolved.channelId],
          },
          {
            address: policyPlugin,
            abi: IChannelApiPolicyABI,
            functionName: "maxFeePerRequestWei",
            args: [resolved.channelId],
          },
          {
            address: policyPlugin,
            abi: IChannelApiPolicyABI,
            functionName: "spendCapPerWindowWei",
            args: [resolved.channelId],
          },
          {
            address: policyPlugin,
            abi: IChannelApiPolicyABI,
            functionName: "spentInCurrentWindow",
            args: [resolved.channelId],
          },
          {
            address: policyPlugin,
            abi: IChannelApiPolicyABI,
            functionName: "maxRecordsPerRequest",
            args: [resolved.channelId],
          },
          {
            address: policyPlugin,
            abi: IChannelApiPolicyABI,
            functionName: "maxTagsPerRecord",
            args: [resolved.channelId],
          },
          {
            address: policyPlugin,
            abi: IChannelApiPolicyABI,
            functionName: "maxTagsPerRequest",
            args: [resolved.channelId],
          },
        ] as const,
      })) as readonly [
        ChannelApiMulticallResult<boolean>,
        ChannelApiMulticallResult<boolean>,
        ChannelApiMulticallResult<boolean>,
        ChannelApiMulticallResult<boolean>,
        ChannelApiMulticallResult<boolean>,
        ChannelApiMulticallResult<boolean>,
        ChannelApiMulticallResult<bigint>,
        ChannelApiMulticallResult<bigint>,
        ChannelApiMulticallResult<readonly [bigint, bigint]>,
        ChannelApiMulticallResult<bigint>,
        ChannelApiMulticallResult<number | bigint>,
        ChannelApiMulticallResult<number | bigint>,
        ChannelApiMulticallResult<number | bigint>,
      ];

      const [
        apiEnabledResult,
        routerEnabledResult,
        sponsoredEnabledResult,
        assertedAcceptedResult,
        delegatedAcceptedResult,
        selfAcceptedResult,
        policyRevisionResult,
        maxFeePerRequestWeiResult,
        spendWindowResult,
        spentInWindowWeiResult,
        maxRecordsPerRequestResult,
        maxTagsPerRecordResult,
        maxTagsPerRequestResult,
      ] = capabilitySnapshot;
      const apiEnabled = this.requireCapabilityResult(apiEnabledResult, "apiEnabled", resolved.channelId, requestId);
      const routerEnabled = this.requireCapabilityResult(
        routerEnabledResult,
        "isFundingModeEnabled(router)",
        resolved.channelId,
        requestId,
      );
      const sponsoredEnabled = this.requireCapabilityResult(
        sponsoredEnabledResult,
        "isFundingModeEnabled(sponsored)",
        resolved.channelId,
        requestId,
      );
      const assertedAccepted = this.requireCapabilityResult(
        assertedAcceptedResult,
        "isAttributionModeAccepted(asserted)",
        resolved.channelId,
        requestId,
      );
      const delegatedAccepted = this.requireCapabilityResult(
        delegatedAcceptedResult,
        "isAttributionModeAccepted(delegated)",
        resolved.channelId,
        requestId,
      );
      const selfAccepted = this.requireCapabilityResult(
        selfAcceptedResult,
        "isAttributionModeAccepted(self)",
        resolved.channelId,
        requestId,
      );
      const policyRevision = this.requireCapabilityResult(
        policyRevisionResult,
        "policyRevision",
        resolved.channelId,
        requestId,
      );
      const maxFeePerRequestWei = this.requireCapabilityResult(
        maxFeePerRequestWeiResult,
        "maxFeePerRequestWei",
        resolved.channelId,
        requestId,
      );
      const [spendCapPerWindowWei, windowSec] = this.requireCapabilityResult(
        spendWindowResult,
        "spendCapPerWindowWei",
        resolved.channelId,
        requestId,
      );
      const spentInWindowWei = this.requireCapabilityResult(
        spentInWindowWeiResult,
        "spentInCurrentWindow",
        resolved.channelId,
        requestId,
      );
      const maxRecordsPerRequest = this.requireCapabilityResult(
        maxRecordsPerRequestResult,
        "maxRecordsPerRequest",
        resolved.channelId,
        requestId,
      );
      const maxTagsPerRecord = this.requireCapabilityResult(
        maxTagsPerRecordResult,
        "maxTagsPerRecord",
        resolved.channelId,
        requestId,
      );
      const maxTagsPerRequest = this.requireCapabilityResult(
        maxTagsPerRequestResult,
        "maxTagsPerRequest",
        resolved.channelId,
        requestId,
      );

      const [authorizedSignerCount, activeRouterSubmitterCount, channelEthBalanceWei, pluginVersion] =
        await Promise.all([
          this.countActiveAuthorizedSigners(policyPlugin, resolved.channelId, block, policyInstalledAtBlock),
          this.countActiveRouterSubmitters(policyPlugin, resolved.channelId, block, policyInstalledAtBlock),
          this.publicClient!.getBalance({ address: resolved.channelId, blockNumber }).then((value) => value.toString()),
          this.readPolicyPluginVersion(policyPlugin, blockNumber),
        ]);

      const accepted: AttributionMode[] = [];
      if (assertedAccepted) accepted.push("asserted");
      if (delegatedAccepted) accepted.push("delegated");
      if (selfAccepted) accepted.push("self");
      const testFaucet = getRouterTestFaucet(this.options.config, routerEnabled);

      return channelCapabilitiesSchema.parse({
        channelId: resolved.channelId,
        channelName: resolved.channelName,
        apiEnabled,
        policyRevision: policyRevision.toString(),
        fundingModes: {
          router: {
            enabled: routerEnabled,
            routerAddress: this.settlement.routerAddress,
            activeSubmitterCount: activeRouterSubmitterCount,
            usdc: this.settlement.usdc,
            chainId: this.settlement.chainId,
            ...(testFaucet ? { testFaucet } : {}),
          },
          sponsored: {
            enabled: sponsoredEnabled,
            authorizedSignerCount,
            channelEthBalanceWei,
          },
        },
        attribution: {
          accepted,
          provenanceTier: deriveProvenanceTier(accepted),
        },
        limits: {
          maxRecordsPerRequest: Number(maxRecordsPerRequest),
          maxTagsPerRecord: Number(maxTagsPerRecord),
          maxTagsPerRequest: Number(maxTagsPerRequest),
        },
        risk: {
          maxFeePerRequestWei: maxFeePerRequestWei.toString(),
          spendCapPerWindowWei: spendCapPerWindowWei.toString(),
          windowSec: Number(windowSec),
          spentInWindowWei: spentInWindowWei.toString(),
        },
        finality: {
          confirmationDepth: getConfirmationDepth(this.options.config),
        },
        onchain: {
          policyPlugin,
          pluginVersion,
          readBlockNumber: Number(block.number),
        },
      });
    } catch (error) {
      if (isChannelApiErrorException(error)) {
        throw error;
      }

      throwChannelApiError({
        code: "UPSTREAM_UNAVAILABLE",
        requestId,
        reason: {
          dependency: "channel_capabilities",
          detail: error instanceof Error ? error.message : String(error),
          channelId: resolved.channelId,
        },
      });
    }
  }

  private async getPolicyPluginAddress(
    channelId: HexAddress,
    blockNumber: bigint,
    requestId: string,
  ): Promise<HexAddress> {
    try {
      const policyPlugin = await this.publicClient!.readContract({
        address: channelId,
        abi: ETSChannelABI,
        functionName: "channelApiPolicy",
        args: [],
        blockNumber,
      });

      if (!policyPlugin || typeof policyPlugin !== "string" || policyPlugin.toLowerCase() === zeroAddress) {
        throw new Error("Channel policy plugin is not configured");
      }

      return getAddress(policyPlugin) as HexAddress;
    } catch (error) {
      throwChannelApiError({
        code: "UPSTREAM_UNAVAILABLE",
        requestId,
        reason: {
          dependency: "channel_api_policy",
          detail: error instanceof Error ? error.message : String(error),
          channelId,
        },
      });
    }
  }

  private requireCapabilityResult<T>(
    result: ChannelApiMulticallResult<T> | undefined,
    callName: string,
    channelId: HexAddress,
    requestId: string,
  ): T {
    if (result?.status === "success") {
      return result.result;
    }

    throwChannelApiError({
      code: "UPSTREAM_UNAVAILABLE",
      requestId,
      reason: {
        dependency: `channel_capabilities.${callName}`,
        detail:
          result && "error" in result
            ? result.error instanceof Error
              ? result.error.message
              : String(result.error)
            : "multicall result missing",
        channelId,
      },
    });
  }

  private async readPolicyPluginVersion(policyPlugin: HexAddress, blockNumber: bigint): Promise<string> {
    try {
      const version = await this.publicClient!.readContract({
        address: policyPlugin,
        abi: POLICY_VERSION_ABI,
        functionName: "VERSION",
        blockNumber,
      });

      return typeof version === "string" && version.length > 0 ? version : "unversioned";
    } catch (error) {
      // Plugins may legitimately omit the VERSION() getter (legacy or stripped
      // builds). Log at warn so an operator watching `pluginVersion: "unversioned"`
      // for an arbitrarily long stretch can distinguish "plugin lacks VERSION()"
      // from "RPC node went sideways". Provenance/policy-revision audits depend
      // on this field — silent fallback would hide a real outage.
      getChannelApiLogger().warn(
        { err: error, policyPlugin, blockNumber: blockNumber.toString() },
        "Channel API readPolicyPluginVersion failed — returning 'unversioned' (could be missing VERSION() on the plugin or upstream RPC outage)",
      );
      return "unversioned";
    }
  }

  private async getChannelPolicyInstalledAtBlock(
    policyPlugin: HexAddress,
    channelId: HexAddress,
    blockNumber: bigint,
  ): Promise<bigint> {
    const cacheKey = `${policyPlugin.toLowerCase()}:${channelId.toLowerCase()}`;
    const cached = this.policyInstalledAtBlockCache.get(cacheKey);
    if (cached !== undefined) {
      return cached;
    }

    const scanFromBlock = this.capabilitiesLogFromBlock <= blockNumber ? this.capabilitiesLogFromBlock : blockNumber;

    // The contracts package does not export deployment blocks for policy
    // plugins today. Use the per-channel install event as the exact lower
    // bound for signer/submitter scans under the current policy plugin.
    const logs = await this.getLogsBounded(
      {
        address: policyPlugin,
        event: CHANNEL_POLICY_INSTALLED_EVENT,
        args: { channel: channelId },
        fromBlock: scanFromBlock,
        toBlock: blockNumber,
      },
      { channelId, policyPlugin, query: "ChannelPolicyInstalled" },
    );

    const firstLog = [...logs].sort(compareLogs)[0];
    if (!firstLog) {
      getChannelApiLogger().warn(
        {
          channelId,
          policyPlugin,
          fromBlock: scanFromBlock.toString(),
          toBlock: blockNumber.toString(),
        },
        "Channel API could not find ChannelPolicyInstalled for the current policy plugin — falling back to configured log floor for signer/submitter scans",
      );
      this.policyInstalledAtBlockCache.set(cacheKey, scanFromBlock);
      return scanFromBlock;
    }

    const installedAtBlock =
      toBigInt((firstLog.args as { blockNumber?: bigint | number | string | null | undefined }).blockNumber) ??
      toBigInt(firstLog.blockNumber) ??
      0n;
    this.policyInstalledAtBlockCache.set(cacheKey, installedAtBlock);
    return installedAtBlock;
  }

  private async getLogsBounded(parameters: ChannelApiLogQuery, context: LogQueryContext): Promise<ChannelApiLogResult> {
    return await this.queryLogsInChunks(
      {
        ...parameters,
      },
      context,
      this.capabilitiesLogChunkBlocks,
    );
  }

  private async queryLogsInChunks(
    parameters: ChannelApiLogQuery,
    context: LogQueryContext,
    windowBlocks: bigint,
  ): Promise<ChannelApiLogResult> {
    const { fromBlock, toBlock } = parameters;
    const logs: ChannelApiLogResult = [];
    let cursor = fromBlock;
    while (cursor <= toBlock) {
      const chunkEnd = cursor + windowBlocks - 1n < toBlock ? cursor + windowBlocks - 1n : toBlock;

      try {
        const chunkLogs = (await this.publicClient!.getLogs({
          ...parameters,
          fromBlock: cursor,
          toBlock: chunkEnd,
        } as any)) as unknown as ChannelApiLogResult;
        logs.push(...chunkLogs);
      } catch (error) {
        if (!isBlockRangeTooLargeError(error) || windowBlocks <= 1n) {
          throw error;
        }

        const retryWindowBlocks = windowBlocks === 2n ? 1n : windowBlocks / 2n;
        getChannelApiLogger().warn(
          {
            err: error,
            channelId: context.channelId,
            policyPlugin: context.policyPlugin,
            query: context.query,
            fromBlock: cursor.toString(),
            toBlock: chunkEnd.toString(),
            attemptedWindowBlocks: windowBlocks.toString(),
            retryWindowBlocks: retryWindowBlocks.toString(),
          },
          "Channel API getLogs rejected block range — retrying with smaller chunks",
        );

        const chunkLogs = await this.queryLogsInChunks(
          {
            ...parameters,
            fromBlock: cursor,
            toBlock: chunkEnd,
          },
          context,
          retryWindowBlocks,
        );
        logs.push(...chunkLogs);
      }

      cursor = chunkEnd + 1n;
    }

    return logs;
  }

  private async countActiveAuthorizedSigners(
    policyPlugin: HexAddress,
    channelId: HexAddress,
    block: Block,
    policyInstalledAtBlock: bigint,
  ): Promise<number> {
    const blockNumber = block.number;
    if (blockNumber === null) {
      throw new Error("Live block number is unavailable");
    }

    const [addedLogs, removedLogs] = await Promise.all([
      this.getLogsBounded(
        {
          address: policyPlugin,
          event: SIGNER_ADDED_EVENT,
          args: { channel: channelId },
          fromBlock: policyInstalledAtBlock,
          toBlock: blockNumber,
        },
        { channelId, policyPlugin, query: "SignerAdded" },
      ),
      this.getLogsBounded(
        {
          address: policyPlugin,
          event: SIGNER_REMOVED_EVENT,
          args: { channel: channelId },
          fromBlock: policyInstalledAtBlock,
          toBlock: blockNumber,
        },
        { channelId, policyPlugin, query: "SignerRemoved" },
      ),
    ]);

    const signers = new Map<string, bigint>();
    const orderedLogs = [...addedLogs, ...removedLogs].sort(compareLogs);
    for (const log of orderedLogs) {
      if (!log.args.signer) continue;

      const signer = log.args.signer.toLowerCase();
      if (log.eventName === "SignerAdded") {
        signers.set(signer, BigInt(log.args.validUntil ?? 0n));
        continue;
      }

      signers.delete(signer);
    }

    return [...signers.values()].filter((validUntil) => validUntil >= block.timestamp).length;
  }

  private async countActiveRouterSubmitters(
    policyPlugin: HexAddress,
    channelId: HexAddress,
    block: Block,
    policyInstalledAtBlock: bigint,
  ): Promise<number> {
    const blockNumber = block.number;
    if (blockNumber === null) {
      throw new Error("Live block number is unavailable");
    }

    const [addedLogs, removedLogs, disabledLogs] = await Promise.all([
      this.getLogsBounded(
        {
          address: policyPlugin,
          event: ROUTER_SUBMITTER_ADDED_EVENT,
          args: { channel: channelId },
          fromBlock: policyInstalledAtBlock,
          toBlock: blockNumber,
        },
        { channelId, policyPlugin, query: "RouterSubmitterAdded" },
      ),
      this.getLogsBounded(
        {
          address: policyPlugin,
          event: ROUTER_SUBMITTER_REMOVED_EVENT,
          args: { channel: channelId },
          fromBlock: policyInstalledAtBlock,
          toBlock: blockNumber,
        },
        { channelId, policyPlugin, query: "RouterSubmitterRemoved" },
      ),
      this.getLogsBounded(
        {
          address: policyPlugin,
          event: ROUTER_SUBMITTER_EMERGENCY_DISABLED_EVENT,
          args: { channel: channelId },
          fromBlock: policyInstalledAtBlock,
          toBlock: blockNumber,
        },
        { channelId, policyPlugin, query: "RouterSubmitterDisabledByEmergency" },
      ),
    ]);

    const submitters = new Map<string, { disabled: boolean; validUntil: bigint }>();
    const orderedLogs = [...addedLogs, ...disabledLogs, ...removedLogs].sort(compareLogs);
    for (const log of orderedLogs) {
      if (!log.args.submitter) continue;

      const submitter = log.args.submitter.toLowerCase();
      if (log.eventName === "RouterSubmitterAdded") {
        submitters.set(submitter, {
          disabled: false,
          validUntil: BigInt(log.args.validUntil ?? 0n),
        });
        continue;
      }

      if (log.eventName === "RouterSubmitterDisabledByEmergency") {
        const entry = submitters.get(submitter);
        if (entry) entry.disabled = true;
        continue;
      }

      submitters.delete(submitter);
    }

    return [...submitters.values()].filter((entry) => !entry.disabled && entry.validUntil >= block.timestamp).length;
  }

  private ensurePolicyWatcher(policyPlugin: HexAddress): void {
    if (!this.publicClient || this.policyWatchers.has(policyPlugin)) {
      return;
    }

    const unwatch = this.publicClient.watchContractEvent({
      address: policyPlugin,
      abi: [POLICY_REVISION_BUMPED_EVENT],
      eventName: "PolicyRevisionBumped",
      onLogs: (logs) => {
        for (const log of logs) {
          const channel = log.args.channel;
          if (typeof channel === "string") {
            this.invalidateChannel(getAddress(channel) as HexAddress);
          }
        }
      },
      onError: (error) => {
        // Filter expiry / RPC outage / poll backoff: surface loudly and drop
        // the watcher from the cache so the next ensurePolicyWatcher call
        // re-creates it. Without this, the cache would silently serve stale
        // capabilities for the policyPlugin until the cache TTL elapsed (or
        // forever, if the plugin's policyRevision never bumped via direct
        // read), which is a correctness bug masquerading as a logging gap.
        getChannelApiLogger().warn(
          { err: error, policyPlugin },
          "Channel API watchContractEvent failed for PolicyRevisionBumped — dropping watcher so next request re-creates it (capabilities may be stale up to next reader)",
        );
        const existing = this.policyWatchers.get(policyPlugin);
        if (existing) {
          try {
            existing();
          } catch {
            /* unwatch may itself fail if filter already gone; ignore */
          }
          this.policyWatchers.delete(policyPlugin);
        }
      },
      poll: true,
    });

    this.policyWatchers.set(policyPlugin, unwatch);
  }
}
