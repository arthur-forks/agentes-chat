ALTER TABLE "organizations" ADD COLUMN "apps_paused_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "workspace_apps" ADD COLUMN "paused_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "workspace_apps" ADD COLUMN "paused_by_user_id" text;--> statement-breakpoint
ALTER TABLE "workspace_apps" ADD COLUMN "killed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "workspace_apps" ADD COLUMN "resumed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "workspace_apps" ADD COLUMN "owner_left_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "workspace_apps" ADD COLUMN "archived_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "workspace_apps" ADD COLUMN "archived_by_user_id" text;--> statement-breakpoint
ALTER TABLE "workspace_apps" ADD COLUMN "noted_pauses" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_apps" ADD CONSTRAINT "workspace_apps_paused_by_user_id_users_id_fk" FOREIGN KEY ("paused_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_apps" ADD CONSTRAINT "workspace_apps_archived_by_user_id_users_id_fk" FOREIGN KEY ("archived_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;