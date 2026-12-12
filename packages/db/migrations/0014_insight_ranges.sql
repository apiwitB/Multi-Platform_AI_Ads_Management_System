DROP INDEX "keyword_stats_uq";--> statement-breakpoint
DROP INDEX "search_term_stats_uq";--> statement-breakpoint
ALTER TABLE "keyword_stats" ADD COLUMN "range_days" integer DEFAULT 7 NOT NULL;--> statement-breakpoint
ALTER TABLE "search_term_stats" ADD COLUMN "range_days" integer DEFAULT 7 NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "keyword_stats_uq" ON "keyword_stats" USING btree ("org_id","ad_account_id","range_days","ad_group_id","criterion_id");--> statement-breakpoint
CREATE UNIQUE INDEX "search_term_stats_uq" ON "search_term_stats" USING btree ("org_id","ad_account_id","range_days","campaign_id","term");