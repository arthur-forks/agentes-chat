CREATE TABLE "workspace_app_account_sign_ins" (
	"account_id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"client_id" uuid,
	"sign_in" jsonb NOT NULL,
	"refresh_ciphertext" text,
	"wrapped_data_key" text,
	"kek_id" text,
	"expires_at" timestamp with time zone,
	"renewing_until" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "workspace_app_sign_in_clients" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid,
	"authorization_url" text NOT NULL,
	"token_url" text NOT NULL,
	"issuer" text,
	"registration_url" text,
	"registered_return_url" text,
	"client_id" text,
	"name" text,
	"secret_ciphertext" text,
	"wrapped_data_key" text,
	"kek_id" text,
	"secret_expires_at" timestamp with time zone,
	"token_auth_method" text,
	"saved_by_user_id" text,
	"saved_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"retired_at" timestamp with time zone,
	"registering_until" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "workspace_app_sign_in_states" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"account" text NOT NULL,
	"user_id" text NOT NULL,
	"client_id" uuid NOT NULL,
	"over" uuid,
	"sign_in" jsonb NOT NULL,
	"state_hash" text NOT NULL,
	"verifier_ciphertext" text NOT NULL,
	"verifier_data_key" text NOT NULL,
	"verifier_kek_id" text NOT NULL,
	"issuer" text,
	"issuer_required" boolean DEFAULT false NOT NULL,
	"return_url" text NOT NULL,
	"return_to" text NOT NULL,
	"arrived_at" timestamp with time zone,
	"taken_at" timestamp with time zone,
	"ended" text,
	"said" text,
	"tokens_ciphertext" text,
	"tokens_data_key" text,
	"tokens_kek_id" text,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "workspace_app_sign_in_states_stateHash_unique" UNIQUE("state_hash")
);
--> statement-breakpoint
ALTER TABLE "workspace_app_account_reach" ADD COLUMN "sign_ins" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_app_account_sign_ins" ADD CONSTRAINT "workspace_app_account_sign_ins_account_id_workspace_app_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."workspace_app_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_account_sign_ins" ADD CONSTRAINT "workspace_app_account_sign_ins_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_account_sign_ins" ADD CONSTRAINT "workspace_app_account_sign_ins_client_id_workspace_app_sign_in_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."workspace_app_sign_in_clients"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_sign_in_clients" ADD CONSTRAINT "workspace_app_sign_in_clients_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_sign_in_clients" ADD CONSTRAINT "workspace_app_sign_in_clients_app_id_workspace_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_sign_in_clients" ADD CONSTRAINT "workspace_app_sign_in_clients_saved_by_user_id_users_id_fk" FOREIGN KEY ("saved_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_sign_in_states" ADD CONSTRAINT "workspace_app_sign_in_states_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_sign_in_states" ADD CONSTRAINT "workspace_app_sign_in_states_app_id_workspace_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_sign_in_states" ADD CONSTRAINT "workspace_app_sign_in_states_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_sign_in_states" ADD CONSTRAINT "workspace_app_sign_in_states_client_id_workspace_app_sign_in_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."workspace_app_sign_in_clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "workspace_app_account_sign_ins_org_id_index" ON "workspace_app_account_sign_ins" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_account_sign_ins_client_id_index" ON "workspace_app_account_sign_ins" USING btree ("client_id");--> statement-breakpoint
CREATE INDEX "workspace_app_sign_in_clients_org_id_index" ON "workspace_app_sign_in_clients" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_sign_in_clients_app_id_index" ON "workspace_app_sign_in_clients" USING btree ("app_id");--> statement-breakpoint
CREATE UNIQUE INDEX "workspace_app_sign_in_clients_registered" ON "workspace_app_sign_in_clients" USING btree ("app_id","authorization_url","token_url","issuer") WHERE "workspace_app_sign_in_clients"."registration_url" is not null and "workspace_app_sign_in_clients"."retired_at" is null;--> statement-breakpoint
CREATE INDEX "workspace_app_sign_in_states_org_id_index" ON "workspace_app_sign_in_states" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_sign_in_states_expires_at_index" ON "workspace_app_sign_in_states" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "workspace_app_sign_in_states_app_id_user_id_index" ON "workspace_app_sign_in_states" USING btree ("app_id","user_id");