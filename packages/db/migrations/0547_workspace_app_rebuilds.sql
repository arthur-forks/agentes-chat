CREATE TABLE "workspace_app_rebuilds" (
	"app_id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"protocol" integer NOT NULL,
	"kit_major" integer NOT NULL,
	"retry_at" timestamp with time zone,
	"tries" integer DEFAULT 0 NOT NULL,
	"made_id" uuid,
	"problems" jsonb,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "workspace_app_versions" ADD COLUMN "rebuilt_of" integer;--> statement-breakpoint
ALTER TABLE "workspace_app_rebuilds" ADD CONSTRAINT "workspace_app_rebuilds_app_id_workspace_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_rebuilds" ADD CONSTRAINT "workspace_app_rebuilds_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_rebuilds" ADD CONSTRAINT "workspace_app_rebuilds_version_id_workspace_app_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."workspace_app_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_rebuilds" ADD CONSTRAINT "workspace_app_rebuilds_made_id_workspace_app_versions_id_fk" FOREIGN KEY ("made_id") REFERENCES "public"."workspace_app_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "workspace_app_rebuilds_org_id_index" ON "workspace_app_rebuilds" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_rebuilds_version_id_index" ON "workspace_app_rebuilds" USING btree ("version_id");--> statement-breakpoint
CREATE INDEX "workspace_app_rebuilds_made_id_index" ON "workspace_app_rebuilds" USING btree ("made_id");