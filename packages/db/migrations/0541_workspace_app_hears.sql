CREATE TABLE "workspace_app_taken_back" (
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"need" text NOT NULL,
	"taken_at" timestamp with time zone DEFAULT now() NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"due_at" timestamp with time zone,
	"queued_at" timestamp with time zone,
	"claim" uuid,
	"failed_at" timestamp with time zone,
	"failed_on" uuid,
	"error" jsonb,
	CONSTRAINT "workspace_app_taken_back_pk" PRIMARY KEY("app_id","need")
);
--> statement-breakpoint
DROP INDEX "workspace_app_heard_waiting";--> statement-breakpoint
ALTER TABLE "workspace_app_heard" ADD COLUMN "thread_id" uuid;--> statement-breakpoint
ALTER TABLE "workspace_app_heard" ADD COLUMN "said_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_app_taken_back" ADD CONSTRAINT "workspace_app_taken_back_app_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_taken_back" ADD CONSTRAINT "workspace_app_taken_back_org_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "workspace_app_taken_back_org" ON "workspace_app_taken_back" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_heard_waiting" ON "workspace_app_heard" USING btree ("app_id","channel_id","at") WHERE "workspace_app_heard"."queued_at" is null;--> statement-breakpoint
-- What waits already is an answer under a post.
UPDATE "workspace_app_heard" h SET "thread_id" = m."thread_id", "said_at" = m."created_at" FROM "messages" m
  WHERE m."id" = h."message_id" AND m."org_id" = h."org_id";--> statement-breakpoint
-- The ways a message reaches apps (ADR 0406 §6): the place it was said in, by each Need of a live Version that has a handler
-- for it. An app that reads the channel hears what was said there since it was given it, or ever where it was given the
-- history (`reads`); one that posts there, what is answered under its own posts. The trigger notes a message by this, and
-- packages/engine/src/workspace-apps/messages tells it by this. Another way to hear a message is another SELECT here. A
-- channel that turned private is among them: what is said there waits until a person lets the app hear it again. An Archived
-- app is too, for it may be restored.
CREATE FUNCTION "workspace_app_ways"(channel uuid, thread uuid, said_at timestamptz) RETURNS TABLE ("app_id" uuid, "place_id" uuid, "reads" boolean)
LANGUAGE sql STABLE BEGIN ATOMIC
  SELECT p."app_id", p."id", p."with_history" OR p."reads_from" <= said_at FROM "workspace_app_bound_places" p
    JOIN "workspace_apps" a ON a."id" = p."app_id" AND a."deleted_at" IS NULL
    JOIN "workspace_app_versions" v ON v."id" = a."live_version_id" AND jsonb_exists(v."declaration"->'messages', p."need")
    WHERE p."channel_id" = channel AND p."stopped" IS DISTINCT FROM 'gone'
      AND (p."with_history" OR p."reads_from" <= said_at OR (p."posts_from" <= said_at AND EXISTS (
        SELECT 1 FROM "workspace_app_posts" w WHERE w."message_id" = thread AND w."app_id" = p."app_id"
          AND w."channel_id" = channel AND w."deleted_at" IS NULL)));
END;--> statement-breakpoint
-- Each new message, edit and deletion, noted for the apps it reaches by the transaction that wrote it, whoever writes and
-- however. An app's own message is told to no app, nor is a card, a notice, or a message of a confidential thread. Where no
-- app was given the channel this is one look at an index: what lets an app hear a channel in another way is looked at there too.
CREATE OR REPLACE FUNCTION "workspace_app_hear"() RETURNS trigger LANGUAGE plpgsql SET search_path FROM CURRENT AS $f$
DECLARE
  was boolean := false;
  still boolean := false;
  what text;
  unsaid uuid[] := '{}';
  it record;
BEGIN
  IF TG_OP = 'INSERT' AND NEW.thread_id IS NOT NULL THEN
    -- An answer and the post's deletion wait for one another. An answer that came second finds its place in the channel
    -- again, empty, as the deletion of a post that was answered leaves it.
    PERFORM 1 FROM workspace_app_posts WHERE message_id = NEW.thread_id FOR KEY SHARE;
    IF FOUND THEN
      UPDATE messages m SET deleted_at = NULL, body = 'This message was deleted.', edited_at = m.deleted_at,
          meta = jsonb_build_object('app', (m.meta->'app') - 'link', 'readOutside', true, 'bodyCode', 'post_deleted')
        FROM workspace_app_posts w WHERE w.message_id = NEW.thread_id AND w.deleted_at IS NOT NULL
          AND m.id = w.message_id AND m.org_id = w.org_id AND m.deleted_at IS NOT NULL;
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN it := OLD; ELSE it := NEW; END IF;
  IF it.author_type = 'app' OR NOT EXISTS (SELECT 1 FROM workspace_app_bound_places p WHERE p.channel_id = it.channel_id) THEN
    RETURN NULL;
  END IF;
  IF TG_OP <> 'INSERT' THEN was := workspace_app_reads_message(OLD.body, OLD.meta, OLD.deleted_at); END IF;
  IF TG_OP <> 'DELETE' THEN still := workspace_app_reads_message(NEW.body, NEW.meta, NEW.deleted_at); END IF;
  IF NOT was AND NOT still THEN RETURN NULL; END IF;
  IF TG_OP = 'UPDATE' AND was AND still AND OLD.body = NEW.body
    AND OLD.meta->'artifacts' IS NOT DISTINCT FROM NEW.meta->'artifacts'
    AND OLD.meta->'voice' IS NOT DISTINCT FROM NEW.meta->'voice' THEN RETURN NULL; END IF;
  what := CASE WHEN NOT still THEN 'deleted' WHEN was THEN 'edited' END;
  IF what = 'deleted' THEN
    -- Taken back before the app was told of it at all. One that reads the channel may have it from there all the same.
    WITH gone AS (
      DELETE FROM workspace_app_heard h WHERE h.message_id = it.id AND h.change IS NULL AND h.attempts = 0 AND h.claim IS NULL
        AND NOT EXISTS (SELECT 1 FROM workspace_app_ways(it.channel_id, it.thread_id, it.created_at) w
          WHERE w.app_id = h.app_id AND w.reads)
        RETURNING h.app_id
    ) SELECT coalesce(array_agg(gone.app_id), '{}') INTO unsaid FROM gone;
  END IF;
  INSERT INTO workspace_app_heard (org_id, app_id, message_id, channel_id, thread_id, said_at, change)
    SELECT DISTINCT it.org_id, w.app_id, it.id, it.channel_id, it.thread_id, it.created_at, what
      FROM workspace_app_ways(it.channel_id, it.thread_id, it.created_at) w
      WHERE w.app_id <> ALL (unsaid) AND NOT EXISTS (SELECT 1 FROM confidential_threads ct
        WHERE ct.org_id = it.org_id AND ct.root_message_id = coalesce(it.thread_id, it.id))
    ON CONFLICT (app_id, message_id) DO UPDATE SET at = excluded.at, rev = workspace_app_heard.rev + 1,
      thread_id = excluded.thread_id,
      change = CASE WHEN excluded.change = 'edited' THEN workspace_app_heard.change ELSE excluded.change END;
  RETURN NULL;
END $f$;--> statement-breakpoint
DROP TRIGGER "workspace_app_hear_new" ON "messages";--> statement-breakpoint
DROP TRIGGER "workspace_app_hear_gone" ON "messages";--> statement-breakpoint
DROP TRIGGER "workspace_app_hear_changed" ON "messages";--> statement-breakpoint
CREATE TRIGGER "workspace_app_hear_new" AFTER INSERT OR DELETE ON "messages"
  FOR EACH ROW EXECUTE FUNCTION "workspace_app_hear"();--> statement-breakpoint
CREATE TRIGGER "workspace_app_hear_changed" AFTER UPDATE OF "body", "meta", "deleted_at" ON "messages"
  FOR EACH ROW WHEN (OLD.body IS DISTINCT FROM NEW.body OR OLD.meta IS DISTINCT FROM NEW.meta
    OR OLD.deleted_at IS DISTINCT FROM NEW.deleted_at) EXECUTE FUNCTION "workspace_app_hear"();
