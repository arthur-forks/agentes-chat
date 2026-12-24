CREATE TABLE "workspace_app_hosts" (
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"host" text NOT NULL,
	"post_reads" boolean DEFAULT false NOT NULL,
	"approved_by_user_id" text,
	"approved_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_app_hosts_app_id_host_pk" PRIMARY KEY("app_id","host")
);
--> statement-breakpoint
ALTER TABLE "workspace_app_hosts" ADD CONSTRAINT "workspace_app_hosts_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_hosts" ADD CONSTRAINT "workspace_app_hosts_app_id_workspace_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_hosts" ADD CONSTRAINT "workspace_app_hosts_approved_by_user_id_users_id_fk" FOREIGN KEY ("approved_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "workspace_app_hosts_org_id_index" ON "workspace_app_hosts" USING btree ("org_id");