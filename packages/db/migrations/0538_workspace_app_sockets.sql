CREATE TABLE "workspace_app_sockets" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"host" text NOT NULL,
	"opened_in" text NOT NULL,
	"opened_by" text NOT NULL,
	"step_id" uuid,
	"listener_id" uuid,
	"opened_at" timestamp with time zone DEFAULT now() NOT NULL,
	"closed_at" timestamp with time zone,
	"code" integer,
	"reason" text,
	"closed_by" text,
	"received_messages" bigint DEFAULT 0 NOT NULL,
	"received_bytes" bigint DEFAULT 0 NOT NULL,
	"sent_messages" bigint DEFAULT 0 NOT NULL,
	"sent_bytes" bigint DEFAULT 0 NOT NULL,
	"seen_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "workspace_app_sockets" ADD CONSTRAINT "workspace_app_sockets_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_sockets" ADD CONSTRAINT "workspace_app_sockets_app_id_workspace_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "workspace_app_sockets_app_id_id_index" ON "workspace_app_sockets" USING btree ("app_id","id");--> statement-breakpoint
CREATE INDEX "workspace_app_sockets_open" ON "workspace_app_sockets" USING btree ("app_id","id") WHERE "workspace_app_sockets"."closed_at" is null;--> statement-breakpoint
CREATE INDEX "workspace_app_sockets_step" ON "workspace_app_sockets" USING btree ("step_id","id") WHERE "workspace_app_sockets"."step_id" is not null;--> statement-breakpoint
CREATE INDEX "workspace_app_sockets_listener" ON "workspace_app_sockets" USING btree ("listener_id","id") WHERE "workspace_app_sockets"."listener_id" is not null;--> statement-breakpoint
CREATE INDEX "workspace_app_sockets_org_id_index" ON "workspace_app_sockets" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_sockets_closed_at_index" ON "workspace_app_sockets" USING btree ("closed_at");