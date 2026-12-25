CREATE TABLE "workspace_app_bound_people" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"need" text NOT NULL,
	"user_id" text NOT NULL,
	"approved_by_user_id" text,
	"approved_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_app_bound_people_need" UNIQUE("app_id","need")
);
--> statement-breakpoint
CREATE TABLE "workspace_app_hand_offs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"execution_id" uuid NOT NULL,
	"visit_id" uuid NOT NULL,
	"need" text NOT NULL,
	"doing" text NOT NULL,
	"channel_id" uuid,
	"message_id" uuid,
	"person_user_id" text,
	"state" text DEFAULT 'waiting' NOT NULL,
	"why" text,
	"due_at" timestamp with time zone NOT NULL,
	"controller_user_id" text,
	"taken_at" timestamp with time zone,
	"seen_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "workspace_app_assignments" ADD COLUMN "visit_id" uuid;--> statement-breakpoint
ALTER TABLE "workspace_app_execution_steps" ADD COLUMN "waits_for_hand_off" uuid;--> statement-breakpoint
ALTER TABLE "workspace_app_visits" ADD COLUMN "held" text;--> statement-breakpoint
ALTER TABLE "workspace_app_visits" ADD COLUMN "held_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "workspace_app_visits" ADD COLUMN "held_ms" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_app_bound_people" ADD CONSTRAINT "workspace_app_bound_people_app_id_workspace_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_bound_people" ADD CONSTRAINT "workspace_app_bound_people_approved_by_user_id_users_id_fk" FOREIGN KEY ("approved_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_bound_people" ADD CONSTRAINT "workspace_app_bound_people_member_fk" FOREIGN KEY ("org_id","user_id") REFERENCES "public"."organization_members"("org_id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_hand_offs" ADD CONSTRAINT "workspace_app_hand_offs_person_user_id_users_id_fk" FOREIGN KEY ("person_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_hand_offs" ADD CONSTRAINT "workspace_app_hand_offs_controller_user_id_users_id_fk" FOREIGN KEY ("controller_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_hand_offs" ADD CONSTRAINT "workspace_app_hand_offs_app_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_hand_offs" ADD CONSTRAINT "workspace_app_hand_offs_execution_fk" FOREIGN KEY ("execution_id") REFERENCES "public"."workspace_app_executions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_hand_offs" ADD CONSTRAINT "workspace_app_hand_offs_visit_fk" FOREIGN KEY ("visit_id") REFERENCES "public"."workspace_app_visits"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_hand_offs" ADD CONSTRAINT "workspace_app_hand_offs_channel_fk" FOREIGN KEY ("org_id","channel_id") REFERENCES "public"."channels"("org_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "workspace_app_bound_people_user" ON "workspace_app_bound_people" USING btree ("org_id","user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "workspace_app_hand_offs_open" ON "workspace_app_hand_offs" USING btree ("visit_id") WHERE "workspace_app_hand_offs"."state" in ('waiting', 'held');--> statement-breakpoint
CREATE INDEX "workspace_app_hand_offs_visit" ON "workspace_app_hand_offs" USING btree ("visit_id");--> statement-breakpoint
CREATE INDEX "workspace_app_hand_offs_execution" ON "workspace_app_hand_offs" USING btree ("execution_id");--> statement-breakpoint
CREATE INDEX "workspace_app_hand_offs_app" ON "workspace_app_hand_offs" USING btree ("app_id");--> statement-breakpoint
CREATE INDEX "workspace_app_hand_offs_org" ON "workspace_app_hand_offs" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_hand_offs_channel" ON "workspace_app_hand_offs" USING btree ("org_id","channel_id");--> statement-breakpoint
CREATE INDEX "workspace_app_hand_offs_message" ON "workspace_app_hand_offs" USING btree ("message_id");--> statement-breakpoint
CREATE INDEX "workspace_app_assignments_visit" ON "workspace_app_assignments" USING btree ("visit_id") WHERE "workspace_app_assignments"."visit_id" is not null;--> statement-breakpoint
CREATE INDEX "workspace_app_execution_steps_waits_for_hand_off" ON "workspace_app_execution_steps" USING btree ("waits_for_hand_off") WHERE "workspace_app_execution_steps"."state" = 'open' and "workspace_app_execution_steps"."waits_for_hand_off" is not null;