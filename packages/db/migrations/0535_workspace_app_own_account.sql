CREATE TABLE "workspace_app_lending" (
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"what" text NOT NULL,
	"answered_at" timestamp with time zone DEFAULT now() NOT NULL,
	"taken_back_at" timestamp with time zone,
	CONSTRAINT "workspace_app_lending_app_id_user_id_what_pk" PRIMARY KEY("app_id","user_id","what")
);
--> statement-breakpoint
ALTER TABLE "workspace_app_accounts" DROP CONSTRAINT "workspace_app_accounts_appId_account_unique";--> statement-breakpoint
DROP INDEX "workspace_app_accounts_org_id_index";--> statement-breakpoint
ALTER TABLE "workspace_app_sign_in_states" ADD COLUMN "lends" jsonb;--> statement-breakpoint
ALTER TABLE "workspace_app_accounts" ADD COLUMN "person_user_id" text;--> statement-breakpoint
ALTER TABLE "workspace_app_accounts" ADD COLUMN "away" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_app_accounts" ADD COLUMN "agreed_hosts" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_app_lending" ADD CONSTRAINT "workspace_app_lending_app_id_workspace_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_lending" ADD CONSTRAINT "workspace_app_lending_member_fk" FOREIGN KEY ("org_id","user_id") REFERENCES "public"."organization_members"("org_id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "workspace_app_lending_org_id_user_id_index" ON "workspace_app_lending" USING btree ("org_id","user_id");--> statement-breakpoint
ALTER TABLE "workspace_app_accounts" ADD CONSTRAINT "workspace_app_accounts_member_fk" FOREIGN KEY ("org_id","person_user_id") REFERENCES "public"."organization_members"("org_id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "workspace_app_accounts_org_id_person_user_id_index" ON "workspace_app_accounts" USING btree ("org_id","person_user_id");--> statement-breakpoint
ALTER TABLE "workspace_app_accounts" ADD CONSTRAINT "workspace_app_accounts_same" UNIQUE NULLS NOT DISTINCT("app_id","account","person_user_id");