ALTER TYPE "public"."channel_kind" ADD VALUE 'app';--> statement-breakpoint
ALTER TABLE "voice_clips" ADD COLUMN "app_ref" jsonb;--> statement-breakpoint
ALTER TABLE "workspace_apps" ADD COLUMN "conversation_channel_id" uuid;--> statement-breakpoint
ALTER TABLE "workspace_apps" ADD COLUMN "conversation_root_id" uuid;--> statement-breakpoint
ALTER TABLE "workspace_apps" ADD CONSTRAINT "workspace_apps_conversation_channel_id_channels_id_fk" FOREIGN KEY ("conversation_channel_id") REFERENCES "public"."channels"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "workspace_apps_conversation" ON "workspace_apps" USING btree ("conversation_channel_id");