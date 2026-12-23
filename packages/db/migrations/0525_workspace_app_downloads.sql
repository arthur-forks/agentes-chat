CREATE TABLE "workspace_app_downloads" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"storage_config_id" uuid,
	"blob_key" text NOT NULL,
	"store_upload_id" text,
	"ready_at" timestamp with time zone,
	"failed_at" timestamp with time zone,
	"size" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_app_downloads_appId_userId_unique" UNIQUE("app_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "workspace_app_downloads" ADD CONSTRAINT "workspace_app_downloads_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_downloads" ADD CONSTRAINT "workspace_app_downloads_app_id_workspace_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_downloads" ADD CONSTRAINT "workspace_app_downloads_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "workspace_app_downloads_org_id_index" ON "workspace_app_downloads" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_downloads_user_id_index" ON "workspace_app_downloads" USING btree ("user_id");