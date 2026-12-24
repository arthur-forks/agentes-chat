ALTER TABLE "workspace_app_execution_steps" ADD COLUMN "came_after" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_app_execution_steps" ADD COLUMN "aside" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_app_executions" ADD COLUMN "moves_to_id" uuid;--> statement-breakpoint
ALTER TABLE "workspace_app_executions" ADD COLUMN "moved_from_id" uuid;--> statement-breakpoint
ALTER TABLE "workspace_app_executions" ADD COLUMN "halted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "workspace_app_executions" ADD COLUMN "reminded_at" timestamp with time zone;--> statement-breakpoint
-- What was Halted before anybody was told of it waits from now on.
UPDATE "workspace_app_executions" SET "halted_at" = now() WHERE "state" = 'halted' AND "ended_at" IS NULL;--> statement-breakpoint
ALTER TABLE "workspace_app_versions" ADD COLUMN "moving" jsonb;--> statement-breakpoint
CREATE INDEX "workspace_app_executions_moves_to" ON "workspace_app_executions" USING btree ("moves_to_id") WHERE "workspace_app_executions"."moves_to_id" is not null;--> statement-breakpoint
CREATE INDEX "workspace_app_executions_moved_from" ON "workspace_app_executions" USING btree ("moved_from_id") WHERE "workspace_app_executions"."moved_from_id" is not null;--> statement-breakpoint
CREATE INDEX "workspace_app_executions_halted" ON "workspace_app_executions" USING btree ("app_id","name") WHERE "workspace_app_executions"."state" = 'halted' and "workspace_app_executions"."ended_at" is null;--> statement-breakpoint
CREATE INDEX "workspace_app_executions_halted_since" ON "workspace_app_executions" USING btree ("halted_at") WHERE "workspace_app_executions"."state" = 'halted' and "workspace_app_executions"."ended_at" is null;