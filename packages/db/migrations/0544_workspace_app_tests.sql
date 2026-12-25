CREATE TABLE "workspace_app_test_records" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"what" text NOT NULL,
	"run_id" uuid,
	"thing" text,
	"said" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "workspace_app_listeners" ADD COLUMN "ends_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "workspace_apps" ADD COLUMN "test_of" uuid;--> statement-breakpoint
ALTER TABLE "workspace_apps" ADD COLUMN "test_used_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "workspace_app_test_records" ADD CONSTRAINT "workspace_app_test_records_org_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_test_records" ADD CONSTRAINT "workspace_app_test_records_app_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "workspace_app_test_records_org" ON "workspace_app_test_records" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_test_records_app" ON "workspace_app_test_records" USING btree ("app_id","id");--> statement-breakpoint
CREATE INDEX "workspace_app_test_records_thing" ON "workspace_app_test_records" USING btree ("app_id","thing");--> statement-breakpoint
ALTER TABLE "workspace_apps" ADD CONSTRAINT "workspace_apps_test_of_workspace_apps_id_fk" FOREIGN KEY ("test_of") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "workspace_app_listeners_ends" ON "workspace_app_listeners" USING btree ("ends_at") WHERE "workspace_app_listeners"."ends_at" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "workspace_apps_test" ON "workspace_apps" USING btree ("test_of","live_version_id") WHERE "workspace_apps"."test_of" is not null and "workspace_apps"."deleted_at" is null;