CREATE TABLE "workspace_app_voice_uses" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid,
	"duration_ms" integer NOT NULL,
	"engine" text,
	"cost_nano_usd" bigint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "workspace_app_stored_files" ADD COLUMN "duration_ms" integer;--> statement-breakpoint
ALTER TABLE "workspace_app_stored_files" ADD COLUMN "words" text;--> statement-breakpoint
ALTER TABLE "workspace_app_stored_files" ADD COLUMN "words_failed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_app_stored_files" ADD COLUMN "words_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "workspace_app_voice_uses" ADD CONSTRAINT "workspace_app_voice_uses_org_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_voice_uses" ADD CONSTRAINT "workspace_app_voice_uses_app_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "workspace_app_voice_uses_org" ON "workspace_app_voice_uses" USING btree ("org_id","created_at");--> statement-breakpoint
CREATE INDEX "workspace_app_voice_uses_app" ON "workspace_app_voice_uses" USING btree ("app_id");