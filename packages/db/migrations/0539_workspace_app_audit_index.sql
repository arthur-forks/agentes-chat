-- One app's entries of the audit log, for its manage page (ADR 0414 §12). The log is written all the time, so the index is
-- built concurrently, in no transaction (`migrateInSteps`): the DROP clears the invalid one a cut-short build leaves.
-- deploy-safe: only this migration builds the index, so the drop removes what a cut-short run of it left and nothing a running version has
DROP INDEX CONCURRENTLY IF EXISTS "audit_log_app_idx";--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "audit_log_app_idx" ON "audit_log" USING btree ("org_id","app_id","id") WHERE "audit_log"."app_id" is not null;