CREATE TABLE "workspace_app_execution_events" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "workspace_app_execution_events_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"org_id" uuid NOT NULL,
	"execution_id" uuid NOT NULL,
	"name" text NOT NULL,
	"payload" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workspace_app_execution_steps" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"execution_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"nth" integer NOT NULL,
	"state" text DEFAULT 'open' NOT NULL,
	"seq" integer,
	"options" jsonb,
	"due_at" timestamp with time zone,
	"waits_for" uuid,
	"result" text,
	"error" jsonb,
	"tries" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	CONSTRAINT "workspace_app_execution_steps_which" UNIQUE("execution_id","kind","name","nth")
);
--> statement-breakpoint
CREATE TABLE "workspace_app_execution_work" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"execution_id" uuid NOT NULL,
	"step_id" uuid,
	"due_at" timestamp with time zone DEFAULT now() NOT NULL,
	"queued_at" timestamp with time zone,
	"claim" uuid,
	"claimed_at" timestamp with time zone,
	"solo" boolean DEFAULT false NOT NULL,
	"begun" integer DEFAULT 0 NOT NULL,
	"failures" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workspace_app_executions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"name" text NOT NULL,
	"key" text,
	"title" text,
	"link" text,
	"input" text NOT NULL,
	"started_by" jsonb NOT NULL,
	"parent_id" uuid,
	"alone" boolean DEFAULT false NOT NULL,
	"at_once" integer,
	"per" text,
	"state" text NOT NULL,
	"halt" jsonb,
	"result" text,
	"seq" integer DEFAULT 0 NOT NULL,
	"steps" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"starts_at" timestamp with time zone DEFAULT now() NOT NULL,
	"began_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	CONSTRAINT "workspace_app_executions_key" UNIQUE("app_id","name","key")
);
--> statement-breakpoint
CREATE TABLE "workspace_app_step_receipts" (
	"step_id" uuid NOT NULL,
	"what" uuid NOT NULL,
	"org_id" uuid NOT NULL,
	"answer" text NOT NULL,
	CONSTRAINT "workspace_app_step_receipts_step_id_what_pk" PRIMARY KEY("step_id","what")
);
--> statement-breakpoint
ALTER TABLE "workspace_app_execution_events" ADD CONSTRAINT "workspace_app_execution_events_org_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_execution_events" ADD CONSTRAINT "workspace_app_execution_events_execution_fk" FOREIGN KEY ("execution_id") REFERENCES "public"."workspace_app_executions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_execution_steps" ADD CONSTRAINT "workspace_app_execution_steps_org_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_execution_steps" ADD CONSTRAINT "workspace_app_execution_steps_execution_fk" FOREIGN KEY ("execution_id") REFERENCES "public"."workspace_app_executions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_execution_work" ADD CONSTRAINT "workspace_app_execution_work_org_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_execution_work" ADD CONSTRAINT "workspace_app_execution_work_app_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_execution_work" ADD CONSTRAINT "workspace_app_execution_work_execution_fk" FOREIGN KEY ("execution_id") REFERENCES "public"."workspace_app_executions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_execution_work" ADD CONSTRAINT "workspace_app_execution_work_step_fk" FOREIGN KEY ("step_id") REFERENCES "public"."workspace_app_execution_steps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_executions" ADD CONSTRAINT "workspace_app_executions_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_executions" ADD CONSTRAINT "workspace_app_executions_parent_id_workspace_app_executions_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."workspace_app_executions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_executions" ADD CONSTRAINT "workspace_app_executions_app_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_executions" ADD CONSTRAINT "workspace_app_executions_version_fk" FOREIGN KEY ("version_id") REFERENCES "public"."workspace_app_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_step_receipts" ADD CONSTRAINT "workspace_app_step_receipts_step_fk" FOREIGN KEY ("step_id") REFERENCES "public"."workspace_app_execution_steps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_step_receipts" ADD CONSTRAINT "workspace_app_step_receipts_org_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "workspace_app_execution_events_name" ON "workspace_app_execution_events" USING btree ("execution_id","name","id");--> statement-breakpoint
CREATE INDEX "workspace_app_execution_events_org" ON "workspace_app_execution_events" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_execution_steps_seq" ON "workspace_app_execution_steps" USING btree ("execution_id","seq");--> statement-breakpoint
CREATE INDEX "workspace_app_execution_steps_due" ON "workspace_app_execution_steps" USING btree ("due_at") WHERE "workspace_app_execution_steps"."state" = 'open' and "workspace_app_execution_steps"."due_at" is not null;--> statement-breakpoint
CREATE INDEX "workspace_app_execution_steps_waits_for" ON "workspace_app_execution_steps" USING btree ("waits_for") WHERE "workspace_app_execution_steps"."state" = 'open' and "workspace_app_execution_steps"."waits_for" is not null;--> statement-breakpoint
CREATE INDEX "workspace_app_execution_steps_org" ON "workspace_app_execution_steps" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_execution_work_line" ON "workspace_app_execution_work" USING btree ("app_id","execution_id","due_at") WHERE "workspace_app_execution_work"."queued_at" is null;--> statement-breakpoint
CREATE INDEX "workspace_app_execution_work_due" ON "workspace_app_execution_work" USING btree ("app_id","due_at") WHERE "workspace_app_execution_work"."queued_at" is null;--> statement-breakpoint
CREATE INDEX "workspace_app_execution_work_queued" ON "workspace_app_execution_work" USING btree ("app_id","queued_at") WHERE "workspace_app_execution_work"."queued_at" is not null;--> statement-breakpoint
CREATE INDEX "workspace_app_execution_work_solo" ON "workspace_app_execution_work" USING btree ("app_id") WHERE "workspace_app_execution_work"."solo";--> statement-breakpoint
CREATE INDEX "workspace_app_execution_work_execution" ON "workspace_app_execution_work" USING btree ("execution_id");--> statement-breakpoint
CREATE INDEX "workspace_app_execution_work_step" ON "workspace_app_execution_work" USING btree ("step_id");--> statement-breakpoint
CREATE INDEX "workspace_app_execution_work_org" ON "workspace_app_execution_work" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_executions_started" ON "workspace_app_executions" USING btree ("app_id","created_at");--> statement-breakpoint
CREATE INDEX "workspace_app_executions_listed" ON "workspace_app_executions" USING btree ("app_id","name","id");--> statement-breakpoint
CREATE INDEX "workspace_app_executions_in_flight" ON "workspace_app_executions" USING btree ("app_id") WHERE "workspace_app_executions"."ended_at" is null;--> statement-breakpoint
CREATE INDEX "workspace_app_executions_begun" ON "workspace_app_executions" USING btree ("app_id","name","per") WHERE "workspace_app_executions"."began_at" is not null and "workspace_app_executions"."ended_at" is null and "workspace_app_executions"."state" <> 'halted';--> statement-breakpoint
CREATE INDEX "workspace_app_executions_to_begin" ON "workspace_app_executions" USING btree ("starts_at","id") WHERE "workspace_app_executions"."began_at" is null and "workspace_app_executions"."ended_at" is null;--> statement-breakpoint
CREATE INDEX "workspace_app_executions_line" ON "workspace_app_executions" USING btree ("app_id","name","per","starts_at","id") WHERE "workspace_app_executions"."began_at" is null and "workspace_app_executions"."ended_at" is null;--> statement-breakpoint
CREATE INDEX "workspace_app_executions_oldest" ON "workspace_app_executions" USING btree ("starts_at") WHERE "workspace_app_executions"."ended_at" is null and "workspace_app_executions"."state" <> 'halted';--> statement-breakpoint
CREATE INDEX "workspace_app_executions_version" ON "workspace_app_executions" USING btree ("version_id");--> statement-breakpoint
CREATE INDEX "workspace_app_executions_parent" ON "workspace_app_executions" USING btree ("parent_id");--> statement-breakpoint
CREATE INDEX "workspace_app_executions_org" ON "workspace_app_executions" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_step_receipts_org" ON "workspace_app_step_receipts" USING btree ("org_id");