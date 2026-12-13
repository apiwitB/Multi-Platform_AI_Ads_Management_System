CREATE TABLE "platform_calls" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"proposal_id" uuid,
	"run_id" uuid,
	"platform" "platform" NOT NULL,
	"step" text NOT NULL,
	"method" text NOT NULL,
	"url" text NOT NULL,
	"request" jsonb,
	"response" jsonb,
	"http_status" integer,
	"ok" boolean NOT NULL,
	"error_code" text,
	"duration_ms" integer NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "platform_calls" ADD CONSTRAINT "platform_calls_proposal_id_proposals_id_fk" FOREIGN KEY ("proposal_id") REFERENCES "public"."proposals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "platform_calls_org_at_idx" ON "platform_calls" USING btree ("org_id","at");--> statement-breakpoint
CREATE INDEX "platform_calls_proposal_idx" ON "platform_calls" USING btree ("proposal_id");