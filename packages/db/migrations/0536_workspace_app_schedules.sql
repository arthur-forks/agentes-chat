CREATE TABLE "workspace_app_schedule_firings" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"schedule_id" uuid NOT NULL,
	"slot" timestamp with time zone NOT NULL,
	"missed" integer NOT NULL,
	"skipped" integer DEFAULT 0 NOT NULL,
	"state" text NOT NULL,
	"why" text,
	"started_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	"ms" integer,
	"error" jsonb,
	"attempts" integer DEFAULT 0 NOT NULL,
	"due_at" timestamp with time zone,
	"queued_at" timestamp with time zone,
	"claim" uuid,
	"failed" boolean,
	CONSTRAINT "workspace_app_schedule_firings_slot" UNIQUE("schedule_id","slot")
);
--> statement-breakpoint
CREATE TABLE "workspace_app_schedules" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"name" text NOT NULL,
	"timing" jsonb,
	"next_at" timestamp with time zone,
	"offset_ms" integer NOT NULL,
	"due_at" timestamp with time zone,
	"off_at" timestamp with time zone,
	"paused_at" timestamp with time zone,
	"failed_in_a_row" integer DEFAULT 0 NOT NULL,
	"failed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_app_schedules_name" UNIQUE("app_id","name")
);
--> statement-breakpoint
ALTER TABLE "workspace_app_executions" ADD COLUMN "firing_id" uuid;--> statement-breakpoint
ALTER TABLE "workspace_app_schedule_firings" ADD CONSTRAINT "workspace_app_schedule_firings_org_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_schedule_firings" ADD CONSTRAINT "workspace_app_schedule_firings_app_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_schedule_firings" ADD CONSTRAINT "workspace_app_schedule_firings_schedule_fk" FOREIGN KEY ("schedule_id") REFERENCES "public"."workspace_app_schedules"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_schedules" ADD CONSTRAINT "workspace_app_schedules_org_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_schedules" ADD CONSTRAINT "workspace_app_schedules_app_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "workspace_app_schedule_firings_going" ON "workspace_app_schedule_firings" USING btree ("schedule_id") WHERE "workspace_app_schedule_firings"."state" = 'going';--> statement-breakpoint
CREATE INDEX "workspace_app_schedule_firings_listed" ON "workspace_app_schedule_firings" USING btree ("schedule_id","id");--> statement-breakpoint
CREATE INDEX "workspace_app_schedule_firings_places" ON "workspace_app_schedule_firings" USING btree ("app_id") WHERE "workspace_app_schedule_firings"."queued_at" is not null;--> statement-breakpoint
CREATE INDEX "workspace_app_schedule_firings_due" ON "workspace_app_schedule_firings" USING btree ("due_at") WHERE "workspace_app_schedule_firings"."state" = 'going' and "workspace_app_schedule_firings"."queued_at" is null;--> statement-breakpoint
CREATE INDEX "workspace_app_schedule_firings_unjudged" ON "workspace_app_schedule_firings" USING btree ("id") WHERE "workspace_app_schedule_firings"."state" = 'done' and "workspace_app_schedule_firings"."failed" is null;--> statement-breakpoint
CREATE INDEX "workspace_app_schedule_firings_ended" ON "workspace_app_schedule_firings" USING btree ("ended_at");--> statement-breakpoint
CREATE INDEX "workspace_app_schedule_firings_app" ON "workspace_app_schedule_firings" USING btree ("app_id");--> statement-breakpoint
CREATE INDEX "workspace_app_schedule_firings_org" ON "workspace_app_schedule_firings" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_schedules_due" ON "workspace_app_schedules" USING btree ("due_at") WHERE "workspace_app_schedules"."due_at" is not null;--> statement-breakpoint
CREATE INDEX "workspace_app_schedules_owed" ON "workspace_app_schedules" USING btree ("app_id") WHERE "workspace_app_schedules"."next_at" is not null and "workspace_app_schedules"."due_at" is null and "workspace_app_schedules"."paused_at" is null;--> statement-breakpoint
CREATE INDEX "workspace_app_schedules_failing" ON "workspace_app_schedules" USING btree ("app_id") WHERE "workspace_app_schedules"."failed_at" is not null;--> statement-breakpoint
CREATE INDEX "workspace_app_schedules_org" ON "workspace_app_schedules" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_executions_firing" ON "workspace_app_executions" USING btree ("firing_id","id") WHERE "workspace_app_executions"."firing_id" is not null;