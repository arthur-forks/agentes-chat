DROP INDEX "workspace_app_execution_work_line";--> statement-breakpoint
DROP INDEX "workspace_app_execution_work_due";--> statement-breakpoint
ALTER TABLE "workspace_app_execution_work" ADD COLUMN "waits_for_computer" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_app_execution_work" ADD COLUMN "waited_since" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "workspace_app_execution_work_away" ON "workspace_app_execution_work" USING btree ("app_id","execution_id") WHERE "workspace_app_execution_work"."waits_for_computer";--> statement-breakpoint
CREATE INDEX "workspace_app_execution_work_back" ON "workspace_app_execution_work" USING btree ("app_id") WHERE "workspace_app_execution_work"."waited_since" is not null and not "workspace_app_execution_work"."waits_for_computer";--> statement-breakpoint
CREATE INDEX "workspace_app_execution_work_line" ON "workspace_app_execution_work" USING btree ("app_id","execution_id","due_at") WHERE "workspace_app_execution_work"."queued_at" is null and not "workspace_app_execution_work"."waits_for_computer";--> statement-breakpoint
CREATE INDEX "workspace_app_execution_work_due" ON "workspace_app_execution_work" USING btree ("app_id","due_at") WHERE "workspace_app_execution_work"."queued_at" is null and not "workspace_app_execution_work"."waits_for_computer";