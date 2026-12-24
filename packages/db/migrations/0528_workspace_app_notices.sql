CREATE TABLE "workspace_app_notice_more" (
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"notification_id" uuid NOT NULL,
	"key" text NOT NULL,
	CONSTRAINT "workspace_app_notice_more_notification_id_key_pk" PRIMARY KEY("notification_id","key")
);
--> statement-breakpoint
CREATE TABLE "workspace_app_notice_outsiders" (
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"approved_by_user_id" text,
	"approved_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_app_notice_outsiders_app_id_user_id_pk" PRIMARY KEY("app_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "workspace_app_notice_people" (
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"muted_at" timestamp with time zone,
	"day" text,
	"informs" integer DEFAULT 0 NOT NULL,
	"waits" integer DEFAULT 0 NOT NULL,
	"pushed_at" timestamp with time zone,
	"alerted_at" timestamp with time zone,
	CONSTRAINT "workspace_app_notice_people_app_id_user_id_pk" PRIMARY KEY("app_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "workspace_app_notices" (
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"key" text NOT NULL,
	"asked" uuid NOT NULL,
	"notice" jsonb,
	"at" timestamp with time zone NOT NULL,
	CONSTRAINT "workspace_app_notices_app_id_key_pk" PRIMARY KEY("app_id","key")
);
--> statement-breakpoint
ALTER TABLE "workspace_app_notice_more" ADD CONSTRAINT "workspace_app_notice_more_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_notice_more" ADD CONSTRAINT "workspace_app_notice_more_app_id_workspace_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_notice_more" ADD CONSTRAINT "workspace_app_notice_more_notification_id_notifications_id_fk" FOREIGN KEY ("notification_id") REFERENCES "public"."notifications"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_notice_outsiders" ADD CONSTRAINT "workspace_app_notice_outsiders_app_id_workspace_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_notice_outsiders" ADD CONSTRAINT "workspace_app_notice_outsiders_approved_by_user_id_users_id_fk" FOREIGN KEY ("approved_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_notice_outsiders" ADD CONSTRAINT "workspace_app_notice_outsiders_member_fk" FOREIGN KEY ("org_id","user_id") REFERENCES "public"."organization_members"("org_id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_notice_people" ADD CONSTRAINT "workspace_app_notice_people_app_id_workspace_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_notice_people" ADD CONSTRAINT "workspace_app_notice_people_member_fk" FOREIGN KEY ("org_id","user_id") REFERENCES "public"."organization_members"("org_id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_notices" ADD CONSTRAINT "workspace_app_notices_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_notices" ADD CONSTRAINT "workspace_app_notices_app_id_workspace_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "workspace_app_notice_more_app_id_key_index" ON "workspace_app_notice_more" USING btree ("app_id","key");--> statement-breakpoint
CREATE INDEX "workspace_app_notice_more_org_id_index" ON "workspace_app_notice_more" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_notice_outsiders_org_id_user_id_index" ON "workspace_app_notice_outsiders" USING btree ("org_id","user_id");--> statement-breakpoint
CREATE INDEX "workspace_app_notice_people_org_id_user_id_index" ON "workspace_app_notice_people" USING btree ("org_id","user_id");--> statement-breakpoint
CREATE INDEX "workspace_app_notices_org_id_index" ON "workspace_app_notices" USING btree ("org_id");