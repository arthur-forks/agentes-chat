ALTER TABLE "support_requests" ADD COLUMN "app_id" uuid;--> statement-breakpoint
ALTER TABLE "workspace_apps" ADD COLUMN "operator_hold_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "workspace_apps" ADD COLUMN "operator_hold_reason" text;--> statement-breakpoint
ALTER TABLE "workspace_apps" ADD COLUMN "operator_hold_notice" text;--> statement-breakpoint
CREATE INDEX "workspace_apps_held" ON "workspace_apps" USING btree ("org_id") WHERE "workspace_apps"."operator_hold_at" is not null;