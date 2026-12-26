-- `workspace_app_hear` of migration 0544, without what it did to a post that its app had deleted: an answer that came as it
-- was being deleted brought the post back, empty. A post is deleted as any message is by now (ADR 0336), and its thread goes
-- on without it. The rest of the function is as it was.
CREATE OR REPLACE FUNCTION "workspace_app_hear"() RETURNS trigger LANGUAGE plpgsql SET search_path FROM CURRENT AS $f$
DECLARE
  was boolean := false;
  still boolean := false;
  what text;
  unsaid uuid[] := '{}';
  it record;
BEGIN
  IF TG_OP = 'INSERT' AND NEW.thread_id IS NOT NULL THEN
    -- An answer and the post's deletion wait for one another: one that comes second is no answer to it.
    PERFORM 1 FROM workspace_app_posts WHERE message_id = NEW.thread_id FOR KEY SHARE;
  END IF;
  IF TG_OP = 'DELETE' THEN it := OLD; ELSE it := NEW; END IF;
  IF it.author_type = 'app' OR NOT (EXISTS (SELECT 1 FROM workspace_app_bound_places p WHERE p.channel_id = it.channel_id)
    OR EXISTS (SELECT 1 FROM workspace_app_views l WHERE l.org_id = it.org_id AND l.away
      AND EXISTS (SELECT 1 FROM channel_members cm WHERE cm.channel_id = it.channel_id AND cm.user_id = l.user_id))) THEN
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
END $f$;
