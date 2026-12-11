ALTER TABLE "ai_calls" ADD COLUMN "output" jsonb;--> statement-breakpoint
ALTER TABLE "analysis_runs" ADD COLUMN "dropped_unknown" jsonb;--> statement-breakpoint
ALTER TABLE "candidates" ADD COLUMN "outcome" text DEFAULT 'not_picked' NOT NULL;--> statement-breakpoint
ALTER TABLE "candidates" ADD COLUMN "outcome_reason" text;--> statement-breakpoint
ALTER TABLE "candidates" ADD COLUMN "ai_reason" text;--> statement-breakpoint
ALTER TABLE "candidates" ADD COLUMN "ai_confidence" integer;--> statement-breakpoint
ALTER TABLE "candidates" ADD COLUMN "manager_verdict" text;--> statement-breakpoint
ALTER TABLE "candidates" ADD COLUMN "manager_confidence" integer;--> statement-breakpoint
ALTER TABLE "candidates" ADD COLUMN "manager_why" text;--> statement-breakpoint
ALTER TABLE "candidates" ADD COLUMN "proposal_id" uuid;--> statement-breakpoint
CREATE INDEX "candidates_proposal_idx" ON "candidates" USING btree ("proposal_id");