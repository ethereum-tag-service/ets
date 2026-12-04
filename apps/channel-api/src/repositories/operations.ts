import type { ChannelApiErrorCode, FinalityStatus, OperationStatus } from "@ethereum-tag-service/channel-api-types";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { type ChannelApiDatabase, getChannelApiDb } from "../db/client.js";
import {
  type ChannelApiOperationEventRecord,
  type ChannelApiOperationRecord,
  type ChannelApiSchemaVersionRecord,
  operationEvents,
  operations,
  schemaMetadata,
} from "../db/schema.js";
import {
  CHANNEL_API_MIN_SCHEMA_VERSION,
  CHANNEL_API_SCHEMA_NAME,
  ChannelApiSchemaVersionError,
  isChannelApiSchemaVersionSatisfied,
} from "../db/version.js";
import { recordChannelApiDbError, recordChannelApiFinalityTransition } from "../observability/metrics.js";
import { assertOperationTransition, deriveFinalityStatus, isTerminalOperationStatus } from "../state/operations.js";

type TransactionExecutor = any;

export interface OperationCreateInput {
  id: string;
  kind: ChannelApiOperationRecord["kind"];
  channelId: string;
  fundingMode: ChannelApiOperationRecord["fundingMode"];
  attributionMode: ChannelApiOperationRecord["attributionMode"];
  gasSponsor: string;
  feeSponsor: string;
  settlementPayer?: string | null;
  status: OperationStatus;
  finalityStatus?: FinalityStatus;
  idempotencyKey?: string | null;
  requestHash: string;
  bodyHash: string;
  txHash?: string | null;
  observedBlockNumber?: string | null;
  policyRevision: string;
  maxTotalFeeWei: string;
  quotedTotalFeeWei: string;
  maxUsdcIn?: string | null;
  errorCode?: ChannelApiErrorCode | null;
}

export interface CreateOperationOptions {
  eventSource?: string;
  eventDetailJson?: Record<string, unknown>;
}

export interface IdempotentOperationResult {
  operation: ChannelApiOperationRecord;
  created: boolean;
}

export interface TransitionOperationInput {
  toStatus: OperationStatus;
  source: string;
  detailJson?: Record<string, unknown>;
  finalityStatus?: FinalityStatus;
  gasSponsor?: string;
  txHash?: string | null;
  observedBlockNumber?: string | null;
  errorCode?: ChannelApiErrorCode | null;
  settlementPayer?: string | null;
}

export interface AppendOperationEventInput {
  source: string;
  detailJson?: Record<string, unknown>;
}

export interface ChannelApiOperationRepository {
  assertMinimumSchemaVersion(minimumVersion?: number): Promise<ChannelApiSchemaVersionRecord>;
  getOperationById(operationId: string): Promise<ChannelApiOperationRecord | null>;
  findOperationByTxHash(txHash: string): Promise<ChannelApiOperationRecord | null>;
  findOperationByIdempotency(
    channelId: string,
    idempotencyKey: string | null | undefined,
  ): Promise<ChannelApiOperationRecord | null>;
  listOperationsByStatuses(statuses: readonly OperationStatus[], limit?: number): Promise<ChannelApiOperationRecord[]>;
  createOperation(
    operation: OperationCreateInput,
    options?: CreateOperationOptions,
  ): Promise<ChannelApiOperationRecord>;
  createIdempotentOperation(
    operation: OperationCreateInput,
    options?: CreateOperationOptions,
  ): Promise<IdempotentOperationResult>;
  listOperationEvents(operationId: string): Promise<ChannelApiOperationEventRecord[]>;
  appendOperationEvent?(operationId: string, input: AppendOperationEventInput): Promise<ChannelApiOperationEventRecord>;
  transitionOperation(operationId: string, input: TransitionOperationInput): Promise<ChannelApiOperationRecord>;
}

export class IdempotencyConflictError extends Error {
  constructor(
    readonly operationId: string,
    readonly idempotencyKey: string,
  ) {
    super(`Conflicting request body for idempotency key: ${idempotencyKey}`);
    this.name = "IdempotencyConflictError";
  }
}

export class ChannelApiOperationInvariantError extends Error {
  constructor(message: string, cause?: unknown) {
    super(message, { cause });
    this.name = "ChannelApiOperationInvariantError";
  }
}

export class DrizzleChannelApiOperationRepository implements ChannelApiOperationRepository {
  constructor(protected readonly db: ChannelApiDatabase = getChannelApiDb()) {}

  async assertMinimumSchemaVersion(
    minimumVersion = CHANNEL_API_MIN_SCHEMA_VERSION,
  ): Promise<ChannelApiSchemaVersionRecord> {
    return this.runDbOperation(async () => {
      const [current] = await this.db
        .select()
        .from(schemaMetadata)
        .where(eq(schemaMetadata.schemaName, CHANNEL_API_SCHEMA_NAME))
        .limit(1);

      if (current === undefined || !isChannelApiSchemaVersionSatisfied(current.schemaVersion, minimumVersion)) {
        throw new ChannelApiSchemaVersionError(minimumVersion, current?.schemaVersion ?? null);
      }

      return current;
    });
  }

  async getOperationById(operationId: string): Promise<ChannelApiOperationRecord | null> {
    return this.runDbOperation(async () => {
      const [record] = await this.db.select().from(operations).where(eq(operations.id, operationId)).limit(1);
      return record ?? null;
    });
  }

  async findOperationByTxHash(txHash: string): Promise<ChannelApiOperationRecord | null> {
    return this.runDbOperation(async () => {
      const [record] = await this.db.select().from(operations).where(eq(operations.txHash, txHash)).limit(1);
      return record ?? null;
    });
  }

  async findOperationByIdempotency(
    channelId: string,
    idempotencyKey: string | null | undefined,
  ): Promise<ChannelApiOperationRecord | null> {
    if (!idempotencyKey) {
      return null;
    }

    return this.runDbOperation(async () => {
      const [record] = await this.db
        .select()
        .from(operations)
        .where(and(eq(operations.channelId, channelId), eq(operations.idempotencyKey, idempotencyKey)))
        .limit(1);

      return record ?? null;
    });
  }

  async listOperationsByStatuses(
    statuses: readonly OperationStatus[],
    limit = 500,
  ): Promise<ChannelApiOperationRecord[]> {
    if (statuses.length === 0) {
      return [];
    }

    return this.runDbOperation(() =>
      this.db
        .select()
        .from(operations)
        .where(inArray(operations.status, [...statuses]))
        .orderBy(asc(operations.updatedAt))
        .limit(limit),
    );
  }

  async createOperation(
    operation: OperationCreateInput,
    options: CreateOperationOptions = {},
  ): Promise<ChannelApiOperationRecord> {
    const result = await this.createIdempotentOperation(operation, options);
    return result.operation;
  }

  async createIdempotentOperation(
    operation: OperationCreateInput,
    options: CreateOperationOptions = {},
  ): Promise<IdempotentOperationResult> {
    return this.runDbOperation(() =>
      this.db.transaction(async (tx) => {
        const now = new Date();
        const [inserted] = await tx
          .insert(operations)
          .values({
            ...operation,
            finalityStatus: operation.finalityStatus ?? "pending",
            createdAt: now,
            updatedAt: now,
          })
          .onConflictDoNothing({
            target: [operations.channelId, operations.idempotencyKey],
            where: sql`${operations.idempotencyKey} is not null`,
          })
          .returning();

        if (inserted) {
          await tx.insert(operationEvents).values({
            operationId: inserted.id,
            fromState: null,
            toState: inserted.status,
            source: options.eventSource ?? "repository.createOperation",
            detailJson: options.eventDetailJson ?? {},
            createdAt: inserted.createdAt,
          });

          return { operation: inserted, created: true };
        }

        const existing = await this.findOperationByIdempotencyTx(
          tx,
          operation.channelId,
          operation.idempotencyKey ?? null,
        );
        if (!existing) {
          throw new ChannelApiOperationInvariantError(
            `Channel API operation insert conflict without a visible existing row for channel ${operation.channelId}`,
          );
        }

        if (existing.bodyHash !== operation.bodyHash) {
          throw new IdempotencyConflictError(existing.id, existing.idempotencyKey ?? operation.idempotencyKey ?? "");
        }

        return { operation: existing, created: false };
      }),
    );
  }

  async listOperationEvents(operationId: string): Promise<ChannelApiOperationEventRecord[]> {
    return this.runDbOperation(() =>
      this.db
        .select()
        .from(operationEvents)
        .where(eq(operationEvents.operationId, operationId))
        .orderBy(asc(operationEvents.createdAt)),
    );
  }

  async appendOperationEvent(
    operationId: string,
    input: AppendOperationEventInput,
  ): Promise<ChannelApiOperationEventRecord> {
    return this.runDbOperation(() =>
      this.db.transaction(async (tx) => {
        const current = await this.lockOperation(tx, operationId);
        const now = new Date();
        const [event] = await tx
          .insert(operationEvents)
          .values({
            operationId,
            fromState: current.status,
            toState: current.status,
            source: input.source,
            detailJson: input.detailJson ?? {},
            createdAt: now,
          })
          .returning();

        return event;
      }),
    );
  }

  async transitionOperation(operationId: string, input: TransitionOperationInput): Promise<ChannelApiOperationRecord> {
    return this.runDbOperation(() =>
      this.db.transaction(async (tx) => {
        const current = await this.lockOperation(tx, operationId);
        if (current.status === input.toStatus) {
          // Same-status idempotent re-submit. Permitted only when the supplemental
          // fields match what we already have on file — otherwise the caller is
          // silently dropping new evidence (e.g. a re-broadcast tx hash from
          // submitted->submitted), which corrupts finality reasoning downstream.
          const conflicts: string[] = [];
          if (input.txHash !== undefined && input.txHash !== current.txHash) {
            conflicts.push(`txHash (current=${current.txHash ?? "null"}, incoming=${input.txHash ?? "null"})`);
          }
          if (input.gasSponsor !== undefined && input.gasSponsor !== current.gasSponsor) {
            conflicts.push(`gasSponsor (current=${current.gasSponsor}, incoming=${input.gasSponsor})`);
          }
          if (input.observedBlockNumber !== undefined && input.observedBlockNumber !== current.observedBlockNumber) {
            conflicts.push(
              `observedBlockNumber (current=${current.observedBlockNumber ?? "null"}, incoming=${input.observedBlockNumber ?? "null"})`,
            );
          }
          if (input.errorCode !== undefined && input.errorCode !== current.errorCode) {
            conflicts.push(`errorCode (current=${current.errorCode ?? "null"}, incoming=${input.errorCode ?? "null"})`);
          }
          if (input.settlementPayer !== undefined && input.settlementPayer !== current.settlementPayer) {
            conflicts.push(
              `settlementPayer (current=${current.settlementPayer ?? "null"}, incoming=${input.settlementPayer ?? "null"})`,
            );
          }
          if (conflicts.length > 0) {
            throw new Error(
              `Channel API same-status transition (${current.status}) carries conflicting evidence for ${operationId}: ${conflicts.join(", ")}`,
            );
          }
          return current;
        }

        assertOperationTransition(current.status, input.toStatus);

        const now = new Date();
        const nextFinalityStatus = deriveFinalityStatus(current.finalityStatus, input.toStatus, input.finalityStatus);
        const [updated] = await tx
          .update(operations)
          .set({
            status: input.toStatus,
            finalityStatus: nextFinalityStatus,
            gasSponsor: input.gasSponsor === undefined ? current.gasSponsor : input.gasSponsor,
            txHash: input.txHash === undefined ? current.txHash : input.txHash,
            observedBlockNumber:
              input.observedBlockNumber === undefined ? current.observedBlockNumber : input.observedBlockNumber,
            errorCode: input.errorCode === undefined ? current.errorCode : input.errorCode,
            settlementPayer: input.settlementPayer === undefined ? current.settlementPayer : input.settlementPayer,
            updatedAt: now,
            terminalAt: isTerminalOperationStatus(input.toStatus) ? (current.terminalAt ?? now) : current.terminalAt,
          })
          .where(eq(operations.id, operationId))
          .returning();

        await tx.insert(operationEvents).values({
          operationId,
          fromState: current.status,
          toState: input.toStatus,
          source: input.source,
          detailJson: input.detailJson ?? {},
          createdAt: now,
        });

        if (current.finalityStatus !== nextFinalityStatus) {
          recordChannelApiFinalityTransition(current.finalityStatus, nextFinalityStatus);
        }

        return updated;
      }),
    );
  }

  private async findOperationByIdempotencyTx(
    tx: TransactionExecutor,
    channelId: string,
    idempotencyKey: string | null,
  ): Promise<ChannelApiOperationRecord | null> {
    if (!idempotencyKey) {
      return null;
    }

    const [record] = await tx
      .select()
      .from(operations)
      .where(and(eq(operations.channelId, channelId), eq(operations.idempotencyKey, idempotencyKey)))
      .limit(1);

    return record ?? null;
  }

  private async lockOperation(tx: TransactionExecutor, operationId: string): Promise<ChannelApiOperationRecord> {
    // Use Drizzle's typed select with row lock. The previous raw `tx.execute(sql\`...\`)`
    // returned pg.QueryResult.rows with snake_case column names — the TS cast
    // was type-only with no runtime effect. transitionOperation reads
    // `current.txHash`, `current.observedBlockNumber`, etc. which would all be
    // undefined at runtime under the raw-SQL path.
    const [record] = await tx.select().from(operations).where(eq(operations.id, operationId)).for("update").limit(1);

    if (!record) {
      throw new ChannelApiOperationInvariantError(`Channel API operation not found: ${operationId}`);
    }

    return record;
  }

  private async runDbOperation<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (error) {
      if (
        !(error instanceof IdempotencyConflictError) &&
        !(error instanceof ChannelApiOperationInvariantError) &&
        !(error instanceof ChannelApiSchemaVersionError)
      ) {
        recordChannelApiDbError();
      }

      throw error;
    }
  }
}

export function isIdempotencyConflictError(error: unknown): error is IdempotencyConflictError {
  return error instanceof IdempotencyConflictError;
}
