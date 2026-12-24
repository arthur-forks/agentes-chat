CREATE TABLE "workspace_app_account_fields" (
	"org_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"field" text NOT NULL,
	"stand_in" text NOT NULL,
	"secret_ciphertext" text,
	"wrapped_data_key" text,
	"kek_id" text,
	"vault_item_id" uuid,
	"vault_part" text,
	"pointed_by_user_id" text,
	CONSTRAINT "workspace_app_account_fields_account_id_field_pk" PRIMARY KEY("account_id","field")
);
--> statement-breakpoint
CREATE TABLE "workspace_app_account_reach" (
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"account" text NOT NULL,
	"hosts" text[] NOT NULL,
	"readable" text[] NOT NULL,
	"approved_by_user_id" text,
	"approved_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_app_account_reach_app_id_account_pk" PRIMARY KEY("app_id","account")
);
--> statement-breakpoint
CREATE TABLE "workspace_app_accounts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"account" text NOT NULL,
	"revision" uuid NOT NULL,
	"connected_as" text,
	"connected_by_user_id" text,
	"connected_at" timestamp with time zone DEFAULT now() NOT NULL,
	"broken" text,
	"broken_at" timestamp with time zone,
	"broken_said" text,
	CONSTRAINT "workspace_app_accounts_appId_account_unique" UNIQUE("app_id","account")
);
--> statement-breakpoint
ALTER TABLE "vault_uses" ADD COLUMN "workspace_app_id" uuid;--> statement-breakpoint
ALTER TABLE "workspace_app_account_fields" ADD CONSTRAINT "workspace_app_account_fields_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_account_fields" ADD CONSTRAINT "workspace_app_account_fields_account_id_workspace_app_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."workspace_app_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_account_fields" ADD CONSTRAINT "workspace_app_account_fields_vault_item_id_vault_items_id_fk" FOREIGN KEY ("vault_item_id") REFERENCES "public"."vault_items"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_account_fields" ADD CONSTRAINT "workspace_app_account_fields_pointed_by_user_id_users_id_fk" FOREIGN KEY ("pointed_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_account_reach" ADD CONSTRAINT "workspace_app_account_reach_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_account_reach" ADD CONSTRAINT "workspace_app_account_reach_app_id_workspace_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_account_reach" ADD CONSTRAINT "workspace_app_account_reach_approved_by_user_id_users_id_fk" FOREIGN KEY ("approved_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_accounts" ADD CONSTRAINT "workspace_app_accounts_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_accounts" ADD CONSTRAINT "workspace_app_accounts_app_id_workspace_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_accounts" ADD CONSTRAINT "workspace_app_accounts_connected_by_user_id_users_id_fk" FOREIGN KEY ("connected_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "workspace_app_account_fields_org_id_index" ON "workspace_app_account_fields" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_account_fields_vault_item_id_index" ON "workspace_app_account_fields" USING btree ("vault_item_id") WHERE "workspace_app_account_fields"."vault_item_id" is not null;--> statement-breakpoint
CREATE INDEX "workspace_app_account_reach_org_id_index" ON "workspace_app_account_reach" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_accounts_org_id_index" ON "workspace_app_accounts" USING btree ("org_id");--> statement-breakpoint
ALTER TABLE "vault_uses" ADD CONSTRAINT "vault_uses_workspace_app_id_workspace_apps_id_fk" FOREIGN KEY ("workspace_app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE set null ON UPDATE no action;