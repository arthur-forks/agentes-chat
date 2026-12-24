-- deploy-safe: one download a person and app becomes one of each kind, which the constraint made below still holds for every version
ALTER TABLE "workspace_app_downloads" DROP CONSTRAINT "workspace_app_downloads_appId_userId_unique";--> statement-breakpoint
ALTER TABLE "workspace_app_stored_files" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "workspace_app_stored_totals" ADD COLUMN "deleted_files" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_app_downloads" ADD COLUMN "what" text DEFAULT 'tables' NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_app_downloads" ADD COLUMN "folder" text;--> statement-breakpoint
ALTER TABLE "workspace_app_downloads" ADD COLUMN "left_out" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX "workspace_app_stored_files_deleted" ON "workspace_app_stored_files" USING btree ("app_id","deleted_at" DESC NULLS FIRST,"path","id") WHERE "workspace_app_stored_files"."state" = 'deleted';--> statement-breakpoint
CREATE INDEX "workspace_app_stored_files_over" ON "workspace_app_stored_files" USING btree ("drop_after") WHERE "workspace_app_stored_files"."state" = 'deleted';--> statement-breakpoint
ALTER TABLE "workspace_app_downloads" ADD CONSTRAINT "workspace_app_downloads_appId_userId_what_unique" UNIQUE("app_id","user_id","what");