CREATE TABLE "workspace_app_stored_files" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid,
	"path" text collate "C" NOT NULL,
	"state" text NOT NULL,
	"size" bigint NOT NULL,
	"content_type" text NOT NULL,
	"width" integer,
	"height" integer,
	"sha256" text NOT NULL,
	"crc" bigint NOT NULL,
	"storage_config_id" uuid,
	"blob_key" text NOT NULL,
	"store_upload_id" text,
	"part_size" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"beat_at" timestamp with time zone DEFAULT now() NOT NULL,
	"drop_after" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "workspace_app_stored_hours" (
	"app_id" uuid NOT NULL,
	"hour" timestamp with time zone NOT NULL,
	"org_id" uuid NOT NULL,
	"bytes" bigint NOT NULL,
	"platform_bytes" bigint NOT NULL,
	CONSTRAINT "workspace_app_stored_hours_app_id_hour_pk" PRIMARY KEY("app_id","hour")
);
--> statement-breakpoint
CREATE TABLE "workspace_app_stored_totals" (
	"app_id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"files" integer DEFAULT 0 NOT NULL,
	"platform_bytes" bigint DEFAULT 0 NOT NULL,
	"own_bytes" bigint DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "workspace_app_stored_files" ADD CONSTRAINT "workspace_app_stored_files_org_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_stored_files" ADD CONSTRAINT "workspace_app_stored_files_app_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_stored_hours" ADD CONSTRAINT "workspace_app_stored_hours_app_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_stored_hours" ADD CONSTRAINT "workspace_app_stored_hours_org_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_stored_totals" ADD CONSTRAINT "workspace_app_stored_totals_app_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_stored_totals" ADD CONSTRAINT "workspace_app_stored_totals_org_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "workspace_app_stored_files_path" ON "workspace_app_stored_files" USING btree ("app_id","path") WHERE "workspace_app_stored_files"."state" = 'live';--> statement-breakpoint
CREATE INDEX "workspace_app_stored_files_writing" ON "workspace_app_stored_files" USING btree ("org_id","beat_at") WHERE "workspace_app_stored_files"."state" = 'writing';--> statement-breakpoint
CREATE INDEX "workspace_app_stored_files_dropped" ON "workspace_app_stored_files" USING btree ("drop_after") WHERE "workspace_app_stored_files"."state" = 'dropped';--> statement-breakpoint
CREATE INDEX "workspace_app_stored_files_left" ON "workspace_app_stored_files" USING btree ("id") WHERE "workspace_app_stored_files"."app_id" is null;--> statement-breakpoint
CREATE INDEX "workspace_app_stored_files_org" ON "workspace_app_stored_files" USING btree ("org_id","storage_config_id");--> statement-breakpoint
CREATE INDEX "workspace_app_stored_hours_org" ON "workspace_app_stored_hours" USING btree ("org_id","hour");--> statement-breakpoint
CREATE INDEX "workspace_app_stored_totals_org" ON "workspace_app_stored_totals" USING btree ("org_id");