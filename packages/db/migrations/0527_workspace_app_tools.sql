CREATE TABLE "workspace_app_tools" (
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"tool" text NOT NULL,
	"kind" text NOT NULL,
	"approval" text NOT NULL,
	"offered_by_user_id" text,
	"offered_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_app_tools_app_id_tool_pk" PRIMARY KEY("app_id","tool")
);
--> statement-breakpoint
-- deploy-safe: nothing deletes a connection's row but its workspace going, which takes its rules with its agents
ALTER TABLE "approval_rules" DROP CONSTRAINT "approval_rules_connection_id_connector_connections_id_fk";
--> statement-breakpoint
ALTER TABLE "workspace_app_tools" ADD CONSTRAINT "workspace_app_tools_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_tools" ADD CONSTRAINT "workspace_app_tools_app_id_workspace_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_tools" ADD CONSTRAINT "workspace_app_tools_offered_by_user_id_users_id_fk" FOREIGN KEY ("offered_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "workspace_app_tools_org_id_index" ON "workspace_app_tools" USING btree ("org_id");