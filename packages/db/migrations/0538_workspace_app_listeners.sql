CREATE TABLE "workspace_app_listener_endings" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"listener_id" uuid NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone NOT NULL,
	"reason" text NOT NULL,
	"said" text,
	"error" jsonb
);
--> statement-breakpoint
CREATE TABLE "workspace_app_listener_logs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"listener_id" uuid NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"lines" jsonb NOT NULL,
	"bytes" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workspace_app_listener_reach" (
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"name" text NOT NULL,
	"approved_by_user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_app_listener_reach_pk" PRIMARY KEY("app_id","name")
);
--> statement-breakpoint
CREATE TABLE "workspace_app_listener_sends" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"listener_id" uuid NOT NULL,
	"holder" uuid NOT NULL,
	"message" text NOT NULL,
	"answer" text,
	"taken_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workspace_app_listeners" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"name" text NOT NULL,
	"key" text NOT NULL,
	"declared" boolean DEFAULT true NOT NULL,
	"stopped_at" timestamp with time zone,
	"stopped_by" text,
	"stop_reason" text,
	"halted_at" timestamp with time zone,
	"halted_for" text,
	"reminded_at" timestamp with time zone,
	"due_at" timestamp with time zone,
	"starts_for" text DEFAULT 'started' NOT NULL,
	"ended_in_a_row" integer DEFAULT 0 NOT NULL,
	"restarts" boolean DEFAULT false NOT NULL,
	"generation" bigint DEFAULT 0 NOT NULL,
	"holder" uuid,
	"lease_until" timestamp with time zone,
	"version_id" uuid,
	"claimed_at" timestamp with time zone,
	"up_at" timestamp with time zone,
	"status" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_app_listeners_key" UNIQUE("app_id","name","key")
);
--> statement-breakpoint
ALTER TABLE "workspace_apps" ADD COLUMN "listeners_halted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "workspace_app_listener_endings" ADD CONSTRAINT "workspace_app_listener_endings_org_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_listener_endings" ADD CONSTRAINT "workspace_app_listener_endings_app_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_listener_endings" ADD CONSTRAINT "workspace_app_listener_endings_listener_fk" FOREIGN KEY ("listener_id") REFERENCES "public"."workspace_app_listeners"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_listener_logs" ADD CONSTRAINT "workspace_app_listener_logs_org_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_listener_logs" ADD CONSTRAINT "workspace_app_listener_logs_app_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_listener_logs" ADD CONSTRAINT "workspace_app_listener_logs_listener_fk" FOREIGN KEY ("listener_id") REFERENCES "public"."workspace_app_listeners"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_listener_reach" ADD CONSTRAINT "workspace_app_listener_reach_org_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_listener_reach" ADD CONSTRAINT "workspace_app_listener_reach_app_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_listener_reach" ADD CONSTRAINT "workspace_app_listener_reach_by_fk" FOREIGN KEY ("approved_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_listener_sends" ADD CONSTRAINT "workspace_app_listener_sends_org_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_listener_sends" ADD CONSTRAINT "workspace_app_listener_sends_listener_fk" FOREIGN KEY ("listener_id") REFERENCES "public"."workspace_app_listeners"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_listeners" ADD CONSTRAINT "workspace_app_listeners_org_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_listeners" ADD CONSTRAINT "workspace_app_listeners_app_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "workspace_app_listener_endings_listed" ON "workspace_app_listener_endings" USING btree ("listener_id","id");--> statement-breakpoint
CREATE INDEX "workspace_app_listener_endings_ended" ON "workspace_app_listener_endings" USING btree ("ended_at");--> statement-breakpoint
CREATE INDEX "workspace_app_listener_endings_app" ON "workspace_app_listener_endings" USING btree ("app_id");--> statement-breakpoint
CREATE INDEX "workspace_app_listener_endings_org" ON "workspace_app_listener_endings" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_listener_logs_listed" ON "workspace_app_listener_logs" USING btree ("listener_id","id");--> statement-breakpoint
CREATE INDEX "workspace_app_listener_logs_app" ON "workspace_app_listener_logs" USING btree ("app_id","id");--> statement-breakpoint
CREATE INDEX "workspace_app_listener_logs_at" ON "workspace_app_listener_logs" USING btree ("at");--> statement-breakpoint
CREATE INDEX "workspace_app_listener_logs_org" ON "workspace_app_listener_logs" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_listener_reach_org" ON "workspace_app_listener_reach" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_listener_sends_waiting" ON "workspace_app_listener_sends" USING btree ("holder") WHERE "workspace_app_listener_sends"."taken_at" is null;--> statement-breakpoint
CREATE INDEX "workspace_app_listener_sends_listener" ON "workspace_app_listener_sends" USING btree ("listener_id");--> statement-breakpoint
CREATE INDEX "workspace_app_listener_sends_made" ON "workspace_app_listener_sends" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "workspace_app_listener_sends_org" ON "workspace_app_listener_sends" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_listeners_due" ON "workspace_app_listeners" USING btree ("due_at") WHERE "workspace_app_listeners"."due_at" is not null;--> statement-breakpoint
CREATE INDEX "workspace_app_listeners_held" ON "workspace_app_listeners" USING btree ("holder") WHERE "workspace_app_listeners"."holder" is not null;--> statement-breakpoint
CREATE INDEX "workspace_app_listeners_halted" ON "workspace_app_listeners" USING btree ("app_id") WHERE "workspace_app_listeners"."halted_at" is not null;--> statement-breakpoint
CREATE INDEX "workspace_app_listeners_org" ON "workspace_app_listeners" USING btree ("org_id");