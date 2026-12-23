CREATE TABLE "workspace_apps" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"handle" text NOT NULL,
	"name" text NOT NULL,
	"owner_user_id" text,
	"builder_agent_id" uuid,
	"live_version_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_apps_orgId_handle_unique" UNIQUE("org_id","handle")
);
--> statement-breakpoint
ALTER TABLE "workspace_apps" ADD CONSTRAINT "workspace_apps_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_apps" ADD CONSTRAINT "workspace_apps_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_apps" ADD CONSTRAINT "workspace_apps_builder_agent_id_agents_id_fk" FOREIGN KEY ("builder_agent_id") REFERENCES "public"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_apps" ADD CONSTRAINT "workspace_apps_live_version_id_workspace_app_versions_id_fk" FOREIGN KEY ("live_version_id") REFERENCES "public"."workspace_app_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "workspace_apps_org_id_owner_user_id_index" ON "workspace_apps" USING btree ("org_id","owner_user_id");--> statement-breakpoint
ALTER TABLE "workspace_app_files" ADD CONSTRAINT "workspace_app_files_app_id_workspace_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_versions" ADD CONSTRAINT "workspace_app_versions_app_id_workspace_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- `build_apps` is every member's by default (ADR 0401), so the `everyone` role of a workspace that exists gains it.
UPDATE "org_roles" SET "permissions" = array_append("permissions", 'build_apps') WHERE "kind" = 'everyone' AND NOT ('build_apps' = ANY("permissions"));
--> statement-breakpoint
-- Checked at commit: an app's files and its Versions both go with it, and PostgreSQL may come to the files first.
ALTER TABLE "workspace_app_version_files" ALTER CONSTRAINT "workspace_app_version_files_file_fk" DEFERRABLE INITIALLY DEFERRED;
