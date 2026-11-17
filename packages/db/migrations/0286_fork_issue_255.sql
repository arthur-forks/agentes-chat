ALTER TABLE "agents" ADD COLUMN "unasked_risks" jsonb;--> statement-breakpoint
ALTER TABLE "organization_settings" ADD COLUMN "unasked_risks" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "connector_connections" ADD COLUMN "trusted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "custom_tools" ADD COLUMN "freed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "approvals" ADD COLUMN "server_request" jsonb;