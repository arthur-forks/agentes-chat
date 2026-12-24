CREATE TABLE "app_sandbox_batches" (
	"boot" text PRIMARY KEY NOT NULL,
	"batch" integer NOT NULL,
	"kept_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workspace_app_usage_days" (
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"day" date NOT NULL,
	"measure" text NOT NULL,
	"word" text DEFAULT '' NOT NULL,
	"amount" bigint NOT NULL,
	CONSTRAINT "workspace_app_usage_days_app_id_day_measure_word_pk" PRIMARY KEY("app_id","day","measure","word")
);
--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "limit_apps" integer;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "limit_app_seconds_per_day" integer;--> statement-breakpoint
ALTER TABLE "workspace_app_usage_days" ADD CONSTRAINT "workspace_app_usage_days_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "app_sandbox_batches_kept_at_index" ON "app_sandbox_batches" USING btree ("kept_at");--> statement-breakpoint
CREATE INDEX "workspace_app_usage_days_org_id_day_measure_index" ON "workspace_app_usage_days" USING btree ("org_id","day","measure");--> statement-breakpoint
CREATE INDEX "workspace_app_usage_days_day_index" ON "workspace_app_usage_days" USING btree ("day");