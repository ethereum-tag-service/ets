import { ETSAccessControlsABI, ETSChannelABI, IChannelApiPolicyABI } from "@ethereum-tag-service/contracts/abis";
import { getContractAddresses } from "@ethereum-tag-service/contracts/deployments";
import type { Logger } from "pino";
import {
  http,
  BaseError,
  HttpRequestError,
  type PublicClient,
  RpcRequestError,
  SocketClosedError,
  TimeoutError,
  createPublicClient,
  getAddress,
  isAddress,
  parseAbiItem,
  zeroAddress,
} from "viem";
import { base, baseSepolia } from "viem/chains";
import type { ChannelApiConfig } from "../../config/index.js";
import { getChannelApiLogger } from "../../logging/logger.js";
import {
  recordChannelApiBalancePollerFailure,
  setChannelApiChannelBalance,
  setChannelApiSubmitterBalance,
} from "../../observability/metrics.js";
import { createSubmitterSigner } from "../../signers/factory.js";
import type { SubmitterSigner } from "../../signers/types.js";
import {
  type BalancePollerTier,
  allBalancePollerTiers,
  recordChannelApiBalancePollerProgrammerError,
  recordChannelApiBalancePollerSkipped,
  setChannelApiBalancePollerTierStale,
} from "./metrics.js";

const CHANNEL_ADDED_EVENT = parseAbiItem(
  "event ChannelAdded(address indexed channel, string name, address indexed owner, address indexed creator)",
);
const DEFAULT_POLL_INTERVAL_MS = 60_000;

type HexAddress = `0x${string}`;
type BalancePollerPublicClient = Pick<PublicClient, "getBalance" | "getBlockNumber" | "getLogs" | "readContract">;

interface ChannelAddedLog {
  args: {
    channel?: string;
  };
}

interface ChannelBalanceSnapshot {
  balanceWei: bigint;
  channelId: HexAddress;
  spendCapPerWindowWei: bigint;
  spentInCurrentWindowWei: bigint;
}

interface ChannelLogQuery {
  address: HexAddress;
  event: unknown;
  fromBlock: bigint;
  toBlock: bigint;
}

export interface ChannelApiBalancePollerResult {
  channelsObserved: number;
  failures: number;
  programmerErrors?: number;
  submittersObserved: number;
  tiersObserved: BalancePollerTier[];
}

export interface ChannelApiBalancePollerService {
  start(): Promise<void>;
  close(): Promise<void>;
  runOnce(): Promise<ChannelApiBalancePollerResult>;
}

export interface ChannelApiBalancePollerServiceOptions {
  config: ChannelApiConfig;
  accessControlsAddress?: HexAddress;
  logger?: Logger;
  pollIntervalMs?: number;
  publicClient?: BalancePollerPublicClient;
  submitterSigner?: Pick<SubmitterSigner, "getAddress">;
  submitterSignerFactory?: (config: ChannelApiConfig) => Pick<SubmitterSigner, "getAddress">;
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

function normalizeOptionalAddress(value: string | undefined): HexAddress | undefined {
  if (!value) return undefined;
  return isAddress(value, { strict: false }) ? (getAddress(value) as HexAddress) : undefined;
}

function getDefaultAccessControlsAddress(config: ChannelApiConfig): HexAddress | undefined {
  const deploymentKey = normalizeEnvironment(config.runtime.environment, config.blockchain.chainId);
  const addresses = getContractAddresses(deploymentKey) ?? getContractAddresses("baseSepolia");
  return (
    normalizeOptionalAddress(process.env.CHANNEL_API_ACCESS_CONTROLS_ADDRESS) ??
    normalizeOptionalAddress(addresses?.accessControls)
  );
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

function emptyPollerResult(): ChannelApiBalancePollerResult {
  return {
    channelsObserved: 0,
    failures: 0,
    programmerErrors: 0,
    submittersObserved: 0,
    tiersObserved: [],
  };
}

function hasErrorCause(error: unknown, predicate: (candidate: unknown) => boolean, seen = new Set<object>()): boolean {
  if (predicate(error)) {
    return true;
  }
  if (typeof error !== "object" || error === null) {
    return false;
  }
  if (seen.has(error)) {
    return false;
  }
  seen.add(error);

  const cause = (error as Record<string, unknown>).cause;
  return cause ? hasErrorCause(cause, predicate, seen) : false;
}

function isRpcUnavailableError(error: unknown): boolean {
  return hasErrorCause(
    error,
    (candidate) =>
      candidate instanceof BaseError ||
      candidate instanceof TimeoutError ||
      candidate instanceof HttpRequestError ||
      candidate instanceof RpcRequestError ||
      candidate instanceof SocketClosedError,
  );
}

function computeTierBalances(
  snapshots: readonly ChannelBalanceSnapshot[],
): Array<{ tier: BalancePollerTier; balanceWei: bigint }> {
  const ordered = [...snapshots].sort((left, right) => {
    if (left.spendCapPerWindowWei === right.spendCapPerWindowWei) {
      return left.channelId.localeCompare(right.channelId);
    }
    return left.spendCapPerWindowWei > right.spendCapPerWindowWei ? -1 : 1;
  });

  const top10 = ordered.slice(0, 10);
  const remainder = ordered.slice(10);
  const active = remainder.filter((snapshot) => snapshot.spentInCurrentWindowWei > 0n);
  const other = remainder.filter((snapshot) => snapshot.spentInCurrentWindowWei === 0n);

  return (
    [
      { tier: "top10" as const, snapshots: top10 },
      { tier: "active" as const, snapshots: active },
      { tier: "other" as const, snapshots: other },
    ] satisfies Array<{ tier: BalancePollerTier; snapshots: ChannelBalanceSnapshot[] }>
  )
    .filter((entry) => entry.snapshots.length > 0)
    .map((entry) => ({
      tier: entry.tier,
      balanceWei: entry.snapshots.reduce(
        (lowest, snapshot) => (snapshot.balanceWei < lowest ? snapshot.balanceWei : lowest),
        entry.snapshots[0]!.balanceWei,
      ),
    }));
}

export class DefaultChannelApiBalancePollerService implements ChannelApiBalancePollerService {
  private readonly accessControlsAddress?: HexAddress;
  private readonly enabled: boolean;
  private readonly logger: Logger;
  private readonly logChunkBlocks: bigint;
  private readonly pollIntervalMs: number;
  private readonly publicClient?: BalancePollerPublicClient;
  private readonly submitterSignerFactory: (config: ChannelApiConfig) => Pick<SubmitterSigner, "getAddress">;
  private readonly channelIds = new Set<HexAddress>();
  private closed = false;
  private intervalHandle?: NodeJS.Timeout;
  private runPromise?: Promise<ChannelApiBalancePollerResult>;
  private scannedThroughBlock?: bigint;
  private startPromise?: Promise<void>;
  private submitterSigner?: Pick<SubmitterSigner, "getAddress">;

  constructor(private readonly options: ChannelApiBalancePollerServiceOptions) {
    this.enabled = options.config.features.enabled;
    this.logger = (options.logger ?? getChannelApiLogger()).child({ component: "balance-poller" });
    this.pollIntervalMs = Math.max(1_000, options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS);
    this.logChunkBlocks = BigInt(Math.max(1, options.config.thresholds.capabilitiesLogChunkBlocks));
    this.publicClient =
      this.enabled && (options.publicClient ?? options.config.blockchain.rpcUrl)
        ? (options.publicClient ??
          createPublicClient({
            // Bind chain so viem knows multicall3 / contract config for the target chain.
            // Mirrors capabilities.ts; absence broke tag.submit + tx-plan.create with
            // "client chain not configured. multicallAddress is required."
            chain: options.config.blockchain.chainId === 8453 ? base : baseSepolia,
            transport: http(options.config.blockchain.rpcUrl!, {
              timeout: options.config.thresholds.readyzMaxRpcLatencyMs,
            }),
          }))
        : undefined;
    this.submitterSigner = options.submitterSigner;
    this.submitterSignerFactory = options.submitterSignerFactory ?? ((config) => createSubmitterSigner(config));
    this.accessControlsAddress =
      normalizeOptionalAddress(options.accessControlsAddress) ?? getDefaultAccessControlsAddress(options.config);
  }

  async start(): Promise<void> {
    if (this.intervalHandle || this.startPromise || !this.enabled || !this.publicClient) {
      return await this.startPromise;
    }

    this.closed = false;
    this.startPromise = (async () => {
      await this.runOnce();
      if (this.closed) {
        return;
      }

      this.intervalHandle = setInterval(() => {
        void this.runOnce();
      }, this.pollIntervalMs);
      this.intervalHandle.unref?.();
    })().finally(() => {
      this.startPromise = undefined;
    });

    await this.startPromise;
  }

  async close(): Promise<void> {
    this.closed = true;
    if (this.intervalHandle) {
      clearInterval(this.intervalHandle);
      this.intervalHandle = undefined;
    }

    await this.startPromise?.catch((error) => {
      this.logger.warn(
        { err: error, route: "balance-poller.close" },
        "Channel API balance poller start failed during close",
      );
    });
    await this.runPromise?.catch((error) => {
      this.logger.warn(
        { err: error, route: "balance-poller.close" },
        "Channel API balance poller sweep failed during close",
      );
    });
  }

  async runOnce(): Promise<ChannelApiBalancePollerResult> {
    if (!this.enabled || !this.publicClient) {
      return emptyPollerResult();
    }
    if (this.runPromise) {
      return await this.runPromise;
    }

    this.runPromise = this.pollBalances();
    try {
      return await this.runPromise;
    } finally {
      this.runPromise = undefined;
    }
  }

  private async pollBalances(): Promise<ChannelApiBalancePollerResult> {
    const result = emptyPollerResult();
    result.submittersObserved += await this.pollSubmitterBalance(result);

    if (!this.accessControlsAddress) {
      this.recordSkippedFailure(
        result,
        "missing_access_controls",
        "Channel API balance poller skipped channel sweep because access controls address is missing",
      );
      this.setAllTierStaleness(true);
      return result;
    }

    try {
      const currentBlock = await this.publicClient!.getBlockNumber();
      await this.refreshChannelInventory(currentBlock, result);

      const snapshots = (
        await Promise.all(
          [...this.channelIds].map((channelId) => this.readChannelSnapshot(channelId, currentBlock, result)),
        )
      ).filter((snapshot): snapshot is ChannelBalanceSnapshot => snapshot !== undefined);

      result.channelsObserved = snapshots.length;
      for (const { tier, balanceWei } of computeTierBalances(snapshots)) {
        setChannelApiChannelBalance(tier, balanceWei);
        result.tiersObserved.push(tier);
      }
      this.setAllTierStaleness(false);
    } catch (error) {
      this.recordSweepFailure(result, error);
      this.setAllTierStaleness(true);
    }

    return result;
  }

  private async pollSubmitterBalance(result: ChannelApiBalancePollerResult): Promise<number> {
    const submitterSigner = this.resolveSubmitterSigner(result);
    if (!submitterSigner) {
      return 0;
    }

    try {
      const address = await submitterSigner.getAddress();
      const balanceWei = await this.publicClient!.getBalance({ address });
      setChannelApiSubmitterBalance(address, balanceWei);
      return 1;
    } catch (error) {
      this.recordFailure(result, "Channel API balance poller submitter read failed", error);
      return 0;
    }
  }

  private resolveSubmitterSigner(
    result: ChannelApiBalancePollerResult,
  ): Pick<SubmitterSigner, "getAddress"> | undefined {
    if (this.submitterSigner) {
      return this.submitterSigner;
    }

    try {
      this.submitterSigner = this.submitterSignerFactory(this.options.config);
      return this.submitterSigner;
    } catch (error) {
      this.recordSkippedFailure(
        result,
        "submitter_signer_unavailable",
        "Channel API balance poller skipped submitter balance polling because signer construction failed",
        error,
        { route: "balance-poller.submitter" },
      );
      return undefined;
    }
  }

  private async refreshChannelInventory(currentBlock: bigint, result: ChannelApiBalancePollerResult): Promise<void> {
    const fromBlock = this.scannedThroughBlock === undefined ? 0n : this.scannedThroughBlock + 1n;
    if (fromBlock > currentBlock) {
      return;
    }

    try {
      const logs = await this.queryLogsInChunks(
        {
          address: this.accessControlsAddress!,
          event: CHANNEL_ADDED_EVENT,
          fromBlock,
          toBlock: currentBlock,
        },
        this.logChunkBlocks,
      );

      for (const log of logs) {
        if (typeof log.args.channel === "string" && isAddress(log.args.channel, { strict: false })) {
          this.channelIds.add(getAddress(log.args.channel) as HexAddress);
        }
      }

      this.scannedThroughBlock = currentBlock;
    } catch (error) {
      this.recordFailure(result, "Channel API balance poller channel discovery failed", error);
    }
  }

  private async readChannelSnapshot(
    channelId: HexAddress,
    blockNumber: bigint,
    result: ChannelApiBalancePollerResult,
  ): Promise<ChannelBalanceSnapshot | undefined> {
    try {
      const policyPlugin = await this.publicClient!.readContract({
        address: channelId,
        abi: ETSChannelABI,
        functionName: "channelApiPolicy",
        blockNumber,
      });

      if (!policyPlugin || typeof policyPlugin !== "string" || policyPlugin.toLowerCase() === zeroAddress) {
        return undefined;
      }

      const normalizedPolicyPlugin = getAddress(policyPlugin) as HexAddress;
      const [apiEnabled, spendWindow, spentInCurrentWindowWei, balanceWei] = await Promise.all([
        this.publicClient!.readContract({
          address: normalizedPolicyPlugin,
          abi: IChannelApiPolicyABI,
          functionName: "apiEnabled",
          args: [channelId],
          blockNumber,
        }),
        this.publicClient!.readContract({
          address: normalizedPolicyPlugin,
          abi: IChannelApiPolicyABI,
          functionName: "spendCapPerWindowWei",
          args: [channelId],
          blockNumber,
        }),
        this.publicClient!.readContract({
          address: normalizedPolicyPlugin,
          abi: IChannelApiPolicyABI,
          functionName: "spentInCurrentWindow",
          args: [channelId],
          blockNumber,
        }),
        this.publicClient!.getBalance({ address: channelId, blockNumber }),
      ]);

      if (apiEnabled !== true) {
        return undefined;
      }

      const [spendCapPerWindowWei] = spendWindow as readonly [bigint, bigint];
      return {
        balanceWei,
        channelId,
        spendCapPerWindowWei,
        spentInCurrentWindowWei: BigInt(spentInCurrentWindowWei as bigint),
      };
    } catch (error) {
      this.recordFailure(result, "Channel API balance poller channel read failed", error, { channelId });
      return undefined;
    }
  }

  private async queryLogsInChunks(query: ChannelLogQuery, windowBlocks: bigint): Promise<ChannelAddedLog[]> {
    const logs: ChannelAddedLog[] = [];
    let cursor = query.fromBlock;

    while (cursor <= query.toBlock) {
      const chunkEnd = cursor + windowBlocks - 1n < query.toBlock ? cursor + windowBlocks - 1n : query.toBlock;
      try {
        const chunkLogs = (await this.publicClient!.getLogs({
          ...query,
          fromBlock: cursor,
          toBlock: chunkEnd,
        } as never)) as unknown as ChannelAddedLog[];
        logs.push(...chunkLogs);
      } catch (error) {
        if (!isBlockRangeTooLargeError(error) || windowBlocks <= 1n) {
          throw error;
        }

        const retryWindowBlocks = windowBlocks === 2n ? 1n : windowBlocks / 2n;
        this.logger.warn(
          {
            attemptedWindowBlocks: windowBlocks.toString(),
            err: error,
            fromBlock: cursor.toString(),
            retryWindowBlocks: retryWindowBlocks.toString(),
            toBlock: chunkEnd.toString(),
          },
          "Channel API balance poller getLogs rejected block range — retrying with smaller chunks",
        );
        logs.push(
          ...(await this.queryLogsInChunks(
            {
              ...query,
              fromBlock: cursor,
              toBlock: chunkEnd,
            },
            retryWindowBlocks,
          )),
        );
      }

      cursor = chunkEnd + 1n;
    }

    return logs;
  }

  private recordFailure(
    result: ChannelApiBalancePollerResult,
    message: string,
    error: unknown,
    context: Record<string, unknown> = {},
  ): void {
    result.failures += 1;
    recordChannelApiBalancePollerFailure();
    this.logger.warn({ ...context, err: error }, message);
  }

  private recordSkippedFailure(
    result: ChannelApiBalancePollerResult,
    reason: "missing_access_controls" | "submitter_signer_unavailable",
    message: string,
    error?: unknown,
    context: Record<string, unknown> = {},
  ): void {
    result.failures += 1;
    recordChannelApiBalancePollerFailure();
    recordChannelApiBalancePollerSkipped(reason);
    this.logger.warn(error ? { ...context, err: error } : context, message);
  }

  private recordSweepFailure(result: ChannelApiBalancePollerResult, error: unknown): void {
    if (isRpcUnavailableError(error)) {
      this.recordFailure(result, "Channel API balance poller channel sweep failed", error, {
        route: "balance-poller.poll",
      });
      return;
    }

    result.failures += 1;
    result.programmerErrors = (result.programmerErrors ?? 0) + 1;
    recordChannelApiBalancePollerFailure();
    recordChannelApiBalancePollerProgrammerError();
    this.logger.error(
      { err: error, route: "balance-poller.poll" },
      "Channel API balance poller channel sweep encountered an unexpected programmer error",
    );
  }

  private setAllTierStaleness(stale: boolean): void {
    for (const tier of allBalancePollerTiers) {
      setChannelApiBalancePollerTierStale(tier, stale);
    }
  }
}
