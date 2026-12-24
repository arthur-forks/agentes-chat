CREATE TABLE "workspace_app_webhook_bodies" (
	"call_id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"told" text NOT NULL,
	"body" "bytea" NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workspace_app_webhook_calls" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"webhook_id" uuid NOT NULL,
	"state" text NOT NULL,
	"method" text NOT NULL,
	"status" integer NOT NULL,
	"bytes" bigint NOT NULL,
	"body_bytes" bigint NOT NULL,
	"received_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	"ms" integer,
	"times" integer DEFAULT 1 NOT NULL,
	"minute" timestamp with time zone,
	"why" text,
	"error" jsonb,
	"delivery" text,
	"live" boolean DEFAULT true NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"due_at" timestamp with time zone,
	"queued_at" timestamp with time zone,
	"claim" uuid,
	"halted_at" timestamp with time zone,
	"reminded_at" timestamp with time zone,
	"what" text,
	"failed" boolean,
	"judged" integer
);
--> statement-breakpoint
CREATE TABLE "workspace_app_webhook_room" (
	"app_id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"calls" integer NOT NULL,
	"bytes" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workspace_app_webhooks" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"name" text NOT NULL,
	"key_id" uuid NOT NULL,
	"methods" text[] NOT NULL,
	"unsigned" boolean DEFAULT false NOT NULL,
	"approved_at" timestamp with time zone,
	"approved_by_user_id" text,
	"secret_ciphertext" text,
	"wrapped_data_key" text,
	"kek_id" text,
	"secret_made_at" timestamp with time zone,
	"paused_at" timestamp with time zone,
	"judged" integer DEFAULT 0 NOT NULL,
	"resumed_from" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_app_webhooks_name" UNIQUE("app_id","name"),
	CONSTRAINT "workspace_app_webhooks_key" UNIQUE("key_id")
);
--> statement-breakpoint
ALTER TABLE "workspace_app_executions" ADD COLUMN "webhook_call_id" uuid;--> statement-breakpoint
ALTER TABLE "workspace_app_webhook_bodies" ADD CONSTRAINT "workspace_app_webhook_bodies_call_fk" FOREIGN KEY ("call_id") REFERENCES "public"."workspace_app_webhook_calls"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_webhook_bodies" ADD CONSTRAINT "workspace_app_webhook_bodies_org_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_webhook_calls" ADD CONSTRAINT "workspace_app_webhook_calls_org_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_webhook_calls" ADD CONSTRAINT "workspace_app_webhook_calls_app_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_webhook_calls" ADD CONSTRAINT "workspace_app_webhook_calls_webhook_fk" FOREIGN KEY ("webhook_id") REFERENCES "public"."workspace_app_webhooks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_webhook_room" ADD CONSTRAINT "workspace_app_webhook_room_app_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_webhook_room" ADD CONSTRAINT "workspace_app_webhook_room_org_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_webhooks" ADD CONSTRAINT "workspace_app_webhooks_org_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_webhooks" ADD CONSTRAINT "workspace_app_webhooks_app_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_webhooks" ADD CONSTRAINT "workspace_app_webhooks_approved_by_fk" FOREIGN KEY ("approved_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "workspace_app_webhook_bodies_org" ON "workspace_app_webhook_bodies" USING btree ("org_id");--> statement-breakpoint
CREATE UNIQUE INDEX "workspace_app_webhook_calls_delivery" ON "workspace_app_webhook_calls" USING btree ("webhook_id","delivery") WHERE "workspace_app_webhook_calls"."delivery" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "workspace_app_webhook_calls_minute" ON "workspace_app_webhook_calls" USING btree ("webhook_id","minute","why","method") WHERE "workspace_app_webhook_calls"."minute" is not null;--> statement-breakpoint
CREATE INDEX "workspace_app_webhook_calls_listed" ON "workspace_app_webhook_calls" USING btree ("webhook_id","id");--> statement-breakpoint
CREATE INDEX "workspace_app_webhook_calls_line" ON "workspace_app_webhook_calls" USING btree ("webhook_id","live","id") WHERE "workspace_app_webhook_calls"."state" = 'kept' and "workspace_app_webhook_calls"."queued_at" is null;--> statement-breakpoint
CREATE INDEX "workspace_app_webhook_calls_places" ON "workspace_app_webhook_calls" USING btree ("app_id","live") WHERE "workspace_app_webhook_calls"."queued_at" is not null;--> statement-breakpoint
CREATE INDEX "workspace_app_webhook_calls_due" ON "workspace_app_webhook_calls" USING btree ("due_at") WHERE "workspace_app_webhook_calls"."state" = 'kept' and "workspace_app_webhook_calls"."queued_at" is null;--> statement-breakpoint
CREATE INDEX "workspace_app_webhook_calls_halted" ON "workspace_app_webhook_calls" USING btree ("app_id","webhook_id") WHERE "workspace_app_webhook_calls"."state" = 'halted';--> statement-breakpoint
CREATE INDEX "workspace_app_webhook_calls_halted_since" ON "workspace_app_webhook_calls" USING btree ("halted_at") WHERE "workspace_app_webhook_calls"."state" = 'halted';--> statement-breakpoint
CREATE INDEX "workspace_app_webhook_calls_judged" ON "workspace_app_webhook_calls" USING btree ("webhook_id","judged") WHERE "workspace_app_webhook_calls"."judged" is not null;--> statement-breakpoint
CREATE INDEX "workspace_app_webhook_calls_unjudged" ON "workspace_app_webhook_calls" USING btree ("id") WHERE "workspace_app_webhook_calls"."state" = 'handled' and "workspace_app_webhook_calls"."failed" is null;--> statement-breakpoint
CREATE INDEX "workspace_app_webhook_calls_ended" ON "workspace_app_webhook_calls" USING btree ("app_id","ended_at");--> statement-breakpoint
CREATE INDEX "workspace_app_webhook_calls_org" ON "workspace_app_webhook_calls" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_webhook_room_org" ON "workspace_app_webhook_room" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_webhooks_org" ON "workspace_app_webhooks" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_executions_webhook_call" ON "workspace_app_executions" USING btree ("webhook_call_id") WHERE "workspace_app_executions"."webhook_call_id" is not null;