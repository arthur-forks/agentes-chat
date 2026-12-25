CREATE TABLE "workspace_app_account_changes" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "workspace_app_account_changes_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"account" text NOT NULL,
	"key" text NOT NULL,
	"state" text NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"due_at" timestamp with time zone,
	"queued_at" timestamp with time zone,
	"claim" uuid,
	"error" jsonb,
	"halted_at" timestamp with time zone,
	"reminded_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "workspace_app_accounts" DROP CONSTRAINT "workspace_app_accounts_same";--> statement-breakpoint
ALTER TABLE "workspace_app_listeners" ADD COLUMN "started_by_user_id" text;--> statement-breakpoint
ALTER TABLE "workspace_app_account_reach" ADD COLUMN "held" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_app_accounts" ADD COLUMN "key" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_app_account_changes" ADD CONSTRAINT "workspace_app_account_changes_org_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_account_changes" ADD CONSTRAINT "workspace_app_account_changes_app_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "workspace_app_account_changes_key" ON "workspace_app_account_changes" USING btree ("app_id","account","key","id");--> statement-breakpoint
CREATE INDEX "workspace_app_account_changes_halted" ON "workspace_app_account_changes" USING btree ("halted_at") WHERE "workspace_app_account_changes"."halted_at" is not null;--> statement-breakpoint
CREATE INDEX "workspace_app_account_changes_org" ON "workspace_app_account_changes" USING btree ("org_id");--> statement-breakpoint
ALTER TABLE "workspace_app_listeners" ADD CONSTRAINT "workspace_app_listeners_started_by_fk" FOREIGN KEY ("started_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_accounts" ADD CONSTRAINT "workspace_app_accounts_same" UNIQUE NULLS NOT DISTINCT("app_id","account","key","person_user_id");