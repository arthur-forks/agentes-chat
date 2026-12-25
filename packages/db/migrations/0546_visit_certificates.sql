ALTER TABLE "workspace_app_browsers" ADD COLUMN "certificates" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_app_visits" ADD COLUMN "account_key" text;--> statement-breakpoint
ALTER TABLE "workspace_app_visits" ADD COLUMN "certificate_account_id" uuid;