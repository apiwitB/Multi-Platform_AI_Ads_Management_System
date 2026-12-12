CREATE TABLE "keyword_stats" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"ad_account_id" uuid NOT NULL,
	"platform" "platform" NOT NULL,
	"campaign_id" text NOT NULL,
	"ad_group_id" text NOT NULL,
	"ad_group_name" text DEFAULT '' NOT NULL,
	"criterion_id" text NOT NULL,
	"text" text NOT NULL,
	"match_type" text DEFAULT '' NOT NULL,
	"status" text DEFAULT '' NOT NULL,
	"clicks" integer DEFAULT 0 NOT NULL,
	"impressions" integer DEFAULT 0 NOT NULL,
	"cost" numeric(14, 2) DEFAULT '0' NOT NULL,
	"conversions" numeric(14, 2) DEFAULT '0' NOT NULL,
	"window_from" text NOT NULL,
	"window_to" text NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "search_term_stats" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"ad_account_id" uuid NOT NULL,
	"platform" "platform" NOT NULL,
	"campaign_id" text NOT NULL,
	"term" text NOT NULL,
	"status" text DEFAULT '' NOT NULL,
	"clicks" integer DEFAULT 0 NOT NULL,
	"impressions" integer DEFAULT 0 NOT NULL,
	"cost" numeric(14, 2) DEFAULT '0' NOT NULL,
	"conversions" numeric(14, 2) DEFAULT '0' NOT NULL,
	"window_from" text NOT NULL,
	"window_to" text NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "keyword_stats" ADD CONSTRAINT "keyword_stats_ad_account_id_ad_accounts_id_fk" FOREIGN KEY ("ad_account_id") REFERENCES "public"."ad_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "search_term_stats" ADD CONSTRAINT "search_term_stats_ad_account_id_ad_accounts_id_fk" FOREIGN KEY ("ad_account_id") REFERENCES "public"."ad_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "keyword_stats_uq" ON "keyword_stats" USING btree ("org_id","ad_account_id","ad_group_id","criterion_id");--> statement-breakpoint
CREATE UNIQUE INDEX "search_term_stats_uq" ON "search_term_stats" USING btree ("org_id","ad_account_id","campaign_id","term");