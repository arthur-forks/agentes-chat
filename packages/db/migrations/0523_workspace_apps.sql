CREATE TABLE "workspace_app_files" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"sha256" text NOT NULL,
	"size" integer NOT NULL,
	"storage_config_id" uuid,
	"blob_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_app_files_appId_sha256_unique" UNIQUE("app_id","sha256")
);
--> statement-breakpoint
CREATE TABLE "workspace_app_version_files" (
	"org_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"role" text NOT NULL,
	"path" text NOT NULL,
	"file_id" uuid NOT NULL,
	CONSTRAINT "workspace_app_version_files_version_id_role_path_pk" PRIMARY KEY("version_id","role","path")
);
--> statement-breakpoint
CREATE TABLE "workspace_app_versions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"base_number" integer,
	"declaration" jsonb NOT NULL,
	"pieces" jsonb NOT NULL,
	"replaced" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"protocol" integer NOT NULL,
	"app_package" text NOT NULL,
	"kit_major" integer,
	"compatibility_date" text NOT NULL,
	"compatibility_flags" jsonb NOT NULL,
	"message" text NOT NULL,
	"user_id" text,
	"agent_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_app_versions_appId_number_unique" UNIQUE("app_id","number")
);
--> statement-breakpoint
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
ALTER TABLE "workspace_app_files" ADD CONSTRAINT "workspace_app_files_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_files" ADD CONSTRAINT "workspace_app_files_app_id_workspace_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_version_files" ADD CONSTRAINT "workspace_app_version_files_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_version_files" ADD CONSTRAINT "workspace_app_version_files_version_fk" FOREIGN KEY ("version_id") REFERENCES "public"."workspace_app_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_version_files" ADD CONSTRAINT "workspace_app_version_files_file_fk" FOREIGN KEY ("file_id") REFERENCES "public"."workspace_app_files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_versions" ADD CONSTRAINT "workspace_app_versions_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_versions" ADD CONSTRAINT "workspace_app_versions_app_id_workspace_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_versions" ADD CONSTRAINT "workspace_app_versions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_versions" ADD CONSTRAINT "workspace_app_versions_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_apps" ADD CONSTRAINT "workspace_apps_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_apps" ADD CONSTRAINT "workspace_apps_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_apps" ADD CONSTRAINT "workspace_apps_builder_agent_id_agents_id_fk" FOREIGN KEY ("builder_agent_id") REFERENCES "public"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_apps" ADD CONSTRAINT "workspace_apps_live_version_id_workspace_app_versions_id_fk" FOREIGN KEY ("live_version_id") REFERENCES "public"."workspace_app_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "workspace_app_files_org_id_index" ON "workspace_app_files" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_version_files_file_id_index" ON "workspace_app_version_files" USING btree ("file_id");--> statement-breakpoint
CREATE INDEX "workspace_app_version_files_org_id_index" ON "workspace_app_version_files" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_versions_org_id_index" ON "workspace_app_versions" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_apps_org_id_owner_user_id_index" ON "workspace_apps" USING btree ("org_id","owner_user_id");
--> statement-breakpoint
-- `build_apps` is every member's by default (ADR 0401), so the `everyone` role of a workspace that exists gains it.
UPDATE "org_roles" SET "permissions" = array_append("permissions", 'build_apps') WHERE "kind" = 'everyone' AND NOT ('build_apps' = ANY("permissions"));
--> statement-breakpoint
-- Checked at commit: an app's files and its Versions both go with it, and PostgreSQL may come to the files first.
ALTER TABLE "workspace_app_version_files" ALTER CONSTRAINT "workspace_app_version_files_file_fk" DEFERRABLE INITIALLY DEFERRED;
