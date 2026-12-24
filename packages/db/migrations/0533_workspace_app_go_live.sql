ALTER TABLE "workspace_app_versions" ADD COLUMN "held" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_app_versions" ADD COLUMN "live_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "workspace_app_versions" ADD COLUMN "needed_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "workspace_apps" ADD COLUMN "goes_live_alone" boolean DEFAULT false NOT NULL;