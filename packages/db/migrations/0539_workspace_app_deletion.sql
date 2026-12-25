ALTER TABLE "workspace_apps" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "workspace_apps" ADD COLUMN "erase_from" timestamp with time zone;