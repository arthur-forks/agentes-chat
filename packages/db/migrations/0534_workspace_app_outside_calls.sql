CREATE TABLE "workspace_app_outside_calls" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"step_id" uuid,
	"host" text NOT NULL,
	"method" text NOT NULL,
	"status" integer,
	"error" text,
	"sent_bytes" bigint NOT NULL,
	"received_bytes" bigint NOT NULL,
	"ms" integer NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "workspace_app_outside_calls" ADD CONSTRAINT "workspace_app_outside_calls_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_outside_calls" ADD CONSTRAINT "workspace_app_outside_calls_app_id_workspace_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "workspace_app_outside_calls_app_id_id_index" ON "workspace_app_outside_calls" USING btree ("app_id","id");--> statement-breakpoint
CREATE INDEX "workspace_app_outside_calls_org_id_index" ON "workspace_app_outside_calls" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_outside_calls_at_index" ON "workspace_app_outside_calls" USING btree ("at");