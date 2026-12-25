-- The Workspace app an entry of the audit log is about, or that did it (ADR 0414 §12), and one app's entries by it.
-- No transaction holds this migration (`migrateInSteps`), since the log is written all the time and its index is built
-- concurrently. Every statement stands being run twice: the DROP clears the invalid index a cut-short build leaves.
ALTER TABLE "audit_log" ADD COLUMN IF NOT EXISTS "app_id" uuid;--> statement-breakpoint
-- deploy-safe: only this migration builds the index, so the drop removes what a cut-short run of it left and nothing a running version has
DROP INDEX CONCURRENTLY IF EXISTS "audit_log_app_idx";--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "audit_log_app_idx" ON "audit_log" USING btree ("org_id","app_id","id") WHERE "audit_log"."app_id" is not null;
