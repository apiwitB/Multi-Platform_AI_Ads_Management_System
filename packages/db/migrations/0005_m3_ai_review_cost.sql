ALTER TABLE "ai_calls" ADD COLUMN "cost_usd" numeric(12, 6);--> statement-breakpoint
ALTER TABLE "analysis_runs" ADD COLUMN "summary" text;--> statement-breakpoint
ALTER TABLE "analysis_runs" ADD COLUMN "findings" jsonb;--> statement-breakpoint
ALTER TABLE "analysis_runs" ADD COLUMN "ai_cost_usd" numeric(12, 6);