import {
  MAX_TAGGING_INPUTS_PER_TX,
  MAX_TARGET_DATA_BYTES_PER_TX,
  hashExtendedTagExecutionPayload,
  targetDataByteLength,
  toAuthorizedTagRequestTypedData,
  validateTargetDataBatch,
  validateTargetDataEnvelope,
  validateTargetMetadataV0Bytes,
} from "@ethereum-tag-service/channel-api-types";
import type {
  AuthorizedTagRequest,
  ChannelApiError,
  HexAddress,
  OperationResponse,
  TagExecutionInput,
  TagExecutionPayload,
  TagRequestBody,
  TagResponse,
  TargetDataViolation,
} from "@ethereum-tag-service/channel-api-types";

import {
  type BatchInfo,
  type BatchResult,
  ChannelApiSubmitError,
  type FetchLike,
  type FetchResponseLike,
  type SignAuthorizedTagRequest,
  type TagBatcher,
  type TagBatcherOptions,
  TargetDataViolationError,
} from "./types.js";

interface PendingRecord {
  tagger: HexAddress;
  input: TagExecutionInput;
  resolve: (result: BatchResult) => void;
  reject: (error: Error) => void;
}

interface TaggerQueue {
  records: PendingRecord[];
  /** Summed target-data bytes of the queued records (spec §9 aggregate cap). */
  targetDataBytes: number;
  timer: ReturnType<typeof setTimeout> | null;
}

interface ResolvedOptions {
  channelApiUrl: string;
  channelRef: string;
  channelAddress: HexAddress;
  chainId: number;
  attributionModeClaim: TagBatcherOptions["attributionModeClaim"];
  maxTotalFeeWei: string;
  getPolicyRevision: () => Promise<string> | string;
  signRequest: SignAuthorizedTagRequest;
  delegation: TagBatcherOptions["delegation"];
  delegationSignature: TagBatcherOptions["delegationSignature"];
  fetch: FetchLike;
  windowMs: number;
  maxRecordsPerBatch: number;
  deadlineSeconds: number;
  generateIdempotencyKey: () => string;
  generateClientRequestId: () => string;
  onBatchSubmitted: TagBatcherOptions["onBatchSubmitted"];
  onBatchError: TagBatcherOptions["onBatchError"];
}

const DEFAULT_WINDOW_MS = 250;
const DEFAULT_MAX_RECORDS = 10;
const DEFAULT_DEADLINE_SECONDS = 300;
const EMPTY_SIGNATURE = "0x" as const;

function resolveOptions(options: TagBatcherOptions): ResolvedOptions {
  if (options.windowMs !== undefined && options.windowMs < 0) {
    throw new RangeError("windowMs must be >= 0");
  }
  if (options.maxRecordsPerBatch !== undefined && options.maxRecordsPerBatch < 1) {
    throw new RangeError("maxRecordsPerBatch must be >= 1");
  }
  if (options.maxRecordsPerBatch !== undefined && options.maxRecordsPerBatch > MAX_TAGGING_INPUTS_PER_TX) {
    // Consensus cap (spec §9): more than 10 inputs per transaction reverts
    // with TooManyTaggingInputs, so a larger batch can never land.
    throw new RangeError(`maxRecordsPerBatch must be <= ${MAX_TAGGING_INPUTS_PER_TX}`);
  }
  if (options.deadlineSeconds !== undefined && options.deadlineSeconds < 1) {
    throw new RangeError("deadlineSeconds must be >= 1");
  }

  const fetchImpl = options.fetch ?? (globalThis.fetch as unknown as FetchLike | undefined);
  if (!fetchImpl) {
    throw new Error("createTagBatcher: no fetch available — pass options.fetch explicitly");
  }

  const generateUuid = (): string => {
    const cryptoObj = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
    if (cryptoObj?.randomUUID) return cryptoObj.randomUUID();
    throw new Error(
      "createTagBatcher: no crypto.randomUUID available — pass generateIdempotencyKey and generateClientRequestId explicitly",
    );
  };

  return {
    channelApiUrl: options.channelApiUrl.replace(/\/+$/, ""),
    channelRef: options.channelRef,
    channelAddress: options.channelAddress,
    chainId: options.chainId,
    attributionModeClaim: options.attributionModeClaim,
    maxTotalFeeWei: options.maxTotalFeeWei,
    getPolicyRevision: options.getPolicyRevision,
    signRequest: options.signRequest,
    delegation: options.delegation,
    delegationSignature: options.delegationSignature,
    fetch: fetchImpl,
    windowMs: options.windowMs ?? DEFAULT_WINDOW_MS,
    maxRecordsPerBatch: options.maxRecordsPerBatch ?? DEFAULT_MAX_RECORDS,
    deadlineSeconds: options.deadlineSeconds ?? DEFAULT_DEADLINE_SECONDS,
    generateIdempotencyKey: options.generateIdempotencyKey ?? generateUuid,
    generateClientRequestId: options.generateClientRequestId ?? generateUuid,
    onBatchSubmitted: options.onBatchSubmitted,
    onBatchError: options.onBatchError,
  };
}

function normalizeTaggerKey(tagger: HexAddress): string {
  return tagger.toLowerCase();
}

function safeInvoke<T extends (...args: never[]) => unknown>(hook: T | undefined, ...args: Parameters<T>): void {
  if (!hook) return;
  try {
    (hook as (...a: Parameters<T>) => unknown)(...args);
  } catch {
    // Hooks must never break the batcher; intentionally swallow.
  }
}

function parseBatchResult(statusCode: number, body: unknown): BatchResult {
  if (statusCode === 202) {
    return { status: "operation", statusCode, response: body as OperationResponse };
  }
  return { status: "ok", statusCode, response: body as TagResponse };
}

/**
 * Per-tagger streaming batcher for the Channel API. Records are coalesced into
 * one `TagExecutionPayload.inputs[]` envelope per tagger and submitted with a
 * single `AuthorizedTagRequest` signature.
 */
export function createTagBatcher(options: TagBatcherOptions): TagBatcher {
  const cfg = resolveOptions(options);
  const queues = new Map<string, TaggerQueue>();
  const inflight = new Set<Promise<void>>();
  let closed = false;

  function getOrCreateQueue(key: string): TaggerQueue {
    let queue = queues.get(key);
    if (!queue) {
      queue = { records: [], targetDataBytes: 0, timer: null };
      queues.set(key, queue);
    }
    return queue;
  }

  function clearTimerIfAny(queue: TaggerQueue): void {
    if (queue.timer) {
      clearTimeout(queue.timer);
      queue.timer = null;
    }
  }

  function drainQueue(key: string): PendingRecord[] {
    const queue = queues.get(key);
    if (!queue || queue.records.length === 0) return [];
    clearTimerIfAny(queue);
    const drained = queue.records;
    queue.records = [];
    queue.targetDataBytes = 0;
    return drained;
  }

  function scheduleSubmission(key: string): void {
    const records = drainQueue(key);
    if (records.length === 0) return;
    const submission = submitBatch(records);
    inflight.add(submission);
    submission.finally(() => {
      inflight.delete(submission);
    });
  }

  async function submitBatch(records: PendingRecord[]): Promise<void> {
    const tagger = records[0].tagger;
    const payload: TagExecutionPayload = { inputs: records.map((r) => r.input) };
    const totalTags = payload.inputs.reduce((sum, input) => sum + input.tagStrings.length, 0);

    let info: BatchInfo | null = null;

    try {
      // Final pre-signing guard over the whole batch (spec §9). Individual
      // envelopes were validated at add(), so this can only trip on a bug in
      // the batching logic — never silently truncate or repair.
      const violations = validateTargetDataBatch(
        payload.inputs.map(({ targetDataVersion, targetData }) => ({ targetDataVersion, targetData })),
      );
      if (violations.length > 0) {
        throw new TargetDataViolationError(violations);
      }

      const inputsHash = hashExtendedTagExecutionPayload(payload);
      const policyRevision = await Promise.resolve(cfg.getPolicyRevision());
      const deadline = Math.floor(Date.now() / 1000) + cfg.deadlineSeconds;
      const clientRequestId = cfg.generateClientRequestId();

      const authorizedRequest: AuthorizedTagRequest = {
        requestVersion: 1,
        channel: cfg.channelAddress,
        action: 0,
        attributionModeClaim: cfg.attributionModeClaim,
        tagger,
        inputsHash,
        maxTotalFeeWei: cfg.maxTotalFeeWei,
        deadline,
        chainId: cfg.chainId,
        clientRequestId,
        policyRevision,
      };

      const typedData = toAuthorizedTagRequestTypedData(authorizedRequest);
      const requestSignature = await cfg.signRequest(typedData);

      const body: TagRequestBody = {
        request: authorizedRequest,
        payload,
        auth: {
          requestSignature: requestSignature || EMPTY_SIGNATURE,
          ...(cfg.delegation ? { delegation: cfg.delegation } : {}),
          ...(cfg.delegationSignature ? { delegationSignature: cfg.delegationSignature } : {}),
        },
      };

      const idempotencyKey = cfg.generateIdempotencyKey();
      info = {
        tagger,
        recordCount: records.length,
        totalTags,
        request: authorizedRequest,
        idempotencyKey,
      };

      const url = `${cfg.channelApiUrl}/channels/${cfg.channelRef}/tag`;
      const response = await cfg.fetch(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-idempotency-key": idempotencyKey,
        },
        body: JSON.stringify(body),
      });

      const parsed = await safeReadJson(response);

      if (!response.ok && response.status !== 202) {
        const apiError = isChannelApiError(parsed) ? parsed : undefined;
        const message = apiError?.message ?? `Channel API rejected tag submission (HTTP ${response.status})`;
        const error = new ChannelApiSubmitError(message, response.status, apiError);
        rejectAll(records, error);
        safeInvoke(cfg.onBatchError, info, error);
        return;
      }

      const result = parseBatchResult(response.status, parsed);
      resolveAll(records, result);
      safeInvoke(cfg.onBatchSubmitted, info, result);
    } catch (rawError) {
      const error = rawError instanceof Error ? rawError : new Error(String(rawError));
      rejectAll(records, error);
      if (info) safeInvoke(cfg.onBatchError, info, error);
    }
  }

  function add(tagger: HexAddress, input: TagExecutionInput): Promise<BatchResult> {
    if (closed) {
      return Promise.reject(new Error("TagBatcher is closed"));
    }

    // Per-input envelope invariants and the 2,048-byte cap (spec §3.2/§9) are
    // enforced before the record enters any batch: an invalid envelope can
    // never be repaired, so it is rejected immediately rather than poisoning
    // a whole signed batch. add() must never throw synchronously — a record
    // whose envelope does not even parse (missing fields, odd-length or
    // non-hex targetData) rejects with the same typed error instead of
    // escaping as a raw ZodError.
    let violations: readonly TargetDataViolation[];
    try {
      violations = validateTargetDataEnvelope({
        targetDataVersion: input.targetDataVersion,
        targetData: input.targetData,
      });
    } catch {
      return Promise.reject(
        new TargetDataViolationError(
          [],
          "Malformed target-data envelope: targetData must be a 0x-prefixed even-length hex string and targetDataVersion an integer 0-65535",
        ),
      );
    }
    if (violations.length > 0) {
      return Promise.reject(new TargetDataViolationError(violations));
    }

    // ADR-002 "Shared clients": version-1 bytes must be valid Target Metadata
    // v0 before this client signs them. Versions >= 2 stay opaque.
    if (input.targetDataVersion === 1) {
      const metadata = validateTargetMetadataV0Bytes(input.targetData);
      if (!metadata.valid) {
        return Promise.reject(
          new TargetDataViolationError([], `Invalid Target Metadata v0: ${metadata.errors.join("; ")}`),
        );
      }
    }

    return new Promise<BatchResult>((resolve, reject) => {
      const key = normalizeTaggerKey(tagger);
      const inputBytes = targetDataByteLength(input.targetData);
      let queue = getOrCreateQueue(key);

      // Deterministic aggregate behavior (spec §9): if this record would push
      // the open batch over the 16,384-byte transaction cap, flush the open
      // batch first and start a fresh one for this record.
      if (queue.records.length > 0 && queue.targetDataBytes + inputBytes > MAX_TARGET_DATA_BYTES_PER_TX) {
        scheduleSubmission(key);
        queue = getOrCreateQueue(key);
      }

      queue.records.push({ tagger, input, resolve, reject });
      queue.targetDataBytes += inputBytes;

      if (queue.records.length >= cfg.maxRecordsPerBatch) {
        scheduleSubmission(key);
        return;
      }

      if (!queue.timer) {
        queue.timer = setTimeout(() => {
          scheduleSubmission(key);
        }, cfg.windowMs);
      }
    });
  }

  async function flush(): Promise<void> {
    for (const key of Array.from(queues.keys())) {
      scheduleSubmission(key);
    }
    if (inflight.size > 0) {
      await Promise.allSettled(Array.from(inflight));
    }
  }

  async function close(): Promise<void> {
    closed = true;
    await flush();
  }

  return { add, flush, close };
}

async function safeReadJson(response: FetchResponseLike): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return undefined;
  }
}

function isChannelApiError(value: unknown): value is ChannelApiError {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return typeof record.code === "string" && typeof record.message === "string";
}

function resolveAll(records: PendingRecord[], result: BatchResult): void {
  for (const record of records) record.resolve(result);
}

function rejectAll(records: PendingRecord[], error: Error): void {
  for (const record of records) record.reject(error);
}
