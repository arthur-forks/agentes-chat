CREATE TABLE "workspace_app_view_reach" (
	"app_id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"approved_by_user_id" text,
	"approved_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workspace_app_view_reads" (
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"day" date NOT NULL,
	"kind" text NOT NULL,
	"place" text DEFAULT '' NOT NULL,
	"started_by" text DEFAULT '' NOT NULL,
	"started_name" text DEFAULT '' NOT NULL,
	"started_id" uuid,
	"reads" integer NOT NULL,
	"items" integer NOT NULL,
	"last_at" timestamp with time zone NOT NULL,
	CONSTRAINT "workspace_app_view_reads_app_id_user_id_day_kind_place_started_by_started_name_pk" PRIMARY KEY("app_id","user_id","day","kind","place","started_by","started_name")
);
--> statement-breakpoint
CREATE TABLE "workspace_app_views" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"away" boolean NOT NULL,
	"with_history" boolean NOT NULL,
	"reads_from" timestamp with time zone DEFAULT now() NOT NULL,
	"gap" boolean DEFAULT false NOT NULL,
	"lent_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_app_views_person" UNIQUE("app_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "workspace_app_view_reach" ADD CONSTRAINT "workspace_app_view_reach_app_id_workspace_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_view_reach" ADD CONSTRAINT "workspace_app_view_reach_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_view_reach" ADD CONSTRAINT "workspace_app_view_reach_approved_by_user_id_users_id_fk" FOREIGN KEY ("approved_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_view_reads" ADD CONSTRAINT "workspace_app_view_reads_app_id_workspace_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_view_reads" ADD CONSTRAINT "workspace_app_view_reads_member_fk" FOREIGN KEY ("org_id","user_id") REFERENCES "public"."organization_members"("org_id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_views" ADD CONSTRAINT "workspace_app_views_app_id_workspace_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_views" ADD CONSTRAINT "workspace_app_views_member_fk" FOREIGN KEY ("org_id","user_id") REFERENCES "public"."organization_members"("org_id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "workspace_app_view_reach_org_id_index" ON "workspace_app_view_reach" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_view_reads_org_id_user_id_index" ON "workspace_app_view_reads" USING btree ("org_id","user_id");--> statement-breakpoint
CREATE INDEX "workspace_app_view_reads_day_index" ON "workspace_app_view_reads" USING btree ("day");--> statement-breakpoint
CREATE INDEX "workspace_app_views_org_id_user_id_index" ON "workspace_app_views" USING btree ("org_id","user_id");--> statement-breakpoint
CREATE INDEX "workspace_app_views_org_id_index" ON "workspace_app_views" USING btree ("org_id") WHERE "workspace_app_views"."away";--> statement-breakpoint
-- The ways a message reaches apps, as the migration workspace_apps made them, and one more: the channels a person is in, for
-- an app that hears in the name of those who lent it their view also for when they are away (ADR 0406 §6, ADR 0409 §7). Its
-- `place_id` is that view. Never a direct conversation, nor a channel the person only administers.
CREATE OR REPLACE FUNCTION "workspace_app_ways"(channel uuid, thread uuid, said_at timestamptz) RETURNS TABLE ("app_id" uuid, "place_id" uuid, "reads" boolean)
LANGUAGE sql STABLE BEGIN ATOMIC
  SELECT p."app_id", p."id", p."with_history" OR p."reads_from" <= said_at FROM "workspace_app_bound_places" p
    JOIN "workspace_apps" a ON a."id" = p."app_id" AND a."deleted_at" IS NULL
    JOIN "workspace_app_versions" v ON v."id" = a."live_version_id" AND jsonb_exists(v."declaration"->'messages', p."need")
    WHERE p."channel_id" = channel AND p."stopped" IS DISTINCT FROM 'gone'
      AND (p."with_history" OR p."reads_from" <= said_at OR (p."posts_from" <= said_at AND EXISTS (
        SELECT 1 FROM "workspace_app_posts" w WHERE w."message_id" = thread AND w."app_id" = p."app_id"
          AND w."channel_id" = channel AND w."deleted_at" IS NULL)))
  UNION ALL
  SELECT l."app_id", l."id", true FROM "channel_members" cm
    JOIN "channels" c ON c."id" = cm."channel_id" AND c."kind" = 'channel' AND c."dm_key" IS NULL
      AND c."archived_at" IS NULL AND c."deleted_at" IS NULL
    JOIN "workspace_app_views" l ON l."org_id" = cm."org_id" AND l."user_id" = cm."user_id" AND l."away"
      AND (l."with_history" OR l."reads_from" <= said_at)
    JOIN "workspace_apps" a ON a."id" = l."app_id" AND a."deleted_at" IS NULL
    JOIN "workspace_app_versions" v ON v."id" = a."live_version_id" AND v."declaration"->'lentView'->>'hears' = 'true'
    WHERE cm."channel_id" = channel;
END;--> statement-breakpoint
-- The same as it was there, but for its first look, which sees the lent views too.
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
