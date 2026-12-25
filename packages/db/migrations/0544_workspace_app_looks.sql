CREATE TABLE "workspace_app_calls" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"via" text NOT NULL,
	"test_run_id" uuid,
	"at" timestamp with time zone NOT NULL,
	"ms" integer NOT NULL,
	"error" jsonb,
	"lines" jsonb NOT NULL,
	"bytes" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workspace_app_looks" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"agent_id" uuid NOT NULL,
	"test_run_id" uuid,
	"digest" text NOT NULL,
	"opened_at" timestamp with time zone,
	"ends_at" timestamp with time zone NOT NULL,
	"refused" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"faults" jsonb DEFAULT '[]'::jsonb NOT NULL,
	CONSTRAINT "workspace_app_looks_digest" UNIQUE("digest")
);
--> statement-breakpoint
ALTER TABLE "workspace_app_execution_logs" ADD COLUMN "version_id" uuid;--> statement-breakpoint
ALTER TABLE "workspace_app_listener_logs" ADD COLUMN "version_id" uuid;--> statement-breakpoint
ALTER TABLE "workspace_app_calls" ADD CONSTRAINT "workspace_app_calls_org_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_calls" ADD CONSTRAINT "workspace_app_calls_app_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_looks" ADD CONSTRAINT "workspace_app_looks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_looks" ADD CONSTRAINT "workspace_app_looks_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_looks" ADD CONSTRAINT "workspace_app_looks_org_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_looks" ADD CONSTRAINT "workspace_app_looks_app_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "workspace_app_calls_share" ON "workspace_app_calls" USING btree ("app_id","id","bytes");--> statement-breakpoint
CREATE INDEX "workspace_app_calls_failed" ON "workspace_app_calls" USING btree ("app_id","id") WHERE "workspace_app_calls"."error" is not null;--> statement-breakpoint
CREATE INDEX "workspace_app_calls_at" ON "workspace_app_calls" USING btree ("at");--> statement-breakpoint
CREATE INDEX "workspace_app_calls_org" ON "workspace_app_calls" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_looks_org" ON "workspace_app_looks" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_looks_app" ON "workspace_app_looks" USING btree ("app_id");--> statement-breakpoint
CREATE INDEX "workspace_app_looks_user" ON "workspace_app_looks" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "workspace_app_looks_agent" ON "workspace_app_looks" USING btree ("agent_id");--> statement-breakpoint
CREATE INDEX "workspace_app_looks_ends" ON "workspace_app_looks" USING btree ("ends_at");