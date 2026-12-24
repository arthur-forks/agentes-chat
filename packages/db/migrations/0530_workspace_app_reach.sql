CREATE TABLE "workspace_app_audience" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"user_id" text,
	"role_id" uuid,
	"level" text NOT NULL,
	"approved_by_user_id" text,
	"approved_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_app_audience_same" UNIQUE NULLS NOT DISTINCT("app_id","user_id","role_id")
);
--> statement-breakpoint
CREATE TABLE "workspace_app_requests" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"pieces" jsonb NOT NULL,
	"why" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"superseded_by" uuid,
	"user_id" text,
	"agent_id" uuid,
	"sent_at" timestamp with time zone,
	"decided_by_user_id" text,
	"decided_at" timestamp with time zone,
	"approved" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "workspace_app_audience" ADD CONSTRAINT "workspace_app_audience_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_audience" ADD CONSTRAINT "workspace_app_audience_app_id_workspace_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_audience" ADD CONSTRAINT "workspace_app_audience_approved_by_user_id_users_id_fk" FOREIGN KEY ("approved_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_audience" ADD CONSTRAINT "workspace_app_audience_member_fk" FOREIGN KEY ("org_id","user_id") REFERENCES "public"."organization_members"("org_id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_audience" ADD CONSTRAINT "workspace_app_audience_role_fk" FOREIGN KEY ("org_id","role_id") REFERENCES "public"."org_roles"("org_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_requests" ADD CONSTRAINT "workspace_app_requests_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_requests" ADD CONSTRAINT "workspace_app_requests_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_requests" ADD CONSTRAINT "workspace_app_requests_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_requests" ADD CONSTRAINT "workspace_app_requests_decided_by_user_id_users_id_fk" FOREIGN KEY ("decided_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_requests" ADD CONSTRAINT "workspace_app_requests_app_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_requests" ADD CONSTRAINT "workspace_app_requests_version_fk" FOREIGN KEY ("version_id") REFERENCES "public"."workspace_app_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_requests" ADD CONSTRAINT "workspace_app_requests_superseded_fk" FOREIGN KEY ("superseded_by") REFERENCES "public"."workspace_app_requests"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "workspace_app_audience_org_id_user_id_index" ON "workspace_app_audience" USING btree ("org_id","user_id");--> statement-breakpoint
CREATE INDEX "workspace_app_audience_org_id_role_id_index" ON "workspace_app_audience" USING btree ("org_id","role_id");--> statement-breakpoint
CREATE UNIQUE INDEX "workspace_app_requests_open" ON "workspace_app_requests" USING btree ("app_id") WHERE "workspace_app_requests"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "workspace_app_requests_app_id_created_at_index" ON "workspace_app_requests" USING btree ("app_id","created_at");--> statement-breakpoint
CREATE INDEX "workspace_app_requests_org_id_index" ON "workspace_app_requests" USING btree ("org_id");