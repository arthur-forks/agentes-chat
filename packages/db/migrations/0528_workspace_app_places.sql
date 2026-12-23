CREATE TABLE "workspace_app_places" (
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"place" text NOT NULL,
	"position" integer NOT NULL,
	CONSTRAINT "workspace_app_places_app_id_user_id_pk" PRIMARY KEY("app_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "workspace_app_places" ADD CONSTRAINT "workspace_app_places_app_id_workspace_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_places" ADD CONSTRAINT "workspace_app_places_member_fk" FOREIGN KEY ("org_id","user_id") REFERENCES "public"."organization_members"("org_id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "workspace_app_places_org_id_user_id_index" ON "workspace_app_places" USING btree ("org_id","user_id");