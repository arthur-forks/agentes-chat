CREATE TABLE "workspace_app_heard" (
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"message_id" uuid NOT NULL,
	"channel_id" uuid NOT NULL,
	"change" text,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"rev" integer DEFAULT 1 NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"due_at" timestamp with time zone,
	"queued_at" timestamp with time zone,
	"claim" uuid,
	CONSTRAINT "workspace_app_heard_pk" PRIMARY KEY("app_id","message_id")
);
--> statement-breakpoint
CREATE TABLE "workspace_app_hearing" (
	"app_id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"skipped" integer DEFAULT 0 NOT NULL,
	"failed_in_a_row" integer DEFAULT 0 NOT NULL,
	"failed_at" timestamp with time zone,
	"error" jsonb,
	"paused_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "workspace_app_posted_files" (
	"artifact_id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"message_id" uuid NOT NULL,
	"path" text NOT NULL,
	"sha256" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workspace_app_posts" (
	"message_id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid,
	"app_name" text NOT NULL,
	"channel_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "workspace_app_bound_places" ADD COLUMN "posts_from" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "workspace_app_bound_places" ADD COLUMN "gap" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_app_heard" ADD CONSTRAINT "workspace_app_heard_app_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_hearing" ADD CONSTRAINT "workspace_app_hearing_app_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_hearing" ADD CONSTRAINT "workspace_app_hearing_org_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_posted_files" ADD CONSTRAINT "workspace_app_posted_files_artifact_fk" FOREIGN KEY ("artifact_id") REFERENCES "public"."artifacts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_posted_files" ADD CONSTRAINT "workspace_app_posted_files_org_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_posted_files" ADD CONSTRAINT "workspace_app_posted_files_post_fk" FOREIGN KEY ("message_id") REFERENCES "public"."workspace_app_posts"("message_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_posts" ADD CONSTRAINT "workspace_app_posts_org_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_posts" ADD CONSTRAINT "workspace_app_posts_app_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "workspace_app_heard_waiting" ON "workspace_app_heard" USING btree ("app_id","at") WHERE "workspace_app_heard"."queued_at" is null;--> statement-breakpoint
CREATE INDEX "workspace_app_heard_places" ON "workspace_app_heard" USING btree ("app_id") WHERE "workspace_app_heard"."queued_at" is not null;--> statement-breakpoint
CREATE INDEX "workspace_app_heard_at" ON "workspace_app_heard" USING btree ("at");--> statement-breakpoint
CREATE INDEX "workspace_app_heard_org" ON "workspace_app_heard" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_hearing_failing" ON "workspace_app_hearing" USING btree ("app_id") WHERE "workspace_app_hearing"."failed_at" is not null;--> statement-breakpoint
CREATE INDEX "workspace_app_hearing_org" ON "workspace_app_hearing" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_posted_files_message" ON "workspace_app_posted_files" USING btree ("message_id");--> statement-breakpoint
CREATE INDEX "workspace_app_posted_files_org" ON "workspace_app_posted_files" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_posts_app" ON "workspace_app_posts" USING btree ("app_id","created_at");--> statement-breakpoint
CREATE INDEX "workspace_app_posts_org" ON "workspace_app_posts" USING btree ("org_id");--> statement-breakpoint
-- A post stays when its app goes (ADR 0414 §6), marked with the name the app had last.
CREATE FUNCTION "workspace_app_posts_named"() RETURNS trigger LANGUAGE plpgsql SET search_path FROM CURRENT AS $f$
BEGIN
  UPDATE workspace_app_posts SET app_name = OLD.name WHERE app_id = OLD.id AND app_name <> OLD.name;
  RETURN OLD;
END $f$;--> statement-breakpoint
CREATE TRIGGER "workspace_app_posts_named" BEFORE DELETE ON "workspace_apps"
  FOR EACH ROW EXECUTE FUNCTION "workspace_app_posts_named"();--> statement-breakpoint
-- What a person or an agent answers under an app's own post, its edits and its deletion (ADR 0406 §6): noted for the
-- app's code by the transaction that wrote it, whoever writes and however, while the live Version has a handler for it.
-- A message outside a thread costs nothing, and one in a thread a look at a primary key. An app's own message is told to
-- no app. The channel may be stopped for having turned private: what is noted is told only once a person lets the app
-- hear there again.
CREATE FUNCTION "workspace_app_hear"() RETURNS trigger LANGUAGE plpgsql SET search_path FROM CURRENT AS $f$
DECLARE
  was boolean := false;
  still boolean := false;
  what text;
  it record;
BEGIN
  IF TG_OP = 'INSERT' THEN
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
  IF TG_OP <> 'INSERT' THEN was := workspace_app_reads_message(OLD.body, OLD.meta, OLD.deleted_at); it := OLD; END IF;
  IF TG_OP <> 'DELETE' THEN still := workspace_app_reads_message(NEW.body, NEW.meta, NEW.deleted_at); it := NEW; END IF;
  IF it.author_type = 'app' OR (NOT was AND NOT still) THEN RETURN NULL; END IF;
  IF TG_OP = 'UPDATE' AND was AND still AND OLD.body = NEW.body
    AND OLD.meta->'artifacts' IS NOT DISTINCT FROM NEW.meta->'artifacts'
    AND OLD.meta->'voice' IS NOT DISTINCT FROM NEW.meta->'voice' THEN RETURN NULL; END IF;
  what := CASE WHEN NOT still THEN 'deleted' WHEN was THEN 'edited' END;
  IF what = 'deleted' THEN
    -- Taken back before the app was told of it at all.
    DELETE FROM workspace_app_heard WHERE message_id = it.id AND change IS NULL AND attempts = 0 AND claim IS NULL
      AND app_id = (SELECT w.app_id FROM workspace_app_posts w WHERE w.message_id = it.thread_id);
    IF FOUND THEN RETURN NULL; END IF;
  END IF;
  INSERT INTO workspace_app_heard (org_id, app_id, message_id, channel_id, change)
    SELECT w.org_id, w.app_id, it.id, it.channel_id, what FROM workspace_app_posts w
      JOIN workspace_apps a ON a.id = w.app_id AND a.archived_at IS NULL
      JOIN workspace_app_versions v ON v.id = a.live_version_id
      WHERE w.message_id = it.thread_id AND w.deleted_at IS NULL AND w.channel_id = it.channel_id
        AND EXISTS (SELECT 1 FROM workspace_app_bound_places p WHERE p.app_id = w.app_id AND p.channel_id = w.channel_id
          AND p.posts_from <= it.created_at AND p.stopped IS DISTINCT FROM 'gone' AND jsonb_exists(v.declaration->'messages', p.need))
        AND NOT EXISTS (SELECT 1 FROM confidential_threads ct WHERE ct.org_id = it.org_id AND ct.root_message_id = it.thread_id)
    ON CONFLICT (app_id, message_id) DO UPDATE SET at = excluded.at, rev = workspace_app_heard.rev + 1,
      change = CASE WHEN excluded.change = 'edited' THEN workspace_app_heard.change ELSE excluded.change END;
  RETURN NULL;
END $f$;--> statement-breakpoint
CREATE TRIGGER "workspace_app_hear_new" AFTER INSERT ON "messages"
  FOR EACH ROW WHEN (NEW.thread_id IS NOT NULL) EXECUTE FUNCTION "workspace_app_hear"();--> statement-breakpoint
CREATE TRIGGER "workspace_app_hear_gone" AFTER DELETE ON "messages"
  FOR EACH ROW WHEN (OLD.thread_id IS NOT NULL) EXECUTE FUNCTION "workspace_app_hear"();--> statement-breakpoint
CREATE TRIGGER "workspace_app_hear_changed" AFTER UPDATE OF "body", "meta", "deleted_at" ON "messages"
  FOR EACH ROW WHEN (NEW.thread_id IS NOT NULL AND (OLD.body IS DISTINCT FROM NEW.body OR OLD.meta IS DISTINCT FROM NEW.meta
    OR OLD.deleted_at IS DISTINCT FROM NEW.deleted_at)) EXECUTE FUNCTION "workspace_app_hear"();
