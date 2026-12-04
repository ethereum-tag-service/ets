import type {
  AttributionMode,
  ChannelApiErrorCode,
  FinalityStatus,
  FundingMode,
  OperationKind,
  OperationStatus,
} from "@ethereum-tag-service/channel-api-types";
import { sql } from "drizzle-orm";
import { index, integer, jsonb, numeric, pgSchema, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

export const channelApiSchema = pgSchema("channel_api");

export const schemaMetadata = channelApiSchema.table("schema_metadata", {
  schemaName: text("schema_name").primaryKey(),
  schemaVersion: integer("schema_version").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const operations = channelApiSchema.table(
  "operations",
  {
    id: uuid("id").primaryKey(),
    kind: text("kind").$type<OperationKind>().notNull(),
    channelId: text("channel_id").notNull(),
    fundingMode: text("funding_mode").$type<FundingMode>().notNull(),
    attributionMode: text("attribution_mode").$type<AttributionMode>().notNull(),
    gasSponsor: text("gas_sponsor").notNull(),
    feeSponsor: text("fee_sponsor").notNull(),
    settlementPayer: text("settlement_payer"),
    status: text("status").$type<OperationStatus>().notNull(),
    finalityStatus: text("finality_status").$type<FinalityStatus>().notNull().default("pending"),
    idempotencyKey: text("idempotency_key"),
    requestHash: text("request_hash").notNull(),
    bodyHash: text("body_hash").notNull(),
    txHash: text("tx_hash"),
    observedBlockNumber: numeric("observed_block_number", { precision: 78, scale: 0, mode: "string" }),
    policyRevision: numeric("policy_revision", { precision: 78, scale: 0, mode: "string" }).notNull(),
    maxTotalFeeWei: numeric("max_total_fee_wei", { precision: 78, scale: 0, mode: "string" }).notNull(),
    quotedTotalFeeWei: numeric("quoted_total_fee_wei", { precision: 78, scale: 0, mode: "string" }).notNull(),
    maxUsdcIn: numeric("max_usdc_in", { precision: 78, scale: 0, mode: "string" }),
    errorCode: text("error_code").$type<ChannelApiErrorCode>(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
    terminalAt: timestamp("terminal_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("channel_api_ops_channel_idempotency_uq")
      .on(table.channelId, table.idempotencyKey)
      .where(sql`${table.idempotencyKey} is not null`),
    index("channel_api_ops_request_hash_idx").on(table.requestHash),
    index("channel_api_ops_tx_hash_idx").on(table.txHash),
    index("channel_api_ops_status_updated_idx").on(table.status, table.updatedAt),
    index("channel_api_ops_channel_attr_created_idx").on(table.channelId, table.attributionMode, table.createdAt),
    index("channel_api_ops_channel_funding_created_idx").on(table.channelId, table.fundingMode, table.createdAt),
  ],
);

export const operationEvents = channelApiSchema.table(
  "operation_events",
  {
    operationId: uuid("operation_id")
      .notNull()
      .references(() => operations.id, { onDelete: "cascade" }),
    fromState: text("from_state").$type<OperationStatus>(),
    toState: text("to_state").$type<OperationStatus>().notNull(),
    source: text("source").notNull(),
    detailJson: jsonb("detail_json").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("channel_api_op_events_operation_created_idx").on(table.operationId, table.createdAt)],
);

export type ChannelApiSchemaVersionRecord = typeof schemaMetadata.$inferSelect;
export type NewChannelApiSchemaVersionRecord = typeof schemaMetadata.$inferInsert;
export type ChannelApiOperationRecord = typeof operations.$inferSelect;
export type NewChannelApiOperation = typeof operations.$inferInsert;
export type ChannelApiOperationEventRecord = typeof operationEvents.$inferSelect;
export type NewChannelApiOperationEvent = typeof operationEvents.$inferInsert;
