CREATE TABLE "workspace_app_browsers" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"need" text NOT NULL,
	"machine_id" uuid NOT NULL,
	"sites" jsonb NOT NULL,
	"approved_by_user_id" text,
	"approved_at" timestamp with time zone DEFAULT now() NOT NULL,
	"opened_at" timestamp with time zone,
	CONSTRAINT "workspace_app_browsers_need" UNIQUE("app_id","need")
);
--> statement-breakpoint
CREATE TABLE "workspace_app_visits" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"execution_id" uuid NOT NULL,
	"step_id" uuid NOT NULL,
	"claim" uuid NOT NULL,
	"need" text NOT NULL,
	"machine_id" uuid NOT NULL,
	"sites" jsonb NOT NULL,
	"kept" boolean DEFAULT false NOT NULL,
	"commands" integer DEFAULT 0 NOT NULL,
	"opened_at" timestamp with time zone,
	"used_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	"ending" text,
	"is_there" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
ALTER TABLE "workspace_app_execution_logs" ADD COLUMN "visits" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_app_browsers" ADD CONSTRAINT "workspace_app_browsers_app_id_workspace_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_browsers" ADD CONSTRAINT "workspace_app_browsers_approved_by_user_id_users_id_fk" FOREIGN KEY ("approved_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_browsers" ADD CONSTRAINT "workspace_app_browsers_machine_fk" FOREIGN KEY ("org_id","machine_id") REFERENCES "public"."machines"("org_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_visits" ADD CONSTRAINT "workspace_app_visits_org_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_visits" ADD CONSTRAINT "workspace_app_visits_app_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_visits" ADD CONSTRAINT "workspace_app_visits_execution_fk" FOREIGN KEY ("execution_id") REFERENCES "public"."workspace_app_executions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "workspace_app_browsers_machine" ON "workspace_app_browsers" USING btree ("org_id","machine_id");--> statement-breakpoint
CREATE INDEX "workspace_app_visits_there" ON "workspace_app_visits" USING btree ("app_id") WHERE "workspace_app_visits"."is_there";--> statement-breakpoint
CREATE INDEX "workspace_app_visits_execution" ON "workspace_app_visits" USING btree ("execution_id");--> statement-breakpoint
CREATE INDEX "workspace_app_visits_org" ON "workspace_app_visits" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_visits_app" ON "workspace_app_visits" USING btree ("app_id");