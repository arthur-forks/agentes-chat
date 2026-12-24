CREATE TABLE "workspace_app_execution_logs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"execution_id" uuid NOT NULL,
	"step_id" uuid,
	"at" timestamp with time zone NOT NULL,
	"lines" jsonb NOT NULL,
	"changes" jsonb NOT NULL,
	"bytes" integer NOT NULL
);
--> statement-breakpoint
-- deploy-safe: an index alone, and the one made below takes its place
DROP INDEX "workspace_app_executions_org";--> statement-breakpoint
ALTER TABLE "workspace_app_executions" ALTER COLUMN "input" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_app_execution_logs" ADD CONSTRAINT "workspace_app_execution_logs_org_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_execution_logs" ADD CONSTRAINT "workspace_app_execution_logs_app_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_execution_logs" ADD CONSTRAINT "workspace_app_execution_logs_execution_fk" FOREIGN KEY ("execution_id") REFERENCES "public"."workspace_app_executions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_execution_logs" ADD CONSTRAINT "workspace_app_execution_logs_step_fk" FOREIGN KEY ("step_id") REFERENCES "public"."workspace_app_execution_steps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "workspace_app_execution_logs_step" ON "workspace_app_execution_logs" USING btree ("step_id","at");--> statement-breakpoint
CREATE INDEX "workspace_app_execution_logs_execution" ON "workspace_app_execution_logs" USING btree ("execution_id");--> statement-breakpoint
CREATE INDEX "workspace_app_execution_logs_share" ON "workspace_app_execution_logs" USING btree ("app_id","at","bytes");--> statement-breakpoint
CREATE INDEX "workspace_app_execution_logs_org" ON "workspace_app_execution_logs" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_execution_steps_listed" ON "workspace_app_execution_steps" USING btree ("execution_id","id");--> statement-breakpoint
CREATE INDEX "workspace_app_executions_newest" ON "workspace_app_executions" USING btree ("app_id","id");--> statement-breakpoint
CREATE INDEX "workspace_app_executions_by_state" ON "workspace_app_executions" USING btree ("app_id","state","id");--> statement-breakpoint
CREATE INDEX "workspace_app_executions_org_by_state" ON "workspace_app_executions" USING btree ("org_id","state","id");--> statement-breakpoint
CREATE INDEX "workspace_app_executions_detailed" ON "workspace_app_executions" USING btree ("ended_at") WHERE "workspace_app_executions"."ended_at" is not null and "workspace_app_executions"."input" is not null;--> statement-breakpoint
CREATE INDEX "workspace_app_executions_ended" ON "workspace_app_executions" USING btree ("ended_at") WHERE "workspace_app_executions"."ended_at" is not null;--> statement-breakpoint
CREATE INDEX "workspace_app_outside_calls_step" ON "workspace_app_outside_calls" USING btree ("step_id","id") WHERE "workspace_app_outside_calls"."step_id" is not null;--> statement-breakpoint
CREATE INDEX "workspace_app_executions_org" ON "workspace_app_executions" USING btree ("org_id","id");