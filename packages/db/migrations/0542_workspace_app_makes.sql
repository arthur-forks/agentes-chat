CREATE TABLE "workspace_app_made" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid,
	"app_name" text NOT NULL,
	"artifact_id" uuid,
	"page_id" uuid,
	"issue_id" uuid,
	"assigned_to" text,
	"people" text[],
	"shared_as" jsonb,
	"theirs" boolean DEFAULT false NOT NULL,
	"settled_as" text,
	"left_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_app_made_one" CHECK (num_nonnulls("workspace_app_made"."artifact_id", "workspace_app_made"."page_id", "workspace_app_made"."issue_id") = 1)
);
--> statement-breakpoint
CREATE TABLE "workspace_app_made_counts" (
	"app_id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"minute" timestamp with time zone NOT NULL,
	"written" integer NOT NULL,
	"day" timestamp with time zone NOT NULL,
	"made" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workspace_app_makes_reach" (
	"app_id" uuid NOT NULL,
	"what" text NOT NULL,
	"org_id" uuid NOT NULL,
	"approved_by_user_id" text,
	"approved_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_app_makes_reach_pk" PRIMARY KEY("app_id","what")
);
--> statement-breakpoint
ALTER TABLE "workspace_app_made" ADD CONSTRAINT "workspace_app_made_org_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_made" ADD CONSTRAINT "workspace_app_made_app_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_made" ADD CONSTRAINT "workspace_app_made_artifact_fk" FOREIGN KEY ("artifact_id") REFERENCES "public"."artifacts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_made" ADD CONSTRAINT "workspace_app_made_page_fk" FOREIGN KEY ("page_id") REFERENCES "public"."wiki_pages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_made_counts" ADD CONSTRAINT "workspace_app_made_counts_app_id_workspace_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_made_counts" ADD CONSTRAINT "workspace_app_made_counts_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_makes_reach" ADD CONSTRAINT "workspace_app_makes_reach_app_id_workspace_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_makes_reach" ADD CONSTRAINT "workspace_app_makes_reach_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_makes_reach" ADD CONSTRAINT "workspace_app_makes_reach_approved_by_user_id_users_id_fk" FOREIGN KEY ("approved_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "workspace_app_made_artifact" ON "workspace_app_made" USING btree ("artifact_id") WHERE "workspace_app_made"."artifact_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "workspace_app_made_page" ON "workspace_app_made" USING btree ("page_id") WHERE "workspace_app_made"."page_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "workspace_app_made_issue" ON "workspace_app_made" USING btree ("issue_id") WHERE "workspace_app_made"."issue_id" is not null;--> statement-breakpoint
CREATE INDEX "workspace_app_made_app" ON "workspace_app_made" USING btree ("app_id","id");--> statement-breakpoint
CREATE INDEX "workspace_app_made_org" ON "workspace_app_made" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_made_counts_org" ON "workspace_app_made_counts" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_makes_reach_org" ON "workspace_app_makes_reach" USING btree ("org_id");--> statement-breakpoint
-- What an app made keeps its last name once it is deleted, as its posts do (the trigger `workspace_app_posts_named`).
CREATE FUNCTION "workspace_app_made_named"() RETURNS trigger LANGUAGE plpgsql SET search_path FROM CURRENT AS $f$
BEGIN
  UPDATE workspace_app_made SET app_name = OLD.name WHERE app_id = OLD.id AND app_name <> OLD.name;
  RETURN OLD;
END $f$;--> statement-breakpoint
CREATE TRIGGER "workspace_app_made_named" BEFORE DELETE ON "workspace_apps"
  FOR EACH ROW EXECUTE FUNCTION "workspace_app_made_named"();
