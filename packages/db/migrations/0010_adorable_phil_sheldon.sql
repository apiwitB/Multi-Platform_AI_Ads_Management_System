ALTER TABLE "analysis_runs" ADD COLUMN "picks" jsonb;--> statement-breakpoint
ALTER TABLE "analysis_runs" ADD COLUMN "protected" jsonb;--> statement-breakpoint
ALTER TABLE "daily_metrics" ADD COLUMN "entity_level" text DEFAULT 'campaign' NOT NULL;--> statement-breakpoint
ALTER TABLE "daily_metrics" ADD COLUMN "parent_external_id" text DEFAULT '' NOT NULL;