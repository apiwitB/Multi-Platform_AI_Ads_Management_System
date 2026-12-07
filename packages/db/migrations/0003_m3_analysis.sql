CREATE TABLE "ai_calls" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"run_id" uuid,
	"stage" text NOT NULL,
	"model" text NOT NULL,
	"prompt_hash" text NOT NULL,
	"attempts" integer DEFAULT 1 NOT NULL,
	"schema_ok" boolean NOT NULL,
	"error" text,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "analysis_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"ad_account_id" uuid NOT NULL,
	"platform" "platform" NOT NULL,
	"trigger" text NOT NULL,
	"window_from" text NOT NULL,
	"window_to" text NOT NULL,
	"status" text DEFAULT 'running' NOT NULL,
	"skip_reason" text,
	"candidates_count" integer DEFAULT 0 NOT NULL,
	"proposals_created" integer DEFAULT 0 NOT NULL,
	"picks_rejected" integer DEFAULT 0 NOT NULL,
	"error" text,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "candidates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"candidate_key" text NOT NULL,
	"kind" text NOT NULL,
	"numbers" jsonb NOT NULL,
	"why" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "daily_metrics" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"ad_account_id" uuid NOT NULL,
	"platform" "platform" NOT NULL,
	"entity_external_id" text NOT NULL,
	"entity_name" text DEFAULT '' NOT NULL,
	"date" text NOT NULL,
	"cost" numeric(14, 2) DEFAULT '0' NOT NULL,
	"clicks" integer DEFAULT 0 NOT NULL,
	"impressions" integer DEFAULT 0 NOT NULL,
	"conversions" numeric(14, 2) DEFAULT '0' NOT NULL,
	"conversions_value" numeric(14, 2) DEFAULT '0' NOT NULL,
	"budget_amount" numeric(14, 2) DEFAULT '0' NOT NULL,
	"budget_resource" text DEFAULT '' NOT NULL,
	"budget_shared" boolean DEFAULT false NOT NULL,
	"channel_type" text DEFAULT '' NOT NULL,
	"status" text DEFAULT '' NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "analysis_runs" ADD CONSTRAINT "analysis_runs_ad_account_id_ad_accounts_id_fk" FOREIGN KEY ("ad_account_id") REFERENCES "public"."ad_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "candidates" ADD CONSTRAINT "candidates_run_id_analysis_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."analysis_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "daily_metrics" ADD CONSTRAINT "daily_metrics_ad_account_id_ad_accounts_id_fk" FOREIGN KEY ("ad_account_id") REFERENCES "public"."ad_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_calls_run_idx" ON "ai_calls" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "analysis_runs_account_idx" ON "analysis_runs" USING btree ("org_id","ad_account_id","started_at");--> statement-breakpoint
CREATE INDEX "candidates_run_idx" ON "candidates" USING btree ("run_id");--> statement-breakpoint
CREATE UNIQUE INDEX "daily_metrics_uq" ON "daily_metrics" USING btree ("org_id","ad_account_id","entity_external_id","date");