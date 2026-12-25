-- The Workspace app an entry of the audit log is about, or that did it (ADR 0414 §12).
ALTER TABLE "audit_log" ADD COLUMN "app_id" uuid;