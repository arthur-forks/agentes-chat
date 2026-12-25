CREATE TABLE "workspace_app_agent_shares" (
	"app_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"org_id" uuid NOT NULL,
	"is_on" boolean NOT NULL,
	"share" integer NOT NULL,
	"level" text NOT NULL,
	"changed_by_user_id" text,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_app_agent_shares_app_id_agent_id_pk" PRIMARY KEY("app_id","agent_id")
);
--> statement-breakpoint
CREATE TABLE "workspace_app_agent_spends" (
	"app_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"org_id" uuid NOT NULL,
	"period_start" date NOT NULL,
	"spent_nano_usd" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "workspace_app_agent_spends_app_id_agent_id_period_start_pk" PRIMARY KEY("app_id","agent_id","period_start")
);
--> statement-breakpoint
CREATE TABLE "workspace_app_agents" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"need" text NOT NULL,
	"agent_id" uuid NOT NULL,
	"level" text NOT NULL,
	"approved_by_user_id" text,
	"approved_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_app_agents_need" UNIQUE("app_id","need")
);
--> statement-breakpoint
CREATE TABLE "workspace_app_assignments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"execution_id" uuid NOT NULL,
	"step_id" uuid NOT NULL,
	"need" text NOT NULL,
	"agent_id" uuid,
	"person_user_id" text,
	"brief" text NOT NULL,
	"files" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"answer_schema" text,
	"cap_nano_usd" bigint,
	"spent_nano_usd" bigint DEFAULT 0 NOT NULL,
	"state" text NOT NULL,
	"why" text,
	"answer" text,
	"answer_files" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"misfits" integer DEFAULT 0 NOT NULL,
	"begun" integer DEFAULT 0 NOT NULL,
	"run_id" uuid,
	"cut_at" timestamp with time zone,
	"wait_ms" bigint,
	"is_cleared" boolean DEFAULT false NOT NULL,
	"stopped_by_user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"ended_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "budget_reservations" ADD COLUMN "assignment_id" uuid;--> statement-breakpoint
ALTER TABLE "workspace_app_execution_steps" ADD COLUMN "waits_for_assignment" uuid;--> statement-breakpoint
ALTER TABLE "workspace_app_agent_shares" ADD CONSTRAINT "workspace_app_agent_shares_app_id_workspace_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_agent_shares" ADD CONSTRAINT "workspace_app_agent_shares_changed_by_user_id_users_id_fk" FOREIGN KEY ("changed_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_agent_shares" ADD CONSTRAINT "workspace_app_agent_shares_agent_fk" FOREIGN KEY ("org_id","agent_id") REFERENCES "public"."agents"("org_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_agent_spends" ADD CONSTRAINT "workspace_app_agent_spends_app_id_workspace_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_agent_spends" ADD CONSTRAINT "workspace_app_agent_spends_agent_fk" FOREIGN KEY ("org_id","agent_id") REFERENCES "public"."agents"("org_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_agents" ADD CONSTRAINT "workspace_app_agents_app_id_workspace_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_agents" ADD CONSTRAINT "workspace_app_agents_approved_by_user_id_users_id_fk" FOREIGN KEY ("approved_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_agents" ADD CONSTRAINT "workspace_app_agents_agent_fk" FOREIGN KEY ("org_id","agent_id") REFERENCES "public"."agents"("org_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_assignments" ADD CONSTRAINT "workspace_app_assignments_person_user_id_users_id_fk" FOREIGN KEY ("person_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_assignments" ADD CONSTRAINT "workspace_app_assignments_stopped_by_user_id_users_id_fk" FOREIGN KEY ("stopped_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_assignments" ADD CONSTRAINT "workspace_app_assignments_app_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_assignments" ADD CONSTRAINT "workspace_app_assignments_execution_fk" FOREIGN KEY ("execution_id") REFERENCES "public"."workspace_app_executions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_assignments" ADD CONSTRAINT "workspace_app_assignments_step_fk" FOREIGN KEY ("step_id") REFERENCES "public"."workspace_app_execution_steps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_assignments" ADD CONSTRAINT "workspace_app_assignments_agent_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "workspace_app_agent_shares_agent" ON "workspace_app_agent_shares" USING btree ("org_id","agent_id");--> statement-breakpoint
CREATE INDEX "workspace_app_agent_spends_agent" ON "workspace_app_agent_spends" USING btree ("org_id","agent_id","period_start");--> statement-breakpoint
CREATE INDEX "workspace_app_agents_agent" ON "workspace_app_agents" USING btree ("org_id","agent_id");--> statement-breakpoint
CREATE INDEX "workspace_app_assignments_line" ON "workspace_app_assignments" USING btree ("app_id","agent_id","id") WHERE "workspace_app_assignments"."state" in ('waiting', 'running');--> statement-breakpoint
CREATE INDEX "workspace_app_assignments_to_clear" ON "workspace_app_assignments" USING btree ("app_id") WHERE "workspace_app_assignments"."state" not in ('waiting', 'running') and not "workspace_app_assignments"."is_cleared";--> statement-breakpoint
CREATE INDEX "workspace_app_assignments_run" ON "workspace_app_assignments" USING btree ("run_id") WHERE "workspace_app_assignments"."run_id" is not null;--> statement-breakpoint
CREATE INDEX "workspace_app_assignments_execution" ON "workspace_app_assignments" USING btree ("execution_id");--> statement-breakpoint
CREATE INDEX "workspace_app_assignments_step" ON "workspace_app_assignments" USING btree ("step_id");--> statement-breakpoint
CREATE INDEX "workspace_app_assignments_agent" ON "workspace_app_assignments" USING btree ("agent_id");--> statement-breakpoint
CREATE INDEX "workspace_app_assignments_org" ON "workspace_app_assignments" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_execution_steps_waits_for_assignment" ON "workspace_app_execution_steps" USING btree ("waits_for_assignment") WHERE "workspace_app_execution_steps"."state" = 'open' and "workspace_app_execution_steps"."waits_for_assignment" is not null;