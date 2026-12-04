CREATE SCHEMA IF NOT EXISTS "channel_api";
--> statement-breakpoint
CREATE TABLE "channel_api"."operation_events" (
	"operation_id" uuid NOT NULL,
	"from_state" text,
	"to_state" text NOT NULL,
	"source" text NOT NULL,
	"detail_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "channel_api"."operations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"channel_id" text NOT NULL,
	"funding_mode" text NOT NULL,
	"attribution_mode" text NOT NULL,
	"gas_sponsor" text NOT NULL,
	"fee_sponsor" text NOT NULL,
	"settlement_payer" text,
	"status" text NOT NULL,
	"finality_status" text DEFAULT 'pending' NOT NULL,
	"idempotency_key" text,
	"request_hash" text NOT NULL,
	"body_hash" text NOT NULL,
	"tx_hash" text,
	"observed_block_number" numeric(78, 0),
	"policy_revision" numeric(78, 0) NOT NULL,
	"max_total_fee_wei" numeric(78, 0) NOT NULL,
	"quoted_total_fee_wei" numeric(78, 0) NOT NULL,
	"max_usdc_in" numeric(78, 0),
	"error_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"terminal_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "channel_api"."schema_metadata" (
	"schema_name" text PRIMARY KEY NOT NULL,
	"schema_version" integer NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
INSERT INTO "channel_api"."schema_metadata" ("schema_name", "schema_version")
VALUES ('channel_api', 1)
ON CONFLICT ("schema_name") DO UPDATE
SET
	"schema_version" = EXCLUDED."schema_version",
	"updated_at" = now();
--> statement-breakpoint
ALTER TABLE "channel_api"."operation_events" ADD CONSTRAINT "operation_events_operation_id_operations_id_fk" FOREIGN KEY ("operation_id") REFERENCES "channel_api"."operations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "channel_api_op_events_operation_created_idx" ON "channel_api"."operation_events" USING btree ("operation_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "channel_api_ops_channel_idempotency_uq" ON "channel_api"."operations" USING btree ("channel_id","idempotency_key") WHERE "channel_api"."operations"."idempotency_key" is not null;--> statement-breakpoint
CREATE INDEX "channel_api_ops_request_hash_idx" ON "channel_api"."operations" USING btree ("request_hash");--> statement-breakpoint
CREATE INDEX "channel_api_ops_tx_hash_idx" ON "channel_api"."operations" USING btree ("tx_hash");--> statement-breakpoint
CREATE INDEX "channel_api_ops_status_updated_idx" ON "channel_api"."operations" USING btree ("status","updated_at");--> statement-breakpoint
CREATE INDEX "channel_api_ops_channel_attr_created_idx" ON "channel_api"."operations" USING btree ("channel_id","attribution_mode","created_at");--> statement-breakpoint
CREATE INDEX "channel_api_ops_channel_funding_created_idx" ON "channel_api"."operations" USING btree ("channel_id","funding_mode","created_at");
