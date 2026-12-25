CREATE TABLE "workspace_app_browser_removals" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"machine_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"profile" text,
	"asked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_app_browser_removals_what" UNIQUE NULLS NOT DISTINCT("machine_id","app_id","profile")
);
--> statement-breakpoint
ALTER TABLE "workspace_app_visits" ADD COLUMN "account" text;--> statement-breakpoint
ALTER TABLE "workspace_app_visits" ADD COLUMN "account_person" text;--> statement-breakpoint
ALTER TABLE "workspace_app_browser_removals" ADD CONSTRAINT "workspace_app_browser_removals_machine_fk" FOREIGN KEY ("org_id","machine_id") REFERENCES "public"."machines"("org_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "workspace_app_browser_removals_machine" ON "workspace_app_browser_removals" USING btree ("org_id","machine_id");