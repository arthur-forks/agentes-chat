-- What a Workspace app told people and they put away, by group key (ADR 0409 §11): built concurrently, outside any
-- transaction (`migrateInSteps`), since notifications are written all the time. Every statement stands being run twice:
-- the DROP clears the invalid index a cut-short build leaves.
-- deploy-safe: only this migration builds the index, so the drop removes what a cut-short run of it left and nothing a running version has
DROP INDEX CONCURRENTLY IF EXISTS "notifications_app_put_away_idx";--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "notifications_app_put_away_idx" ON "notifications" USING btree ("group_key" text_pattern_ops) WHERE "notifications"."kind" = 'workspace_app_notice' and "notifications"."done_by_user";