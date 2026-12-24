CREATE TABLE "workspace_app_execution_events" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "workspace_app_execution_events_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"org_id" uuid NOT NULL,
	"execution_id" uuid NOT NULL,
	"name" text NOT NULL,
	"payload" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workspace_app_execution_logs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"execution_id" uuid NOT NULL,
	"step_id" uuid,
	"at" timestamp with time zone NOT NULL,
	"lines" jsonb NOT NULL,
	"changes" jsonb NOT NULL,
	"bytes" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workspace_app_execution_steps" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"execution_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"nth" integer NOT NULL,
	"state" text DEFAULT 'open' NOT NULL,
	"seq" integer,
	"came_after" integer DEFAULT 0 NOT NULL,
	"aside" boolean DEFAULT false NOT NULL,
	"options" jsonb,
	"due_at" timestamp with time zone,
	"waits_for" uuid,
	"result" text,
	"error" jsonb,
	"tries" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	CONSTRAINT "workspace_app_execution_steps_which" UNIQUE("execution_id","kind","name","nth")
);
--> statement-breakpoint
CREATE TABLE "workspace_app_execution_work" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"execution_id" uuid NOT NULL,
	"step_id" uuid,
	"due_at" timestamp with time zone DEFAULT now() NOT NULL,
	"queued_at" timestamp with time zone,
	"claim" uuid,
	"claimed_at" timestamp with time zone,
	"solo" boolean DEFAULT false NOT NULL,
	"begun" integer DEFAULT 0 NOT NULL,
	"failures" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workspace_app_executions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"moves_to_id" uuid,
	"moved_from_id" uuid,
	"name" text NOT NULL,
	"key" text,
	"title" text,
	"link" text,
	"input" text,
	"started_by" jsonb NOT NULL,
	"parent_id" uuid,
	"webhook_call_id" uuid,
	"firing_id" uuid,
	"alone" boolean DEFAULT false NOT NULL,
	"at_once" integer,
	"per" text,
	"state" text NOT NULL,
	"halt" jsonb,
	"halted_at" timestamp with time zone,
	"reminded_at" timestamp with time zone,
	"result" text,
	"seq" integer DEFAULT 0 NOT NULL,
	"steps" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"starts_at" timestamp with time zone DEFAULT now() NOT NULL,
	"began_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	CONSTRAINT "workspace_app_executions_key" UNIQUE("app_id","name","key")
);
--> statement-breakpoint
CREATE TABLE "workspace_app_step_receipts" (
	"step_id" uuid NOT NULL,
	"what" uuid NOT NULL,
	"org_id" uuid NOT NULL,
	"answer" text NOT NULL,
	CONSTRAINT "workspace_app_step_receipts_step_id_what_pk" PRIMARY KEY("step_id","what")
);
--> statement-breakpoint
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
CREATE TABLE "workspace_app_schedule_firings" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"schedule_id" uuid NOT NULL,
	"slot" timestamp with time zone NOT NULL,
	"missed" integer NOT NULL,
	"skipped" integer DEFAULT 0 NOT NULL,
	"state" text NOT NULL,
	"why" text,
	"started_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	"ms" integer,
	"error" jsonb,
	"attempts" integer DEFAULT 0 NOT NULL,
	"due_at" timestamp with time zone,
	"queued_at" timestamp with time zone,
	"claim" uuid,
	"failed" boolean,
	CONSTRAINT "workspace_app_schedule_firings_slot" UNIQUE("schedule_id","slot")
);
--> statement-breakpoint
CREATE TABLE "workspace_app_schedules" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"name" text NOT NULL,
	"timing" jsonb,
	"next_at" timestamp with time zone,
	"offset_ms" integer NOT NULL,
	"due_at" timestamp with time zone,
	"off_at" timestamp with time zone,
	"paused_at" timestamp with time zone,
	"failed_in_a_row" integer DEFAULT 0 NOT NULL,
	"failed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_app_schedules_name" UNIQUE("app_id","name")
);
--> statement-breakpoint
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
	"lends" jsonb,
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
CREATE TABLE "workspace_app_stored_files" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid,
	"path" text collate "C" NOT NULL,
	"state" text NOT NULL,
	"size" bigint NOT NULL,
	"content_type" text NOT NULL,
	"width" integer,
	"height" integer,
	"sha256" text NOT NULL,
	"crc" bigint NOT NULL,
	"storage_config_id" uuid,
	"blob_key" text NOT NULL,
	"store_upload_id" text,
	"part_size" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"beat_at" timestamp with time zone DEFAULT now() NOT NULL,
	"drop_after" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "workspace_app_stored_hours" (
	"app_id" uuid NOT NULL,
	"hour" timestamp with time zone NOT NULL,
	"org_id" uuid NOT NULL,
	"bytes" bigint NOT NULL,
	"platform_bytes" bigint NOT NULL,
	CONSTRAINT "workspace_app_stored_hours_app_id_hour_pk" PRIMARY KEY("app_id","hour")
);
--> statement-breakpoint
CREATE TABLE "workspace_app_stored_totals" (
	"app_id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"files" integer DEFAULT 0 NOT NULL,
	"platform_bytes" bigint DEFAULT 0 NOT NULL,
	"own_bytes" bigint DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workspace_app_webhook_bodies" (
	"call_id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"told" text NOT NULL,
	"body" "bytea" NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workspace_app_webhook_calls" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"webhook_id" uuid NOT NULL,
	"state" text NOT NULL,
	"method" text NOT NULL,
	"status" integer NOT NULL,
	"bytes" bigint NOT NULL,
	"body_bytes" bigint NOT NULL,
	"received_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	"ms" integer,
	"times" integer DEFAULT 1 NOT NULL,
	"minute" timestamp with time zone,
	"why" text,
	"error" jsonb,
	"delivery" text,
	"live" boolean DEFAULT true NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"due_at" timestamp with time zone,
	"queued_at" timestamp with time zone,
	"claim" uuid,
	"halted_at" timestamp with time zone,
	"reminded_at" timestamp with time zone,
	"what" text,
	"failed" boolean,
	"judged" integer
);
--> statement-breakpoint
CREATE TABLE "workspace_app_webhook_room" (
	"app_id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"calls" integer NOT NULL,
	"bytes" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workspace_app_webhooks" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"name" text NOT NULL,
	"key_id" uuid NOT NULL,
	"methods" text[] NOT NULL,
	"unsigned" boolean DEFAULT false NOT NULL,
	"approved_at" timestamp with time zone,
	"approved_by_user_id" text,
	"secret_ciphertext" text,
	"wrapped_data_key" text,
	"kek_id" text,
	"secret_made_at" timestamp with time zone,
	"paused_at" timestamp with time zone,
	"judged" integer DEFAULT 0 NOT NULL,
	"resumed_from" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_app_webhooks_name" UNIQUE("app_id","name"),
	CONSTRAINT "workspace_app_webhooks_key" UNIQUE("key_id")
);
--> statement-breakpoint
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
	"own" boolean DEFAULT false NOT NULL,
	"hosts" text[] NOT NULL,
	"readable" text[] NOT NULL,
	"sign_ins" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"approved_by_user_id" text,
	"approved_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_app_account_reach_app_id_account_own_pk" PRIMARY KEY("app_id","account","own")
);
--> statement-breakpoint
CREATE TABLE "workspace_app_accounts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"account" text NOT NULL,
	"person_user_id" text,
	"away" boolean DEFAULT false NOT NULL,
	"agreed_hosts" text[] DEFAULT '{}'::text[] NOT NULL,
	"revision" uuid NOT NULL,
	"connected_as" text,
	"connected_by_user_id" text,
	"connected_at" timestamp with time zone DEFAULT now() NOT NULL,
	"broken" text,
	"broken_at" timestamp with time zone,
	"broken_said" text,
	CONSTRAINT "workspace_app_accounts_same" UNIQUE NULLS NOT DISTINCT("app_id","account","person_user_id")
);
--> statement-breakpoint
CREATE TABLE "workspace_app_audience" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"user_id" text,
	"role_id" uuid,
	"level" text NOT NULL,
	"approved_by_user_id" text,
	"approved_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_app_audience_same" UNIQUE NULLS NOT DISTINCT("app_id","user_id","role_id")
);
--> statement-breakpoint
CREATE TABLE "workspace_app_databases" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"shape_version_id" uuid,
	"checked_lists" text,
	"bytes" bigint DEFAULT 0 NOT NULL,
	"measured_at" timestamp with time zone,
	"broken" text,
	"broken_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_app_databases_appId_unique" UNIQUE("app_id")
);
--> statement-breakpoint
CREATE TABLE "workspace_app_downloads" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"storage_config_id" uuid,
	"blob_key" text NOT NULL,
	"store_upload_id" text,
	"ready_at" timestamp with time zone,
	"failed_at" timestamp with time zone,
	"size" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_app_downloads_appId_userId_unique" UNIQUE("app_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "workspace_app_files" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"sha256" text NOT NULL,
	"size" integer NOT NULL,
	"storage_config_id" uuid,
	"blob_key" text NOT NULL,
	"lost_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_app_files_appId_sha256_unique" UNIQUE("app_id","sha256")
);
--> statement-breakpoint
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
CREATE TABLE "workspace_app_outside_calls" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"step_id" uuid,
	"host" text NOT NULL,
	"method" text NOT NULL,
	"status" integer,
	"error" text,
	"sent_bytes" bigint NOT NULL,
	"received_bytes" bigint NOT NULL,
	"ms" integer NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workspace_app_page_errors" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"digest" text NOT NULL,
	"kind" text NOT NULL,
	"message" text NOT NULL,
	"stack" text,
	"route" text NOT NULL,
	"times" integer DEFAULT 1 NOT NULL,
	"first_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_app_page_errors_same" UNIQUE("version_id","digest")
);
--> statement-breakpoint
CREATE TABLE "workspace_app_places" (
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"place" text NOT NULL,
	"position" integer NOT NULL,
	CONSTRAINT "workspace_app_places_app_id_user_id_pk" PRIMARY KEY("app_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "workspace_app_requests" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"pieces" jsonb NOT NULL,
	"why" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"superseded_by" uuid,
	"user_id" text,
	"agent_id" uuid,
	"sent_at" timestamp with time zone,
	"decided_by_user_id" text,
	"decided_at" timestamp with time zone,
	"approved" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workspace_app_revisions" (
	"app_id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"revision" bigint NOT NULL,
	"everything" bigint DEFAULT 0 NOT NULL,
	"tables" jsonb DEFAULT '{}'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workspace_app_tools" (
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"tool" text NOT NULL,
	"kind" text NOT NULL,
	"approval" text NOT NULL,
	"offered_by_user_id" text,
	"offered_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_app_tools_app_id_tool_pk" PRIMARY KEY("app_id","tool")
);
--> statement-breakpoint
CREATE TABLE "workspace_app_version_files" (
	"org_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"role" text NOT NULL,
	"path" text NOT NULL,
	"file_id" uuid NOT NULL,
	CONSTRAINT "workspace_app_version_files_version_id_role_path_pk" PRIMARY KEY("version_id","role","path")
);
--> statement-breakpoint
CREATE TABLE "workspace_app_versions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"base_number" integer,
	"declaration" jsonb NOT NULL,
	"pieces" jsonb NOT NULL,
	"replaced" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"protocol" integer NOT NULL,
	"app_package" text NOT NULL,
	"kit_major" integer,
	"compatibility_date" text NOT NULL,
	"compatibility_flags" jsonb NOT NULL,
	"message" text NOT NULL,
	"held" boolean DEFAULT false NOT NULL,
	"live_at" timestamp with time zone,
	"needed_until" timestamp with time zone,
	"moving" jsonb,
	"user_id" text,
	"agent_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_app_versions_appId_number_unique" UNIQUE("app_id","number")
);
--> statement-breakpoint
CREATE TABLE "workspace_apps" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"handle" text NOT NULL,
	"name" text NOT NULL,
	"owner_user_id" text,
	"builder_agent_id" uuid,
	"live_version_id" uuid,
	"goes_live_alone" boolean DEFAULT false NOT NULL,
	"paused_at" timestamp with time zone,
	"paused_by_user_id" text,
	"killed_at" timestamp with time zone,
	"resumed_at" timestamp with time zone,
	"owner_left_at" timestamp with time zone,
	"archived_at" timestamp with time zone,
	"archived_by_user_id" text,
	"noted_pauses" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_apps_orgId_handle_unique" UNIQUE("org_id","handle")
);
--> statement-breakpoint
-- deploy-safe: nothing deletes a connection's row but its workspace going, which takes its rules with its agents
ALTER TABLE "approval_rules" DROP CONSTRAINT "approval_rules_connection_id_connector_connections_id_fk";
--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "apps_paused_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "vault_uses" ADD COLUMN "workspace_app_id" uuid;--> statement-breakpoint
ALTER TABLE "workspace_app_execution_events" ADD CONSTRAINT "workspace_app_execution_events_org_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_execution_events" ADD CONSTRAINT "workspace_app_execution_events_execution_fk" FOREIGN KEY ("execution_id") REFERENCES "public"."workspace_app_executions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_execution_logs" ADD CONSTRAINT "workspace_app_execution_logs_org_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_execution_logs" ADD CONSTRAINT "workspace_app_execution_logs_app_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_execution_logs" ADD CONSTRAINT "workspace_app_execution_logs_execution_fk" FOREIGN KEY ("execution_id") REFERENCES "public"."workspace_app_executions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_execution_logs" ADD CONSTRAINT "workspace_app_execution_logs_step_fk" FOREIGN KEY ("step_id") REFERENCES "public"."workspace_app_execution_steps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_execution_steps" ADD CONSTRAINT "workspace_app_execution_steps_org_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_execution_steps" ADD CONSTRAINT "workspace_app_execution_steps_execution_fk" FOREIGN KEY ("execution_id") REFERENCES "public"."workspace_app_executions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_execution_work" ADD CONSTRAINT "workspace_app_execution_work_org_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_execution_work" ADD CONSTRAINT "workspace_app_execution_work_app_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_execution_work" ADD CONSTRAINT "workspace_app_execution_work_execution_fk" FOREIGN KEY ("execution_id") REFERENCES "public"."workspace_app_executions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_execution_work" ADD CONSTRAINT "workspace_app_execution_work_step_fk" FOREIGN KEY ("step_id") REFERENCES "public"."workspace_app_execution_steps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_executions" ADD CONSTRAINT "workspace_app_executions_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_executions" ADD CONSTRAINT "workspace_app_executions_parent_id_workspace_app_executions_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."workspace_app_executions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_executions" ADD CONSTRAINT "workspace_app_executions_app_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_executions" ADD CONSTRAINT "workspace_app_executions_version_fk" FOREIGN KEY ("version_id") REFERENCES "public"."workspace_app_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_step_receipts" ADD CONSTRAINT "workspace_app_step_receipts_step_fk" FOREIGN KEY ("step_id") REFERENCES "public"."workspace_app_execution_steps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_step_receipts" ADD CONSTRAINT "workspace_app_step_receipts_org_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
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
ALTER TABLE "workspace_app_schedule_firings" ADD CONSTRAINT "workspace_app_schedule_firings_org_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_schedule_firings" ADD CONSTRAINT "workspace_app_schedule_firings_app_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_schedule_firings" ADD CONSTRAINT "workspace_app_schedule_firings_schedule_fk" FOREIGN KEY ("schedule_id") REFERENCES "public"."workspace_app_schedules"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_schedules" ADD CONSTRAINT "workspace_app_schedules_org_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_schedules" ADD CONSTRAINT "workspace_app_schedules_app_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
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
ALTER TABLE "workspace_app_stored_files" ADD CONSTRAINT "workspace_app_stored_files_org_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_stored_files" ADD CONSTRAINT "workspace_app_stored_files_app_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_stored_hours" ADD CONSTRAINT "workspace_app_stored_hours_app_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_stored_hours" ADD CONSTRAINT "workspace_app_stored_hours_org_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_stored_totals" ADD CONSTRAINT "workspace_app_stored_totals_app_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_stored_totals" ADD CONSTRAINT "workspace_app_stored_totals_org_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_webhook_bodies" ADD CONSTRAINT "workspace_app_webhook_bodies_call_fk" FOREIGN KEY ("call_id") REFERENCES "public"."workspace_app_webhook_calls"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_webhook_bodies" ADD CONSTRAINT "workspace_app_webhook_bodies_org_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_webhook_calls" ADD CONSTRAINT "workspace_app_webhook_calls_org_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_webhook_calls" ADD CONSTRAINT "workspace_app_webhook_calls_app_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_webhook_calls" ADD CONSTRAINT "workspace_app_webhook_calls_webhook_fk" FOREIGN KEY ("webhook_id") REFERENCES "public"."workspace_app_webhooks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_webhook_room" ADD CONSTRAINT "workspace_app_webhook_room_app_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_webhook_room" ADD CONSTRAINT "workspace_app_webhook_room_org_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_webhooks" ADD CONSTRAINT "workspace_app_webhooks_org_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_webhooks" ADD CONSTRAINT "workspace_app_webhooks_app_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_webhooks" ADD CONSTRAINT "workspace_app_webhooks_approved_by_fk" FOREIGN KEY ("approved_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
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
ALTER TABLE "workspace_app_accounts" ADD CONSTRAINT "workspace_app_accounts_member_fk" FOREIGN KEY ("org_id","person_user_id") REFERENCES "public"."organization_members"("org_id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_audience" ADD CONSTRAINT "workspace_app_audience_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_audience" ADD CONSTRAINT "workspace_app_audience_app_id_workspace_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_audience" ADD CONSTRAINT "workspace_app_audience_approved_by_user_id_users_id_fk" FOREIGN KEY ("approved_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_audience" ADD CONSTRAINT "workspace_app_audience_member_fk" FOREIGN KEY ("org_id","user_id") REFERENCES "public"."organization_members"("org_id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_audience" ADD CONSTRAINT "workspace_app_audience_role_fk" FOREIGN KEY ("org_id","role_id") REFERENCES "public"."org_roles"("org_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_databases" ADD CONSTRAINT "workspace_app_databases_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_databases" ADD CONSTRAINT "workspace_app_databases_app_id_workspace_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_databases" ADD CONSTRAINT "workspace_app_databases_shape_version_fk" FOREIGN KEY ("shape_version_id") REFERENCES "public"."workspace_app_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_downloads" ADD CONSTRAINT "workspace_app_downloads_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_downloads" ADD CONSTRAINT "workspace_app_downloads_app_id_workspace_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_downloads" ADD CONSTRAINT "workspace_app_downloads_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_files" ADD CONSTRAINT "workspace_app_files_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_files" ADD CONSTRAINT "workspace_app_files_app_id_workspace_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_hosts" ADD CONSTRAINT "workspace_app_hosts_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_hosts" ADD CONSTRAINT "workspace_app_hosts_app_id_workspace_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_hosts" ADD CONSTRAINT "workspace_app_hosts_approved_by_user_id_users_id_fk" FOREIGN KEY ("approved_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_lending" ADD CONSTRAINT "workspace_app_lending_app_id_workspace_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_lending" ADD CONSTRAINT "workspace_app_lending_member_fk" FOREIGN KEY ("org_id","user_id") REFERENCES "public"."organization_members"("org_id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_outside_calls" ADD CONSTRAINT "workspace_app_outside_calls_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_outside_calls" ADD CONSTRAINT "workspace_app_outside_calls_app_id_workspace_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_page_errors" ADD CONSTRAINT "workspace_app_page_errors_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_page_errors" ADD CONSTRAINT "workspace_app_page_errors_app_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_page_errors" ADD CONSTRAINT "workspace_app_page_errors_version_fk" FOREIGN KEY ("version_id") REFERENCES "public"."workspace_app_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_places" ADD CONSTRAINT "workspace_app_places_app_id_workspace_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_places" ADD CONSTRAINT "workspace_app_places_member_fk" FOREIGN KEY ("org_id","user_id") REFERENCES "public"."organization_members"("org_id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_requests" ADD CONSTRAINT "workspace_app_requests_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_requests" ADD CONSTRAINT "workspace_app_requests_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_requests" ADD CONSTRAINT "workspace_app_requests_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_requests" ADD CONSTRAINT "workspace_app_requests_decided_by_user_id_users_id_fk" FOREIGN KEY ("decided_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_requests" ADD CONSTRAINT "workspace_app_requests_app_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_requests" ADD CONSTRAINT "workspace_app_requests_version_fk" FOREIGN KEY ("version_id") REFERENCES "public"."workspace_app_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_requests" ADD CONSTRAINT "workspace_app_requests_superseded_fk" FOREIGN KEY ("superseded_by") REFERENCES "public"."workspace_app_requests"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_revisions" ADD CONSTRAINT "workspace_app_revisions_app_id_workspace_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_revisions" ADD CONSTRAINT "workspace_app_revisions_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_tools" ADD CONSTRAINT "workspace_app_tools_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_tools" ADD CONSTRAINT "workspace_app_tools_app_id_workspace_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_tools" ADD CONSTRAINT "workspace_app_tools_offered_by_user_id_users_id_fk" FOREIGN KEY ("offered_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_version_files" ADD CONSTRAINT "workspace_app_version_files_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_version_files" ADD CONSTRAINT "workspace_app_version_files_version_fk" FOREIGN KEY ("version_id") REFERENCES "public"."workspace_app_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_version_files" ADD CONSTRAINT "workspace_app_version_files_file_fk" FOREIGN KEY ("file_id") REFERENCES "public"."workspace_app_files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_versions" ADD CONSTRAINT "workspace_app_versions_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_versions" ADD CONSTRAINT "workspace_app_versions_app_id_workspace_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_versions" ADD CONSTRAINT "workspace_app_versions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_versions" ADD CONSTRAINT "workspace_app_versions_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_apps" ADD CONSTRAINT "workspace_apps_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_apps" ADD CONSTRAINT "workspace_apps_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_apps" ADD CONSTRAINT "workspace_apps_builder_agent_id_agents_id_fk" FOREIGN KEY ("builder_agent_id") REFERENCES "public"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_apps" ADD CONSTRAINT "workspace_apps_live_version_id_workspace_app_versions_id_fk" FOREIGN KEY ("live_version_id") REFERENCES "public"."workspace_app_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_apps" ADD CONSTRAINT "workspace_apps_paused_by_user_id_users_id_fk" FOREIGN KEY ("paused_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_apps" ADD CONSTRAINT "workspace_apps_archived_by_user_id_users_id_fk" FOREIGN KEY ("archived_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "workspace_app_execution_events_name" ON "workspace_app_execution_events" USING btree ("execution_id","name","id");--> statement-breakpoint
CREATE INDEX "workspace_app_execution_events_org" ON "workspace_app_execution_events" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_execution_logs_step" ON "workspace_app_execution_logs" USING btree ("step_id","at");--> statement-breakpoint
CREATE INDEX "workspace_app_execution_logs_execution" ON "workspace_app_execution_logs" USING btree ("execution_id");--> statement-breakpoint
CREATE INDEX "workspace_app_execution_logs_share" ON "workspace_app_execution_logs" USING btree ("app_id","at","bytes");--> statement-breakpoint
CREATE INDEX "workspace_app_execution_logs_org" ON "workspace_app_execution_logs" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_execution_steps_seq" ON "workspace_app_execution_steps" USING btree ("execution_id","seq");--> statement-breakpoint
CREATE INDEX "workspace_app_execution_steps_listed" ON "workspace_app_execution_steps" USING btree ("execution_id","id");--> statement-breakpoint
CREATE INDEX "workspace_app_execution_steps_due" ON "workspace_app_execution_steps" USING btree ("due_at") WHERE "workspace_app_execution_steps"."state" = 'open' and "workspace_app_execution_steps"."due_at" is not null;--> statement-breakpoint
CREATE INDEX "workspace_app_execution_steps_waits_for" ON "workspace_app_execution_steps" USING btree ("waits_for") WHERE "workspace_app_execution_steps"."state" = 'open' and "workspace_app_execution_steps"."waits_for" is not null;--> statement-breakpoint
CREATE INDEX "workspace_app_execution_steps_org" ON "workspace_app_execution_steps" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_execution_work_line" ON "workspace_app_execution_work" USING btree ("app_id","execution_id","due_at") WHERE "workspace_app_execution_work"."queued_at" is null;--> statement-breakpoint
CREATE INDEX "workspace_app_execution_work_due" ON "workspace_app_execution_work" USING btree ("app_id","due_at") WHERE "workspace_app_execution_work"."queued_at" is null;--> statement-breakpoint
CREATE INDEX "workspace_app_execution_work_queued" ON "workspace_app_execution_work" USING btree ("app_id","queued_at") WHERE "workspace_app_execution_work"."queued_at" is not null;--> statement-breakpoint
CREATE INDEX "workspace_app_execution_work_solo" ON "workspace_app_execution_work" USING btree ("app_id") WHERE "workspace_app_execution_work"."solo";--> statement-breakpoint
CREATE INDEX "workspace_app_execution_work_execution" ON "workspace_app_execution_work" USING btree ("execution_id");--> statement-breakpoint
CREATE INDEX "workspace_app_execution_work_step" ON "workspace_app_execution_work" USING btree ("step_id");--> statement-breakpoint
CREATE INDEX "workspace_app_execution_work_org" ON "workspace_app_execution_work" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_executions_started" ON "workspace_app_executions" USING btree ("app_id","created_at");--> statement-breakpoint
CREATE INDEX "workspace_app_executions_listed" ON "workspace_app_executions" USING btree ("app_id","name","id");--> statement-breakpoint
CREATE INDEX "workspace_app_executions_newest" ON "workspace_app_executions" USING btree ("app_id","id");--> statement-breakpoint
CREATE INDEX "workspace_app_executions_by_state" ON "workspace_app_executions" USING btree ("app_id","state","id");--> statement-breakpoint
CREATE INDEX "workspace_app_executions_org_by_state" ON "workspace_app_executions" USING btree ("org_id","state","id");--> statement-breakpoint
CREATE INDEX "workspace_app_executions_detailed" ON "workspace_app_executions" USING btree ("ended_at") WHERE "workspace_app_executions"."ended_at" is not null and "workspace_app_executions"."input" is not null;--> statement-breakpoint
CREATE INDEX "workspace_app_executions_ended" ON "workspace_app_executions" USING btree ("ended_at") WHERE "workspace_app_executions"."ended_at" is not null;--> statement-breakpoint
CREATE INDEX "workspace_app_executions_in_flight" ON "workspace_app_executions" USING btree ("app_id") WHERE "workspace_app_executions"."ended_at" is null;--> statement-breakpoint
CREATE INDEX "workspace_app_executions_begun" ON "workspace_app_executions" USING btree ("app_id","name","per") WHERE "workspace_app_executions"."began_at" is not null and "workspace_app_executions"."ended_at" is null and "workspace_app_executions"."state" <> 'halted';--> statement-breakpoint
CREATE INDEX "workspace_app_executions_to_begin" ON "workspace_app_executions" USING btree ("starts_at","id") WHERE "workspace_app_executions"."began_at" is null and "workspace_app_executions"."ended_at" is null;--> statement-breakpoint
CREATE INDEX "workspace_app_executions_line" ON "workspace_app_executions" USING btree ("app_id","name","per","starts_at","id") WHERE "workspace_app_executions"."began_at" is null and "workspace_app_executions"."ended_at" is null;--> statement-breakpoint
CREATE INDEX "workspace_app_executions_oldest" ON "workspace_app_executions" USING btree ("starts_at") WHERE "workspace_app_executions"."ended_at" is null and "workspace_app_executions"."state" <> 'halted';--> statement-breakpoint
CREATE INDEX "workspace_app_executions_version" ON "workspace_app_executions" USING btree ("version_id");--> statement-breakpoint
CREATE INDEX "workspace_app_executions_moves_to" ON "workspace_app_executions" USING btree ("moves_to_id") WHERE "workspace_app_executions"."moves_to_id" is not null;--> statement-breakpoint
CREATE INDEX "workspace_app_executions_moved_from" ON "workspace_app_executions" USING btree ("moved_from_id") WHERE "workspace_app_executions"."moved_from_id" is not null;--> statement-breakpoint
CREATE INDEX "workspace_app_executions_halted" ON "workspace_app_executions" USING btree ("app_id","name") WHERE "workspace_app_executions"."state" = 'halted' and "workspace_app_executions"."ended_at" is null;--> statement-breakpoint
CREATE INDEX "workspace_app_executions_halted_since" ON "workspace_app_executions" USING btree ("halted_at") WHERE "workspace_app_executions"."state" = 'halted' and "workspace_app_executions"."ended_at" is null;--> statement-breakpoint
CREATE INDEX "workspace_app_executions_parent" ON "workspace_app_executions" USING btree ("parent_id");--> statement-breakpoint
CREATE INDEX "workspace_app_executions_webhook_call" ON "workspace_app_executions" USING btree ("webhook_call_id") WHERE "workspace_app_executions"."webhook_call_id" is not null;--> statement-breakpoint
CREATE INDEX "workspace_app_executions_firing" ON "workspace_app_executions" USING btree ("firing_id","id") WHERE "workspace_app_executions"."firing_id" is not null;--> statement-breakpoint
CREATE INDEX "workspace_app_executions_org" ON "workspace_app_executions" USING btree ("org_id","id");--> statement-breakpoint
CREATE INDEX "workspace_app_step_receipts_org" ON "workspace_app_step_receipts" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_notice_more_app_id_key_index" ON "workspace_app_notice_more" USING btree ("app_id","key");--> statement-breakpoint
CREATE INDEX "workspace_app_notice_more_org_id_index" ON "workspace_app_notice_more" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_notice_outsiders_org_id_user_id_index" ON "workspace_app_notice_outsiders" USING btree ("org_id","user_id");--> statement-breakpoint
CREATE INDEX "workspace_app_notice_people_org_id_user_id_index" ON "workspace_app_notice_people" USING btree ("org_id","user_id");--> statement-breakpoint
CREATE INDEX "workspace_app_notices_org_id_index" ON "workspace_app_notices" USING btree ("org_id");--> statement-breakpoint
CREATE UNIQUE INDEX "workspace_app_schedule_firings_going" ON "workspace_app_schedule_firings" USING btree ("schedule_id") WHERE "workspace_app_schedule_firings"."state" = 'going';--> statement-breakpoint
CREATE INDEX "workspace_app_schedule_firings_listed" ON "workspace_app_schedule_firings" USING btree ("schedule_id","id");--> statement-breakpoint
CREATE INDEX "workspace_app_schedule_firings_places" ON "workspace_app_schedule_firings" USING btree ("app_id") WHERE "workspace_app_schedule_firings"."queued_at" is not null;--> statement-breakpoint
CREATE INDEX "workspace_app_schedule_firings_due" ON "workspace_app_schedule_firings" USING btree ("due_at") WHERE "workspace_app_schedule_firings"."state" = 'going' and "workspace_app_schedule_firings"."queued_at" is null;--> statement-breakpoint
CREATE INDEX "workspace_app_schedule_firings_unjudged" ON "workspace_app_schedule_firings" USING btree ("id") WHERE "workspace_app_schedule_firings"."state" = 'done' and "workspace_app_schedule_firings"."failed" is null;--> statement-breakpoint
CREATE INDEX "workspace_app_schedule_firings_ended" ON "workspace_app_schedule_firings" USING btree ("ended_at");--> statement-breakpoint
CREATE INDEX "workspace_app_schedule_firings_app" ON "workspace_app_schedule_firings" USING btree ("app_id");--> statement-breakpoint
CREATE INDEX "workspace_app_schedule_firings_org" ON "workspace_app_schedule_firings" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_schedules_due" ON "workspace_app_schedules" USING btree ("due_at") WHERE "workspace_app_schedules"."due_at" is not null;--> statement-breakpoint
CREATE INDEX "workspace_app_schedules_owed" ON "workspace_app_schedules" USING btree ("app_id") WHERE "workspace_app_schedules"."next_at" is not null and "workspace_app_schedules"."due_at" is null and "workspace_app_schedules"."paused_at" is null;--> statement-breakpoint
CREATE INDEX "workspace_app_schedules_failing" ON "workspace_app_schedules" USING btree ("app_id") WHERE "workspace_app_schedules"."failed_at" is not null;--> statement-breakpoint
CREATE INDEX "workspace_app_schedules_org" ON "workspace_app_schedules" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_account_sign_ins_org_id_index" ON "workspace_app_account_sign_ins" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_account_sign_ins_client_id_index" ON "workspace_app_account_sign_ins" USING btree ("client_id");--> statement-breakpoint
CREATE INDEX "workspace_app_sign_in_clients_org_id_index" ON "workspace_app_sign_in_clients" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_sign_in_clients_app_id_index" ON "workspace_app_sign_in_clients" USING btree ("app_id");--> statement-breakpoint
CREATE UNIQUE INDEX "workspace_app_sign_in_clients_registered" ON "workspace_app_sign_in_clients" USING btree ("app_id","authorization_url","token_url","issuer") WHERE "workspace_app_sign_in_clients"."registration_url" is not null and "workspace_app_sign_in_clients"."retired_at" is null;--> statement-breakpoint
CREATE INDEX "workspace_app_sign_in_states_org_id_index" ON "workspace_app_sign_in_states" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_sign_in_states_expires_at_index" ON "workspace_app_sign_in_states" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "workspace_app_sign_in_states_app_id_user_id_index" ON "workspace_app_sign_in_states" USING btree ("app_id","user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "workspace_app_stored_files_path" ON "workspace_app_stored_files" USING btree ("app_id","path") WHERE "workspace_app_stored_files"."state" = 'live';--> statement-breakpoint
CREATE INDEX "workspace_app_stored_files_writing" ON "workspace_app_stored_files" USING btree ("org_id","beat_at") WHERE "workspace_app_stored_files"."state" = 'writing';--> statement-breakpoint
CREATE INDEX "workspace_app_stored_files_dropped" ON "workspace_app_stored_files" USING btree ("drop_after") WHERE "workspace_app_stored_files"."state" = 'dropped';--> statement-breakpoint
CREATE INDEX "workspace_app_stored_files_left" ON "workspace_app_stored_files" USING btree ("id") WHERE "workspace_app_stored_files"."app_id" is null;--> statement-breakpoint
CREATE INDEX "workspace_app_stored_files_org" ON "workspace_app_stored_files" USING btree ("org_id","storage_config_id");--> statement-breakpoint
CREATE INDEX "workspace_app_stored_hours_org" ON "workspace_app_stored_hours" USING btree ("org_id","hour");--> statement-breakpoint
CREATE INDEX "workspace_app_stored_totals_org" ON "workspace_app_stored_totals" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_webhook_bodies_org" ON "workspace_app_webhook_bodies" USING btree ("org_id");--> statement-breakpoint
CREATE UNIQUE INDEX "workspace_app_webhook_calls_delivery" ON "workspace_app_webhook_calls" USING btree ("webhook_id","delivery") WHERE "workspace_app_webhook_calls"."delivery" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "workspace_app_webhook_calls_minute" ON "workspace_app_webhook_calls" USING btree ("webhook_id","minute","why","method") WHERE "workspace_app_webhook_calls"."minute" is not null;--> statement-breakpoint
CREATE INDEX "workspace_app_webhook_calls_listed" ON "workspace_app_webhook_calls" USING btree ("webhook_id","id");--> statement-breakpoint
CREATE INDEX "workspace_app_webhook_calls_line" ON "workspace_app_webhook_calls" USING btree ("webhook_id","live","id") WHERE "workspace_app_webhook_calls"."state" = 'kept' and "workspace_app_webhook_calls"."queued_at" is null;--> statement-breakpoint
CREATE INDEX "workspace_app_webhook_calls_places" ON "workspace_app_webhook_calls" USING btree ("app_id","live") WHERE "workspace_app_webhook_calls"."queued_at" is not null;--> statement-breakpoint
CREATE INDEX "workspace_app_webhook_calls_due" ON "workspace_app_webhook_calls" USING btree ("due_at") WHERE "workspace_app_webhook_calls"."state" = 'kept' and "workspace_app_webhook_calls"."queued_at" is null;--> statement-breakpoint
CREATE INDEX "workspace_app_webhook_calls_halted" ON "workspace_app_webhook_calls" USING btree ("app_id","webhook_id") WHERE "workspace_app_webhook_calls"."state" = 'halted';--> statement-breakpoint
CREATE INDEX "workspace_app_webhook_calls_halted_since" ON "workspace_app_webhook_calls" USING btree ("halted_at") WHERE "workspace_app_webhook_calls"."state" = 'halted';--> statement-breakpoint
CREATE INDEX "workspace_app_webhook_calls_judged" ON "workspace_app_webhook_calls" USING btree ("webhook_id","judged") WHERE "workspace_app_webhook_calls"."judged" is not null;--> statement-breakpoint
CREATE INDEX "workspace_app_webhook_calls_unjudged" ON "workspace_app_webhook_calls" USING btree ("id") WHERE "workspace_app_webhook_calls"."state" = 'handled' and "workspace_app_webhook_calls"."failed" is null;--> statement-breakpoint
CREATE INDEX "workspace_app_webhook_calls_ended" ON "workspace_app_webhook_calls" USING btree ("app_id","ended_at");--> statement-breakpoint
CREATE INDEX "workspace_app_webhook_calls_org" ON "workspace_app_webhook_calls" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_webhook_room_org" ON "workspace_app_webhook_room" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_webhooks_org" ON "workspace_app_webhooks" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_account_fields_org_id_index" ON "workspace_app_account_fields" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_account_fields_vault_item_id_index" ON "workspace_app_account_fields" USING btree ("vault_item_id") WHERE "workspace_app_account_fields"."vault_item_id" is not null;--> statement-breakpoint
CREATE INDEX "workspace_app_account_reach_org_id_index" ON "workspace_app_account_reach" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_accounts_org_id_person_user_id_index" ON "workspace_app_accounts" USING btree ("org_id","person_user_id");--> statement-breakpoint
CREATE INDEX "workspace_app_audience_org_id_user_id_index" ON "workspace_app_audience" USING btree ("org_id","user_id");--> statement-breakpoint
CREATE INDEX "workspace_app_audience_org_id_role_id_index" ON "workspace_app_audience" USING btree ("org_id","role_id");--> statement-breakpoint
CREATE INDEX "workspace_app_databases_org_id_index" ON "workspace_app_databases" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_downloads_org_id_index" ON "workspace_app_downloads" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_downloads_user_id_index" ON "workspace_app_downloads" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "workspace_app_files_org_id_index" ON "workspace_app_files" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_hosts_org_id_index" ON "workspace_app_hosts" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_lending_org_id_user_id_index" ON "workspace_app_lending" USING btree ("org_id","user_id");--> statement-breakpoint
CREATE INDEX "workspace_app_outside_calls_app_id_id_index" ON "workspace_app_outside_calls" USING btree ("app_id","id");--> statement-breakpoint
CREATE INDEX "workspace_app_outside_calls_step" ON "workspace_app_outside_calls" USING btree ("step_id","id") WHERE "workspace_app_outside_calls"."step_id" is not null;--> statement-breakpoint
CREATE INDEX "workspace_app_outside_calls_org_id_index" ON "workspace_app_outside_calls" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_outside_calls_at_index" ON "workspace_app_outside_calls" USING btree ("at");--> statement-breakpoint
CREATE INDEX "workspace_app_page_errors_app_id_last_at_index" ON "workspace_app_page_errors" USING btree ("app_id","last_at");--> statement-breakpoint
CREATE INDEX "workspace_app_page_errors_org_id_index" ON "workspace_app_page_errors" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_page_errors_last_at_index" ON "workspace_app_page_errors" USING btree ("last_at");--> statement-breakpoint
CREATE INDEX "workspace_app_places_org_id_user_id_index" ON "workspace_app_places" USING btree ("org_id","user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "workspace_app_requests_open" ON "workspace_app_requests" USING btree ("app_id") WHERE "workspace_app_requests"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "workspace_app_requests_app_id_created_at_index" ON "workspace_app_requests" USING btree ("app_id","created_at");--> statement-breakpoint
CREATE INDEX "workspace_app_requests_org_id_index" ON "workspace_app_requests" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_revisions_org_id_index" ON "workspace_app_revisions" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_tools_org_id_index" ON "workspace_app_tools" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_version_files_file_id_index" ON "workspace_app_version_files" USING btree ("file_id");--> statement-breakpoint
CREATE INDEX "workspace_app_version_files_org_id_index" ON "workspace_app_version_files" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_versions_org_id_index" ON "workspace_app_versions" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_apps_org_id_owner_user_id_index" ON "workspace_apps" USING btree ("org_id","owner_user_id");--> statement-breakpoint
ALTER TABLE "vault_uses" ADD CONSTRAINT "vault_uses_workspace_app_id_workspace_apps_id_fk" FOREIGN KEY ("workspace_app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
-- `build_apps` is every member's by default (ADR 0401), so the `everyone` role of a workspace that exists gains it.
UPDATE "org_roles" SET "permissions" = array_append("permissions", 'build_apps') WHERE "kind" = 'everyone' AND NOT ('build_apps' = ANY("permissions"));
--> statement-breakpoint
-- Checked at commit: an app's files and its Versions both go with it, and PostgreSQL may come to the files first.
ALTER TABLE "workspace_app_version_files" ALTER CONSTRAINT "workspace_app_version_files_file_fk" DEFERRABLE INITIALLY DEFERRED;
