CREATE TABLE "workspace_app_bound_places" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"need" text NOT NULL,
	"kind" text NOT NULL,
	"channel_id" uuid,
	"folder_id" uuid,
	"everywhere" boolean DEFAULT false NOT NULL,
	"with_history" boolean DEFAULT false NOT NULL,
	"asked_history" boolean DEFAULT false NOT NULL,
	"as_private" boolean DEFAULT false NOT NULL,
	"reads_from" timestamp with time zone DEFAULT now() NOT NULL,
	"settled_xact" "xid8",
	"stopped" text,
	"approved_by_user_id" text,
	"approved_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_app_bound_places_need" UNIQUE("app_id","need")
);
--> statement-breakpoint
CREATE TABLE "workspace_app_read_days" (
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"need" text NOT NULL,
	"day" date NOT NULL,
	"reads" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "workspace_app_read_days_app_id_day_need_pk" PRIMARY KEY("app_id","day","need")
);
--> statement-breakpoint
CREATE TABLE "workspace_app_sealed_files" (
	"artifact_id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workspace_app_shared_files" (
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"artifact_id" uuid NOT NULL,
	"shared_by_user_id" text,
	"shared_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_app_shared_files_app_id_artifact_id_pk" PRIMARY KEY("app_id","artifact_id")
);
--> statement-breakpoint
CREATE TABLE "workspace_app_touched" (
	"org_id" uuid NOT NULL,
	"place_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"item_id" uuid NOT NULL,
	"xact" "xid8" DEFAULT pg_current_xact_id() NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_app_touched_place_id_kind_item_id_pk" PRIMARY KEY("place_id","kind","item_id")
);
--> statement-breakpoint
ALTER TABLE "workspace_app_bound_places" ADD CONSTRAINT "workspace_app_bound_places_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_bound_places" ADD CONSTRAINT "workspace_app_bound_places_app_id_workspace_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_bound_places" ADD CONSTRAINT "workspace_app_bound_places_folder_id_drive_folders_id_fk" FOREIGN KEY ("folder_id") REFERENCES "public"."drive_folders"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_bound_places" ADD CONSTRAINT "workspace_app_bound_places_approved_by_user_id_users_id_fk" FOREIGN KEY ("approved_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_bound_places" ADD CONSTRAINT "workspace_app_bound_places_channel_fk" FOREIGN KEY ("org_id","channel_id") REFERENCES "public"."channels"("org_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_read_days" ADD CONSTRAINT "workspace_app_read_days_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_read_days" ADD CONSTRAINT "workspace_app_read_days_app_id_workspace_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_sealed_files" ADD CONSTRAINT "workspace_app_sealed_files_artifact_id_artifacts_id_fk" FOREIGN KEY ("artifact_id") REFERENCES "public"."artifacts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_sealed_files" ADD CONSTRAINT "workspace_app_sealed_files_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_shared_files" ADD CONSTRAINT "workspace_app_shared_files_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_shared_files" ADD CONSTRAINT "workspace_app_shared_files_app_id_workspace_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_shared_files" ADD CONSTRAINT "workspace_app_shared_files_artifact_id_artifacts_id_fk" FOREIGN KEY ("artifact_id") REFERENCES "public"."artifacts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_shared_files" ADD CONSTRAINT "workspace_app_shared_files_shared_by_user_id_users_id_fk" FOREIGN KEY ("shared_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_touched" ADD CONSTRAINT "workspace_app_touched_place_id_workspace_app_bound_places_id_fk" FOREIGN KEY ("place_id") REFERENCES "public"."workspace_app_bound_places"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "workspace_app_bound_places_org_id_kind_index" ON "workspace_app_bound_places" USING btree ("org_id","kind");--> statement-breakpoint
CREATE INDEX "workspace_app_bound_places_channel_id_index" ON "workspace_app_bound_places" USING btree ("channel_id");--> statement-breakpoint
CREATE INDEX "workspace_app_bound_places_folder_id_index" ON "workspace_app_bound_places" USING btree ("folder_id");--> statement-breakpoint
CREATE INDEX "workspace_app_read_days_org_id_index" ON "workspace_app_read_days" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_read_days_day_index" ON "workspace_app_read_days" USING btree ("day");--> statement-breakpoint
CREATE INDEX "workspace_app_sealed_files_org_id_index" ON "workspace_app_sealed_files" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_shared_files_artifact_id_index" ON "workspace_app_shared_files" USING btree ("artifact_id");--> statement-breakpoint
CREATE INDEX "workspace_app_shared_files_org_id_index" ON "workspace_app_shared_files" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_touched_place_id_kind_xact_item_id_index" ON "workspace_app_touched" USING btree ("place_id","kind","xact","item_id");--> statement-breakpoint
CREATE INDEX "workspace_app_touched_at_index" ON "workspace_app_touched" USING btree ("at");--> statement-breakpoint
CREATE INDEX "workspace_app_touched_org_id_index" ON "workspace_app_touched" USING btree ("org_id");--> statement-breakpoint
-- What of the workspace an app may ever read, a row at a time (ADR 0409 §6). The reading module
-- (packages/engine/src/workspace-apps/places/readable.ts) and the triggers below ask the same functions, so what an app
-- is told of is what it reads. Bodies of the SQL standard: they name their tables for good, whatever the search_path.
-- A message: neither deleted, nor sealed, nor a card or a notice of the server's own.
CREATE FUNCTION "workspace_app_reads_message"(body text, meta jsonb, deleted_at timestamptz) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE BEGIN ATOMIC
  SELECT deleted_at IS NULL
    AND coalesce(meta->>'confidential', '') <> 'true'
    AND NOT jsonb_exists_any(meta, ARRAY['notice', 'approvalId', 'questionId', 'secretRequest', 'actionCard',
      'browserHandoff', 'missionPlan', 'missionCommand', 'missionDelivery', 'missionReport', 'longWork', 'routineBrief',
      'fileConversation', 'taskConversation'])
    AND (body <> '' OR jsonb_path_exists(meta, '$.artifacts[*].id'));
END;--> statement-breakpoint
-- A file at all: in the Drive, not in the trash, no block or vote, and of no confidential thread: neither made there, nor
-- ever on a message of one.
CREATE FUNCTION "workspace_app_is_file"(org uuid, file uuid, kind text, in_drive boolean, thread uuid, deleted_at timestamptz) RETURNS boolean
LANGUAGE sql STABLE PARALLEL SAFE BEGIN ATOMIC
  SELECT deleted_at IS NULL AND in_drive AND kind NOT IN ('block', 'poll', 'choices')
    AND NOT EXISTS (SELECT 1 FROM "workspace_app_sealed_files" sf WHERE sf."artifact_id" = file)
    AND (thread IS NULL OR NOT EXISTS (SELECT 1 FROM "confidential_threads" ct
      WHERE ct."org_id" = org AND ct."root_message_id" = thread));
END;--> statement-breakpoint
-- A file everyone in the workspace sees: shared with everyone, or living in a public channel.
CREATE FUNCTION "workspace_app_open_file"(share text, channel uuid) RETURNS boolean
LANGUAGE sql STABLE PARALLEL SAFE BEGIN ATOMIC
  SELECT share = 'everyone' OR EXISTS (SELECT 1 FROM "channels" c WHERE c."id" = channel
    AND c."kind" = 'channel' AND c."dm_key" IS NULL AND c."visibility" = 'public' AND c."deleted_at" IS NULL);
END;--> statement-breakpoint
-- Whether the folder `top` holds `folder`, at any depth.
CREATE FUNCTION "workspace_app_folder_holds"(top uuid, folder uuid) RETURNS boolean
LANGUAGE sql STABLE PARALLEL SAFE BEGIN ATOMIC
  WITH RECURSIVE up("id") AS (
    SELECT folder UNION SELECT f."parent_id" FROM "drive_folders" f JOIN up ON f."id" = up."id" WHERE f."parent_id" IS NOT NULL
  ) SELECT EXISTS (SELECT 1 FROM up WHERE up."id" = top);
END;--> statement-breakpoint
-- The triggers note what was made, changed or taken out of a place an app reads (`workspace_app_touched`), in the
-- transaction that did it: whoever writes, and however, none can forget to. Where no app reads, each costs one look at
-- an index, and none at all for a change that is nothing to an app.
CREATE FUNCTION "workspace_app_touch"(org uuid, place uuid, what text, item uuid) RETURNS void
LANGUAGE sql BEGIN ATOMIC
  INSERT INTO "workspace_app_touched" ("org_id", "place_id", "kind", "item_id") VALUES (org, place, what, item)
    ON CONFLICT ("place_id", "kind", "item_id") DO UPDATE SET "xact" = excluded."xact", "at" = excluded."at";
END;--> statement-breakpoint
-- A message that a channel's app read holds its files: the app is told of the message again once one of them is another,
-- or gone.
CREATE FUNCTION "workspace_app_touch_holders"(org uuid, file uuid, made timestamptz) RETURNS void
LANGUAGE plpgsql SET search_path FROM CURRENT AS $f$
BEGIN
  PERFORM workspace_app_touch(p.org_id, p.id, 'message', m.id) FROM workspace_app_bound_places p
    JOIN messages m ON m.channel_id = p.channel_id
    WHERE p.org_id = org AND p.kind = 'channel' AND p.stopped IS NULL AND (p.with_history OR m.created_at >= p.reads_from)
      AND m.created_at >= made - interval '1 day'
      AND m.meta->'artifacts' @> jsonb_build_array(jsonb_build_object('id', file::text))
      AND workspace_app_reads_message(m.body, m.meta, m.deleted_at);
END $f$;--> statement-breakpoint
CREATE FUNCTION "workspace_app_touch_message"() RETURNS trigger LANGUAGE plpgsql SET search_path FROM CURRENT AS $f$
DECLARE
  was boolean := false;
  still boolean := false;
  it record;
BEGIN
  IF TG_OP <> 'INSERT' THEN was := workspace_app_reads_message(OLD.body, OLD.meta, OLD.deleted_at); it := OLD; END IF;
  IF TG_OP <> 'DELETE' THEN still := workspace_app_reads_message(NEW.body, NEW.meta, NEW.deleted_at); it := NEW; END IF;
  IF NOT was AND NOT still THEN RETURN NULL; END IF;
  IF TG_OP = 'UPDATE' AND was AND still AND OLD.body = NEW.body AND OLD.thread_id IS NOT DISTINCT FROM NEW.thread_id
    AND OLD.meta->'artifacts' IS NOT DISTINCT FROM NEW.meta->'artifacts'
    AND OLD.meta->'voice' IS NOT DISTINCT FROM NEW.meta->'voice' THEN RETURN NULL; END IF;
  PERFORM workspace_app_touch(p.org_id, p.id, 'message', it.id) FROM workspace_app_bound_places p
    WHERE p.channel_id = it.channel_id AND p.stopped IS NULL AND (p.with_history OR it.created_at >= p.reads_from);
  RETURN NULL;
END $f$;--> statement-breakpoint
CREATE TRIGGER "workspace_app_touch_new_message" AFTER INSERT OR DELETE ON "messages"
  FOR EACH ROW EXECUTE FUNCTION "workspace_app_touch_message"();--> statement-breakpoint
CREATE TRIGGER "workspace_app_touch_message" AFTER UPDATE OF "body", "meta", "deleted_at", "thread_id" ON "messages"
  FOR EACH ROW WHEN (OLD.body IS DISTINCT FROM NEW.body OR OLD.meta IS DISTINCT FROM NEW.meta
    OR OLD.deleted_at IS DISTINCT FROM NEW.deleted_at OR OLD.thread_id IS DISTINCT FROM NEW.thread_id)
  EXECUTE FUNCTION "workspace_app_touch_message"();--> statement-breakpoint
CREATE FUNCTION "workspace_app_touch_file"() RETURNS trigger LANGUAGE plpgsql SET search_path FROM CURRENT AS $f$
DECLARE
  was boolean := false;
  still boolean := false;
  was_open boolean := false;
  still_open boolean := false;
  from_folder uuid;
  to_folder uuid;
  it record;
BEGIN
  IF TG_OP = 'DELETE' THEN it := OLD; ELSE it := NEW; END IF;
  IF NOT EXISTS (SELECT 1 FROM workspace_app_bound_places p WHERE p.org_id = it.org_id AND p.stopped IS NULL) THEN
    RETURN NULL;
  END IF;
  IF TG_OP <> 'INSERT' THEN
    was := workspace_app_is_file(OLD.org_id, OLD.id, OLD.kind::text, OLD.in_drive, OLD.thread_id, OLD.deleted_at);
    was_open := was AND workspace_app_open_file(OLD.share, OLD.channel_id);
    from_folder := OLD.folder_id;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    still := workspace_app_is_file(NEW.org_id, NEW.id, NEW.kind::text, NEW.in_drive, NEW.thread_id, NEW.deleted_at);
    still_open := still AND workspace_app_open_file(NEW.share, NEW.channel_id);
    to_folder := NEW.folder_id;
  END IF;
  IF NOT was AND NOT still THEN RETURN NULL; END IF;
  PERFORM workspace_app_touch(p.org_id, p.id, 'file', it.id) FROM workspace_app_bound_places p
    WHERE p.org_id = it.org_id AND p.kind = 'folder' AND p.stopped IS NULL AND (
      (p.everywhere AND ((was AND OLD.share = 'everyone') OR (still AND NEW.share = 'everyone')))
      OR (was_open AND from_folder IS NOT NULL AND workspace_app_folder_holds(p.folder_id, from_folder))
      OR (still_open AND to_folder IS NOT NULL AND workspace_app_folder_holds(p.folder_id, to_folder))
      OR EXISTS (SELECT 1 FROM workspace_app_shared_files s WHERE s.app_id = p.app_id AND s.artifact_id = it.id));
  IF TG_OP = 'INSERT' OR (TG_OP = 'UPDATE' AND OLD.title = NEW.title AND OLD.current_version = NEW.current_version
    AND was = still AND was_open = still_open AND OLD.channel_id IS NOT DISTINCT FROM NEW.channel_id) THEN RETURN NULL;
  END IF;
  PERFORM workspace_app_touch_holders(it.org_id, it.id, it.created_at);
  RETURN NULL;
END $f$;--> statement-breakpoint
CREATE TRIGGER "workspace_app_touch_file" AFTER INSERT OR DELETE OR UPDATE OF "title", "folder_id", "share", "channel_id",
  "thread_id", "in_drive", "deleted_at", "current_version", "updated_at" ON "artifacts"
  FOR EACH ROW EXECUTE FUNCTION "workspace_app_touch_file"();--> statement-breakpoint
CREATE FUNCTION "workspace_app_touch_shared_file"() RETURNS trigger LANGUAGE plpgsql SET search_path FROM CURRENT AS $f$
DECLARE
  it record;
BEGIN
  IF TG_OP = 'DELETE' THEN it := OLD; ELSE it := NEW; END IF;
  PERFORM workspace_app_touch(p.org_id, p.id, 'file', it.artifact_id) FROM workspace_app_bound_places p
    WHERE p.app_id = it.app_id AND p.kind = 'folder' AND p.stopped IS NULL;
  RETURN NULL;
END $f$;--> statement-breakpoint
CREATE TRIGGER "workspace_app_touch_shared_file" AFTER INSERT OR DELETE ON "workspace_app_shared_files"
  FOR EACH ROW EXECUTE FUNCTION "workspace_app_touch_shared_file"();--> statement-breakpoint
-- A folder that moves takes its files along, one with another name has them elsewhere by their path, and one that is
-- deleted leaves them: before it goes, as it is still their way up to the folder an app reads.
CREATE FUNCTION "workspace_app_touch_folder"() RETURNS trigger LANGUAGE plpgsql SET search_path FROM CURRENT AS $f$
BEGIN
  PERFORM workspace_app_touch(p.org_id, p.id, 'file', a.id) FROM workspace_app_bound_places p
    JOIN artifacts a ON a.folder_id IN (WITH RECURSIVE tree(id) AS (
      SELECT OLD.id UNION SELECT f.id FROM drive_folders f JOIN tree ON f.parent_id = tree.id WHERE f.org_id = OLD.org_id
    ) SELECT tree.id FROM tree)
    WHERE p.org_id = OLD.org_id AND p.kind = 'folder' AND p.stopped IS NULL
      AND ((p.everywhere AND a.share = 'everyone') OR workspace_app_folder_holds(p.folder_id, OLD.id)
        OR workspace_app_folder_holds(p.folder_id, OLD.parent_id)
        OR (TG_OP = 'UPDATE' AND workspace_app_folder_holds(p.folder_id, NEW.parent_id)))
      AND workspace_app_is_file(a.org_id, a.id, a.kind::text, a.in_drive, a.thread_id, a.deleted_at)
      AND workspace_app_open_file(a.share, a.channel_id);
  IF TG_OP = 'UPDATE' THEN RETURN NULL; END IF;
  UPDATE workspace_app_bound_places SET stopped = 'gone' WHERE folder_id = OLD.id;
  RETURN OLD;
END $f$;--> statement-breakpoint
CREATE TRIGGER "workspace_app_touch_moved_folder" AFTER UPDATE OF "parent_id", "name" ON "drive_folders"
  FOR EACH ROW WHEN (OLD.parent_id IS DISTINCT FROM NEW.parent_id OR OLD.name <> NEW.name) EXECUTE FUNCTION "workspace_app_touch_folder"();--> statement-breakpoint
CREATE TRIGGER "workspace_app_touch_deleted_folder" BEFORE DELETE ON "drive_folders"
  FOR EACH ROW EXECUTE FUNCTION "workspace_app_touch_folder"();--> statement-breakpoint
-- A channel that turns private, is archived or is deleted stops the apps that read it (ADR 0409 §6), and the Drive's apps
-- lose or gain the files that lived in it.
CREATE FUNCTION "workspace_app_files_on"(meta jsonb) RETURNS uuid[]
LANGUAGE sql IMMUTABLE PARALLEL SAFE BEGIN ATOMIC
  SELECT coalesce(array_agg((one.id)::uuid), '{}') FROM (
    SELECT CASE WHEN f->>'id' ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' THEN f->>'id' END AS id
    FROM jsonb_array_elements(CASE WHEN jsonb_typeof(meta->'artifacts') = 'array' THEN meta->'artifacts' ELSE '[]' END) f
  ) one WHERE one.id IS NOT NULL;
END;--> statement-breakpoint
CREATE FUNCTION "workspace_app_channel_changed"() RETURNS trigger LANGUAGE plpgsql SET search_path FROM CURRENT AS $f$
BEGIN
  IF NEW.archived_at IS NOT NULL OR NEW.deleted_at IS NOT NULL OR NEW.kind <> 'channel' THEN
    UPDATE workspace_app_bound_places SET stopped = 'gone' WHERE channel_id = NEW.id AND stopped IS DISTINCT FROM 'gone';
  ELSIF NEW.visibility = 'private' AND OLD.visibility <> 'private' THEN
    UPDATE workspace_app_bound_places SET stopped = 'private' WHERE channel_id = NEW.id AND stopped IS NULL;
  END IF;
  IF OLD.visibility IS DISTINCT FROM NEW.visibility OR OLD.deleted_at IS DISTINCT FROM NEW.deleted_at THEN
    PERFORM workspace_app_touch(p.org_id, p.id, 'file', a.id) FROM workspace_app_bound_places p JOIN artifacts a ON a.channel_id = NEW.id
      WHERE p.org_id = NEW.org_id AND p.folder_id IS NOT NULL AND p.stopped IS NULL AND a.share <> 'everyone'
        AND workspace_app_is_file(a.org_id, a.id, a.kind::text, a.in_drive, a.thread_id, a.deleted_at)
        AND workspace_app_folder_holds(p.folder_id, a.folder_id);
    PERFORM workspace_app_touch(p.org_id, p.id, 'message', m.id) FROM workspace_app_bound_places p
      JOIN messages m ON m.channel_id = p.channel_id
      WHERE p.org_id = NEW.org_id AND p.kind = 'channel' AND p.channel_id <> NEW.id AND p.stopped IS NULL
        AND (p.with_history OR m.created_at >= p.reads_from) AND m.created_at >= NEW.created_at
        AND jsonb_exists(m.meta, 'artifacts') AND workspace_app_reads_message(m.body, m.meta, m.deleted_at)
        AND EXISTS (SELECT 1 FROM artifacts a WHERE a.id = ANY (workspace_app_files_on(m.meta))
          AND a.channel_id = NEW.id AND a.share <> 'everyone');
  END IF;
  RETURN NULL;
END $f$;--> statement-breakpoint
CREATE TRIGGER "workspace_app_channel_changed" AFTER UPDATE OF "visibility", "archived_at", "deleted_at", "kind" ON "channels"
  FOR EACH ROW EXECUTE FUNCTION "workspace_app_channel_changed"();--> statement-breakpoint
-- What a person attaches in a confidential thread names the thread nowhere: only the message holds it. So each file that is
-- on a sealed message, or was made in such a thread, is marked for good, whether an app reads there or not.
CREATE FUNCTION "workspace_app_seal_files"(org uuid, files uuid[]) RETURNS void LANGUAGE plpgsql SET search_path FROM CURRENT AS $f$
DECLARE
  it record;
BEGIN
  FOR it IN
    WITH sealed AS (
      INSERT INTO workspace_app_sealed_files (org_id, artifact_id)
        SELECT a.org_id, a.id FROM artifacts a WHERE a.org_id = org AND a.id = ANY (files) ON CONFLICT DO NOTHING
        RETURNING artifact_id
    ) SELECT a.* FROM artifacts a JOIN sealed ON sealed.artifact_id = a.id WHERE a.deleted_at IS NULL AND a.in_drive
  LOOP
    PERFORM workspace_app_touch(p.org_id, p.id, 'file', it.id) FROM workspace_app_bound_places p
      WHERE p.org_id = org AND p.kind = 'folder' AND p.stopped IS NULL
        AND ((workspace_app_open_file(it.share, it.channel_id)
            AND ((p.everywhere AND it.share = 'everyone') OR workspace_app_folder_holds(p.folder_id, it.folder_id)))
          OR EXISTS (SELECT 1 FROM workspace_app_shared_files s WHERE s.app_id = p.app_id AND s.artifact_id = it.id));
    PERFORM workspace_app_touch_holders(org, it.id, it.created_at);
  END LOOP;
END $f$;--> statement-breakpoint
CREATE FUNCTION "workspace_app_seal_message"() RETURNS trigger LANGUAGE plpgsql SET search_path FROM CURRENT AS $f$
BEGIN
  IF NEW.meta->>'confidential' = 'true' OR EXISTS (SELECT 1 FROM confidential_threads ct
    WHERE ct.org_id = NEW.org_id AND ct.root_message_id = coalesce(NEW.thread_id, NEW.id)) THEN
    PERFORM workspace_app_seal_files(NEW.org_id, workspace_app_files_on(NEW.meta));
  END IF;
  RETURN NULL;
END $f$;--> statement-breakpoint
CREATE TRIGGER "workspace_app_seal_message" AFTER INSERT OR UPDATE OF "meta", "thread_id" ON "messages"
  FOR EACH ROW WHEN (jsonb_exists(NEW.meta, 'artifacts')) EXECUTE FUNCTION "workspace_app_seal_message"();--> statement-breakpoint
CREATE FUNCTION "workspace_app_seal_file"() RETURNS trigger LANGUAGE plpgsql SET search_path FROM CURRENT AS $f$
BEGIN
  IF EXISTS (SELECT 1 FROM confidential_threads ct WHERE ct.org_id = NEW.org_id AND ct.root_message_id = NEW.thread_id) THEN
    INSERT INTO workspace_app_sealed_files (org_id, artifact_id) VALUES (NEW.org_id, NEW.id) ON CONFLICT DO NOTHING;
  END IF;
  RETURN NULL;
END $f$;--> statement-breakpoint
CREATE TRIGGER "workspace_app_seal_file" AFTER INSERT OR UPDATE OF "thread_id" ON "artifacts"
  FOR EACH ROW WHEN (NEW.thread_id IS NOT NULL) EXECUTE FUNCTION "workspace_app_seal_file"();--> statement-breakpoint
CREATE FUNCTION "workspace_app_seal_thread"(org uuid, channel uuid, root uuid) RETURNS void
LANGUAGE sql SET search_path FROM CURRENT AS $f$
  SELECT workspace_app_seal_files(org, array(
    SELECT a.id FROM artifacts a WHERE a.org_id = org AND a.thread_id = root
    UNION SELECT unnest(workspace_app_files_on(m.meta)) FROM messages m
      WHERE m.org_id = org AND m.channel_id = channel AND (m.id = root OR m.thread_id = root)));
$f$;--> statement-breakpoint
CREATE FUNCTION "workspace_app_thread_sealed"() RETURNS trigger LANGUAGE plpgsql SET search_path FROM CURRENT AS $f$
BEGIN
  PERFORM workspace_app_seal_thread(NEW.org_id, NEW.channel_id, NEW.root_message_id);
  RETURN NULL;
END $f$;--> statement-breakpoint
CREATE TRIGGER "workspace_app_thread_sealed" AFTER INSERT ON "confidential_threads"
  FOR EACH ROW EXECUTE FUNCTION "workspace_app_thread_sealed"();--> statement-breakpoint
CREATE FUNCTION "workspace_app_touch_page"() RETURNS trigger LANGUAGE plpgsql SET search_path FROM CURRENT AS $f$
DECLARE
  was boolean := false;
  still boolean := false;
  it record;
BEGIN
  IF TG_OP <> 'INSERT' THEN was := NOT OLD.restricted AND OLD.deleted_at IS NULL; it := OLD; END IF;
  IF TG_OP <> 'DELETE' THEN still := NOT NEW.restricted AND NEW.deleted_at IS NULL; it := NEW; END IF;
  IF NOT was AND NOT still THEN RETURN NULL; END IF;
  IF TG_OP = 'UPDATE' AND was AND still AND OLD.title = NEW.title AND OLD.body = NEW.body AND OLD.folder = NEW.folder
    AND OLD.tags = NEW.tags THEN RETURN NULL; END IF;
  PERFORM workspace_app_touch(p.org_id, p.id, 'page', it.id) FROM workspace_app_bound_places p
    WHERE p.org_id = it.org_id AND p.kind = 'wiki' AND p.stopped IS NULL;
  RETURN NULL;
END $f$;--> statement-breakpoint
CREATE TRIGGER "workspace_app_touch_page" AFTER INSERT OR DELETE OR UPDATE OF "title", "body", "folder", "tags", "restricted", "deleted_at"
  ON "wiki_pages" FOR EACH ROW EXECUTE FUNCTION "workspace_app_touch_page"();--> statement-breakpoint
CREATE FUNCTION "workspace_app_touch_task"() RETURNS trigger LANGUAGE plpgsql SET search_path FROM CURRENT AS $f$
DECLARE
  was uuid;
  still uuid;
  it record;
BEGIN
  IF TG_OP <> 'INSERT' THEN was := CASE WHEN NOT OLD.restricted THEN OLD.channel_id END; it := OLD; END IF;
  IF TG_OP <> 'DELETE' THEN still := CASE WHEN NOT NEW.restricted THEN NEW.channel_id END; it := NEW; END IF;
  IF was IS NULL AND still IS NULL THEN RETURN NULL; END IF;
  IF TG_OP = 'UPDATE' AND was IS NOT DISTINCT FROM still AND OLD.title = NEW.title AND OLD.description = NEW.description
    AND OLD.status = NEW.status AND OLD.priority = NEW.priority AND OLD.due_date IS NOT DISTINCT FROM NEW.due_date
    AND OLD.labels = NEW.labels AND OLD.criteria = NEW.criteria THEN RETURN NULL; END IF;
  PERFORM workspace_app_touch(p.org_id, p.id, 'task', it.id) FROM workspace_app_bound_places p
    WHERE p.channel_id IN (was, still) AND p.stopped IS NULL AND (p.with_history OR it.created_at >= p.reads_from);
  RETURN NULL;
END $f$;--> statement-breakpoint
CREATE TRIGGER "workspace_app_touch_task" AFTER INSERT OR DELETE OR UPDATE OF "title", "description", "status", "priority", "due_date",
  "labels", "criteria", "restricted", "channel_id" ON "issues" FOR EACH ROW EXECUTE FUNCTION "workspace_app_touch_task"();--> statement-breakpoint
CREATE FUNCTION "workspace_app_touch_assigned_task"() RETURNS trigger LANGUAGE plpgsql SET search_path FROM CURRENT AS $f$
DECLARE
  task uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN task := OLD.issue_id; ELSE task := NEW.issue_id; END IF;
  PERFORM workspace_app_touch(p.org_id, p.id, 'task', i.id) FROM issues i JOIN workspace_app_bound_places p ON p.channel_id = i.channel_id
    WHERE i.id = task AND NOT i.restricted AND p.stopped IS NULL AND (p.with_history OR i.created_at >= p.reads_from);
  RETURN NULL;
END $f$;--> statement-breakpoint
CREATE TRIGGER "workspace_app_touch_assigned_task" AFTER INSERT OR DELETE ON "issue_assignees"
  FOR EACH ROW EXECUTE FUNCTION "workspace_app_touch_assigned_task"();--> statement-breakpoint
-- The threads that were confidential before, and what their runs reported outside them.
SELECT workspace_app_seal_thread(ct."org_id", ct."channel_id", ct."root_message_id") FROM "confidential_threads" ct;--> statement-breakpoint
SELECT workspace_app_seal_files(m."org_id", workspace_app_files_on(m."meta")) FROM "confidential_threads" ct
  JOIN "agent_runs" r ON r."org_id" = ct."org_id" AND r."thread_root_id" = ct."root_message_id"
  JOIN "messages" m ON m."agent_run_id" = r."id" AND m."org_id" = r."org_id"
  WHERE m."meta"->>'confidential' = 'true' AND jsonb_exists(m."meta", 'artifacts');
