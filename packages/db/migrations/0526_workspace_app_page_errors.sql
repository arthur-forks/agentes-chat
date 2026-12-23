CREATE TABLE "workspace_app_page_errors" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"digest" text NOT NULL,
	"kind" text NOT NULL,
	"message" text NOT NULL,
	"stack" text,
	"route" text NOT NULL,
	"times" integer DEFAULT 1 NOT NULL,
	"first_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_app_page_errors_same" UNIQUE("version_id","digest")
);
--> statement-breakpoint
ALTER TABLE "workspace_app_page_errors" ADD CONSTRAINT "workspace_app_page_errors_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_page_errors" ADD CONSTRAINT "workspace_app_page_errors_app_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_page_errors" ADD CONSTRAINT "workspace_app_page_errors_version_fk" FOREIGN KEY ("version_id") REFERENCES "public"."workspace_app_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "workspace_app_page_errors_app_id_last_at_index" ON "workspace_app_page_errors" USING btree ("app_id","last_at");--> statement-breakpoint
CREATE INDEX "workspace_app_page_errors_org_id_index" ON "workspace_app_page_errors" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_page_errors_last_at_index" ON "workspace_app_page_errors" USING btree ("last_at");