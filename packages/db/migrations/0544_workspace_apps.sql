ALTER TYPE "public"."channel_kind" ADD VALUE 'app';--> statement-breakpoint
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
CREATE TABLE "workspace_app_agent_shares" (
	"app_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"org_id" uuid NOT NULL,
	"is_on" boolean NOT NULL,
	"share" integer NOT NULL,
	"level" text NOT NULL,
	"changed_by_user_id" text,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_app_agent_shares_app_id_agent_id_pk" PRIMARY KEY("app_id","agent_id")
);
--> statement-breakpoint
CREATE TABLE "workspace_app_agent_spends" (
	"app_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"org_id" uuid NOT NULL,
	"period_start" date NOT NULL,
	"spent_nano_usd" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "workspace_app_agent_spends_app_id_agent_id_period_start_pk" PRIMARY KEY("app_id","agent_id","period_start")
);
--> statement-breakpoint
CREATE TABLE "workspace_app_agents" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"need" text NOT NULL,
	"agent_id" uuid NOT NULL,
	"level" text NOT NULL,
	"approved_by_user_id" text,
	"approved_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_app_agents_need" UNIQUE("app_id","need")
);
--> statement-breakpoint
CREATE TABLE "workspace_app_assignments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"execution_id" uuid NOT NULL,
	"step_id" uuid NOT NULL,
	"need" text NOT NULL,
	"agent_id" uuid,
	"person_user_id" text,
	"brief" text NOT NULL,
	"visit_id" uuid,
	"files" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"answer_schema" text,
	"cap_nano_usd" bigint,
	"spent_nano_usd" bigint DEFAULT 0 NOT NULL,
	"state" text NOT NULL,
	"why" text,
	"answer" text,
	"answer_files" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"misfits" integer DEFAULT 0 NOT NULL,
	"begun" integer DEFAULT 0 NOT NULL,
	"run_id" uuid,
	"cut_at" timestamp with time zone,
	"wait_ms" bigint,
	"is_cleared" boolean DEFAULT false NOT NULL,
	"stopped_by_user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"ended_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "workspace_app_calls" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"via" text NOT NULL,
	"test_run_id" uuid,
	"at" timestamp with time zone NOT NULL,
	"ms" integer NOT NULL,
	"error" jsonb,
	"lines" jsonb NOT NULL,
	"bytes" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workspace_app_looks" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"agent_id" uuid NOT NULL,
	"test_run_id" uuid,
	"digest" text NOT NULL,
	"opened_at" timestamp with time zone,
	"ends_at" timestamp with time zone NOT NULL,
	"refused" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"faults" jsonb DEFAULT '[]'::jsonb NOT NULL,
	CONSTRAINT "workspace_app_looks_digest" UNIQUE("digest")
);
--> statement-breakpoint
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
	"version_id" uuid,
	"at" timestamp with time zone NOT NULL,
	"lines" jsonb NOT NULL,
	"changes" jsonb NOT NULL,
	"visits" jsonb DEFAULT '[]'::jsonb NOT NULL,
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
	"waits_for_assignment" uuid,
	"waits_for_hand_off" uuid,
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
	"failures" integer DEFAULT 0 NOT NULL,
	"waits_for_computer" boolean DEFAULT false NOT NULL,
	"waited_since" timestamp with time zone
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
CREATE TABLE "workspace_app_listener_endings" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"listener_id" uuid NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone NOT NULL,
	"reason" text NOT NULL,
	"said" text,
	"error" jsonb
);
--> statement-breakpoint
CREATE TABLE "workspace_app_listener_logs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"listener_id" uuid NOT NULL,
	"version_id" uuid,
	"at" timestamp with time zone NOT NULL,
	"lines" jsonb NOT NULL,
	"bytes" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workspace_app_listener_reach" (
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"name" text NOT NULL,
	"approved_by_user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_app_listener_reach_pk" PRIMARY KEY("app_id","name")
);
--> statement-breakpoint
CREATE TABLE "workspace_app_listener_sends" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"listener_id" uuid NOT NULL,
	"holder" uuid NOT NULL,
	"message" text NOT NULL,
	"answer" text,
	"taken_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workspace_app_listeners" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"name" text NOT NULL,
	"key" text NOT NULL,
	"started_by_user_id" text,
	"declared" boolean DEFAULT true NOT NULL,
	"stopped_at" timestamp with time zone,
	"stopped_by" text,
	"stop_reason" text,
	"ends_at" timestamp with time zone,
	"halted_at" timestamp with time zone,
	"halted_for" text,
	"reminded_at" timestamp with time zone,
	"due_at" timestamp with time zone,
	"starts_for" text DEFAULT 'started' NOT NULL,
	"ended_in_a_row" integer DEFAULT 0 NOT NULL,
	"restarts" boolean DEFAULT false NOT NULL,
	"generation" bigint DEFAULT 0 NOT NULL,
	"holder" uuid,
	"lease_until" timestamp with time zone,
	"version_id" uuid,
	"claimed_at" timestamp with time zone,
	"up_at" timestamp with time zone,
	"status" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_app_listeners_key" UNIQUE("app_id","name","key")
);
--> statement-breakpoint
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
CREATE TABLE "workspace_app_bound_places" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"need" text NOT NULL,
	"kind" text NOT NULL,
	"channel_id" uuid,
	"folder_id" uuid,
	"everywhere" boolean DEFAULT false NOT NULL,
	"with_history" boolean DEFAULT false NOT NULL,
	"asked_history" boolean DEFAULT false NOT NULL,
	"as_private" boolean DEFAULT false NOT NULL,
	"reads_from" timestamp with time zone DEFAULT now() NOT NULL,
	"posts_from" timestamp with time zone,
	"gap" boolean DEFAULT false NOT NULL,
	"settled_xact" "xid8",
	"stopped" text,
	"approved_by_user_id" text,
	"approved_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_app_bound_places_need" UNIQUE("app_id","need")
);
--> statement-breakpoint
CREATE TABLE "workspace_app_read_days" (
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"need" text NOT NULL,
	"day" date NOT NULL,
	"reads" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "workspace_app_read_days_app_id_day_need_pk" PRIMARY KEY("app_id","day","need")
);
--> statement-breakpoint
CREATE TABLE "workspace_app_sealed_files" (
	"artifact_id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workspace_app_shared_files" (
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"artifact_id" uuid NOT NULL,
	"shared_by_user_id" text,
	"shared_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_app_shared_files_app_id_artifact_id_pk" PRIMARY KEY("app_id","artifact_id")
);
--> statement-breakpoint
CREATE TABLE "workspace_app_touched" (
	"org_id" uuid NOT NULL,
	"place_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"item_id" uuid NOT NULL,
	"xact" "xid8" DEFAULT pg_current_xact_id() NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_app_touched_place_id_kind_item_id_pk" PRIMARY KEY("place_id","kind","item_id")
);
--> statement-breakpoint
CREATE TABLE "workspace_app_heard" (
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"message_id" uuid NOT NULL,
	"channel_id" uuid NOT NULL,
	"thread_id" uuid,
	"said_at" timestamp with time zone DEFAULT now() NOT NULL,
	"change" text,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"rev" integer DEFAULT 1 NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"due_at" timestamp with time zone,
	"queued_at" timestamp with time zone,
	"claim" uuid,
	CONSTRAINT "workspace_app_heard_pk" PRIMARY KEY("app_id","message_id")
);
--> statement-breakpoint
CREATE TABLE "workspace_app_hearing" (
	"app_id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"skipped" integer DEFAULT 0 NOT NULL,
	"failed_in_a_row" integer DEFAULT 0 NOT NULL,
	"failed_at" timestamp with time zone,
	"error" jsonb,
	"paused_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "workspace_app_posted_files" (
	"artifact_id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"message_id" uuid NOT NULL,
	"path" text NOT NULL,
	"sha256" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workspace_app_posts" (
	"message_id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid,
	"app_name" text NOT NULL,
	"channel_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "workspace_app_taken_back" (
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"need" text NOT NULL,
	"taken_at" timestamp with time zone DEFAULT now() NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"due_at" timestamp with time zone,
	"queued_at" timestamp with time zone,
	"claim" uuid,
	"failed_at" timestamp with time zone,
	"failed_on" uuid,
	"error" jsonb,
	CONSTRAINT "workspace_app_taken_back_pk" PRIMARY KEY("app_id","need")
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
	"duration_ms" integer,
	"words" text,
	"words_failed" boolean DEFAULT false NOT NULL,
	"words_until" timestamp with time zone,
	"storage_config_id" uuid,
	"blob_key" text NOT NULL,
	"picked_by_user_id" text,
	"visit_id" uuid,
	"store_upload_id" text,
	"part_size" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"beat_at" timestamp with time zone DEFAULT now() NOT NULL,
	"drop_after" timestamp with time zone,
	"deleted_at" timestamp with time zone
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
	"own_bytes" bigint DEFAULT 0 NOT NULL,
	"deleted_files" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workspace_app_voice_uses" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid,
	"duration_ms" integer NOT NULL,
	"engine" text,
	"cost_nano_usd" bigint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workspace_app_test_records" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"what" text NOT NULL,
	"run_id" uuid,
	"thing" text,
	"said" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app_sandbox_batches" (
	"boot" text PRIMARY KEY NOT NULL,
	"batch" integer NOT NULL,
	"kept_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workspace_app_usage_days" (
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"day" date NOT NULL,
	"measure" text NOT NULL,
	"word" text DEFAULT '' NOT NULL,
	"amount" bigint NOT NULL,
	CONSTRAINT "workspace_app_usage_days_app_id_day_measure_word_pk" PRIMARY KEY("app_id","day","measure","word")
);
--> statement-breakpoint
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
CREATE TABLE "workspace_app_bound_people" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"need" text NOT NULL,
	"user_id" text NOT NULL,
	"approved_by_user_id" text,
	"approved_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_app_bound_people_need" UNIQUE("app_id","need")
);
--> statement-breakpoint
CREATE TABLE "workspace_app_browser_removals" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"machine_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"profile" text,
	"asked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_app_browser_removals_what" UNIQUE NULLS NOT DISTINCT("machine_id","app_id","profile")
);
--> statement-breakpoint
CREATE TABLE "workspace_app_browsers" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"need" text NOT NULL,
	"machine_id" uuid NOT NULL,
	"sites" jsonb NOT NULL,
	"certificates" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"approved_by_user_id" text,
	"approved_at" timestamp with time zone DEFAULT now() NOT NULL,
	"opened_at" timestamp with time zone,
	CONSTRAINT "workspace_app_browsers_need" UNIQUE("app_id","need")
);
--> statement-breakpoint
CREATE TABLE "workspace_app_hand_offs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"execution_id" uuid NOT NULL,
	"visit_id" uuid NOT NULL,
	"need" text NOT NULL,
	"doing" text NOT NULL,
	"channel_id" uuid,
	"message_id" uuid,
	"person_user_id" text,
	"state" text DEFAULT 'waiting' NOT NULL,
	"why" text,
	"due_at" timestamp with time zone NOT NULL,
	"controller_user_id" text,
	"taken_at" timestamp with time zone,
	"seen_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "workspace_app_visits" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"execution_id" uuid NOT NULL,
	"step_id" uuid NOT NULL,
	"claim" uuid NOT NULL,
	"need" text NOT NULL,
	"machine_id" uuid NOT NULL,
	"sites" jsonb NOT NULL,
	"account" text,
	"account_person" text,
	"account_key" text,
	"certificate_account_id" uuid,
	"kept" boolean DEFAULT false NOT NULL,
	"held" text,
	"held_at" timestamp with time zone,
	"held_ms" bigint DEFAULT 0 NOT NULL,
	"commands" integer DEFAULT 0 NOT NULL,
	"opened_at" timestamp with time zone,
	"used_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	"ending" text,
	"is_there" boolean DEFAULT true NOT NULL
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
	"certificate" jsonb,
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
	"held" boolean DEFAULT false NOT NULL,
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
	"key" text DEFAULT '' NOT NULL,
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
	CONSTRAINT "workspace_app_accounts_same" UNIQUE NULLS NOT DISTINCT("app_id","account","key","person_user_id")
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
	"what" text DEFAULT 'tables' NOT NULL,
	"folder" text,
	"left_out" integer DEFAULT 0 NOT NULL,
	"storage_config_id" uuid,
	"blob_key" text NOT NULL,
	"store_upload_id" text,
	"ready_at" timestamp with time zone,
	"failed_at" timestamp with time zone,
	"size" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_app_downloads_appId_userId_what_unique" UNIQUE("app_id","user_id","what")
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
	"test_run_id" uuid,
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
CREATE TABLE "workspace_app_rebuilds" (
	"app_id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"protocol" integer NOT NULL,
	"kit_major" integer NOT NULL,
	"retry_at" timestamp with time zone,
	"tries" integer DEFAULT 0 NOT NULL,
	"made_id" uuid,
	"problems" jsonb,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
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
CREATE TABLE "workspace_app_sockets" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"host" text NOT NULL,
	"opened_in" text NOT NULL,
	"opened_by" text NOT NULL,
	"step_id" uuid,
	"listener_id" uuid,
	"opened_at" timestamp with time zone DEFAULT now() NOT NULL,
	"closed_at" timestamp with time zone,
	"code" integer,
	"reason" text,
	"closed_by" text,
	"received_messages" bigint DEFAULT 0 NOT NULL,
	"received_bytes" bigint DEFAULT 0 NOT NULL,
	"sent_messages" bigint DEFAULT 0 NOT NULL,
	"sent_bytes" bigint DEFAULT 0 NOT NULL,
	"seen_at" timestamp with time zone DEFAULT now() NOT NULL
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
	"rebuilt_of" integer,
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
	"listeners_halted_at" timestamp with time zone,
	"resumed_at" timestamp with time zone,
	"owner_left_at" timestamp with time zone,
	"origin_id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"archived_at" timestamp with time zone,
	"archived_by_user_id" text,
	"operator_hold_at" timestamp with time zone,
	"operator_hold_reason" text,
	"operator_hold_notice" text,
	"deleted_at" timestamp with time zone,
	"erase_from" timestamp with time zone,
	"noted_pauses" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"test_of" uuid,
	"test_used_at" timestamp with time zone,
	"conversation_channel_id" uuid,
	"conversation_root_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_apps_orgId_handle_unique" UNIQUE("org_id","handle")
);
--> statement-breakpoint
-- deploy-safe: nothing deletes a connection's row but its workspace going, which takes its rules with its agents
ALTER TABLE "approval_rules" DROP CONSTRAINT "approval_rules_connection_id_connector_connections_id_fk";
--> statement-breakpoint
ALTER TABLE "support_requests" ADD COLUMN "app_id" uuid;--> statement-breakpoint
ALTER TABLE "budget_reservations" ADD COLUMN "assignment_id" uuid;--> statement-breakpoint
ALTER TABLE "audit_log" ADD COLUMN "app_id" uuid;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "apps_paused_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "limit_apps" integer;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "limit_app_seconds_per_day" integer;--> statement-breakpoint
ALTER TABLE "vault_uses" ADD COLUMN "workspace_app_id" uuid;--> statement-breakpoint
ALTER TABLE "voice_clips" ADD COLUMN "app_ref" jsonb;--> statement-breakpoint
ALTER TABLE "workspace_app_account_changes" ADD CONSTRAINT "workspace_app_account_changes_org_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_account_changes" ADD CONSTRAINT "workspace_app_account_changes_app_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_agent_shares" ADD CONSTRAINT "workspace_app_agent_shares_app_id_workspace_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_agent_shares" ADD CONSTRAINT "workspace_app_agent_shares_changed_by_user_id_users_id_fk" FOREIGN KEY ("changed_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_agent_shares" ADD CONSTRAINT "workspace_app_agent_shares_agent_fk" FOREIGN KEY ("org_id","agent_id") REFERENCES "public"."agents"("org_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_agent_spends" ADD CONSTRAINT "workspace_app_agent_spends_app_id_workspace_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_agent_spends" ADD CONSTRAINT "workspace_app_agent_spends_agent_fk" FOREIGN KEY ("org_id","agent_id") REFERENCES "public"."agents"("org_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_agents" ADD CONSTRAINT "workspace_app_agents_app_id_workspace_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_agents" ADD CONSTRAINT "workspace_app_agents_approved_by_user_id_users_id_fk" FOREIGN KEY ("approved_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_agents" ADD CONSTRAINT "workspace_app_agents_agent_fk" FOREIGN KEY ("org_id","agent_id") REFERENCES "public"."agents"("org_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_assignments" ADD CONSTRAINT "workspace_app_assignments_person_user_id_users_id_fk" FOREIGN KEY ("person_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_assignments" ADD CONSTRAINT "workspace_app_assignments_stopped_by_user_id_users_id_fk" FOREIGN KEY ("stopped_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_assignments" ADD CONSTRAINT "workspace_app_assignments_app_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_assignments" ADD CONSTRAINT "workspace_app_assignments_execution_fk" FOREIGN KEY ("execution_id") REFERENCES "public"."workspace_app_executions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_assignments" ADD CONSTRAINT "workspace_app_assignments_step_fk" FOREIGN KEY ("step_id") REFERENCES "public"."workspace_app_execution_steps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_assignments" ADD CONSTRAINT "workspace_app_assignments_agent_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_calls" ADD CONSTRAINT "workspace_app_calls_org_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_calls" ADD CONSTRAINT "workspace_app_calls_app_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_looks" ADD CONSTRAINT "workspace_app_looks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_looks" ADD CONSTRAINT "workspace_app_looks_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_looks" ADD CONSTRAINT "workspace_app_looks_org_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_looks" ADD CONSTRAINT "workspace_app_looks_app_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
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
ALTER TABLE "workspace_app_listener_endings" ADD CONSTRAINT "workspace_app_listener_endings_org_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_listener_endings" ADD CONSTRAINT "workspace_app_listener_endings_app_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_listener_endings" ADD CONSTRAINT "workspace_app_listener_endings_listener_fk" FOREIGN KEY ("listener_id") REFERENCES "public"."workspace_app_listeners"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_listener_logs" ADD CONSTRAINT "workspace_app_listener_logs_org_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_listener_logs" ADD CONSTRAINT "workspace_app_listener_logs_app_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_listener_logs" ADD CONSTRAINT "workspace_app_listener_logs_listener_fk" FOREIGN KEY ("listener_id") REFERENCES "public"."workspace_app_listeners"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_listener_reach" ADD CONSTRAINT "workspace_app_listener_reach_org_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_listener_reach" ADD CONSTRAINT "workspace_app_listener_reach_app_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_listener_reach" ADD CONSTRAINT "workspace_app_listener_reach_by_fk" FOREIGN KEY ("approved_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_listener_sends" ADD CONSTRAINT "workspace_app_listener_sends_org_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_listener_sends" ADD CONSTRAINT "workspace_app_listener_sends_listener_fk" FOREIGN KEY ("listener_id") REFERENCES "public"."workspace_app_listeners"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_listeners" ADD CONSTRAINT "workspace_app_listeners_org_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_listeners" ADD CONSTRAINT "workspace_app_listeners_app_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_listeners" ADD CONSTRAINT "workspace_app_listeners_started_by_fk" FOREIGN KEY ("started_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_made" ADD CONSTRAINT "workspace_app_made_org_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_made" ADD CONSTRAINT "workspace_app_made_app_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_made" ADD CONSTRAINT "workspace_app_made_artifact_fk" FOREIGN KEY ("artifact_id") REFERENCES "public"."artifacts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_made" ADD CONSTRAINT "workspace_app_made_page_fk" FOREIGN KEY ("page_id") REFERENCES "public"."wiki_pages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_made_counts" ADD CONSTRAINT "workspace_app_made_counts_app_id_workspace_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_made_counts" ADD CONSTRAINT "workspace_app_made_counts_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_makes_reach" ADD CONSTRAINT "workspace_app_makes_reach_app_id_workspace_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_makes_reach" ADD CONSTRAINT "workspace_app_makes_reach_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_makes_reach" ADD CONSTRAINT "workspace_app_makes_reach_approved_by_user_id_users_id_fk" FOREIGN KEY ("approved_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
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
ALTER TABLE "workspace_app_bound_places" ADD CONSTRAINT "workspace_app_bound_places_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_bound_places" ADD CONSTRAINT "workspace_app_bound_places_app_id_workspace_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_bound_places" ADD CONSTRAINT "workspace_app_bound_places_folder_id_drive_folders_id_fk" FOREIGN KEY ("folder_id") REFERENCES "public"."drive_folders"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_bound_places" ADD CONSTRAINT "workspace_app_bound_places_approved_by_user_id_users_id_fk" FOREIGN KEY ("approved_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_bound_places" ADD CONSTRAINT "workspace_app_bound_places_channel_fk" FOREIGN KEY ("org_id","channel_id") REFERENCES "public"."channels"("org_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_read_days" ADD CONSTRAINT "workspace_app_read_days_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_read_days" ADD CONSTRAINT "workspace_app_read_days_app_id_workspace_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_sealed_files" ADD CONSTRAINT "workspace_app_sealed_files_artifact_id_artifacts_id_fk" FOREIGN KEY ("artifact_id") REFERENCES "public"."artifacts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_sealed_files" ADD CONSTRAINT "workspace_app_sealed_files_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_shared_files" ADD CONSTRAINT "workspace_app_shared_files_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_shared_files" ADD CONSTRAINT "workspace_app_shared_files_app_id_workspace_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_shared_files" ADD CONSTRAINT "workspace_app_shared_files_artifact_id_artifacts_id_fk" FOREIGN KEY ("artifact_id") REFERENCES "public"."artifacts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_shared_files" ADD CONSTRAINT "workspace_app_shared_files_shared_by_user_id_users_id_fk" FOREIGN KEY ("shared_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_touched" ADD CONSTRAINT "workspace_app_touched_place_id_workspace_app_bound_places_id_fk" FOREIGN KEY ("place_id") REFERENCES "public"."workspace_app_bound_places"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_heard" ADD CONSTRAINT "workspace_app_heard_app_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_hearing" ADD CONSTRAINT "workspace_app_hearing_app_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_hearing" ADD CONSTRAINT "workspace_app_hearing_org_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_posted_files" ADD CONSTRAINT "workspace_app_posted_files_artifact_fk" FOREIGN KEY ("artifact_id") REFERENCES "public"."artifacts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_posted_files" ADD CONSTRAINT "workspace_app_posted_files_org_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_posted_files" ADD CONSTRAINT "workspace_app_posted_files_post_fk" FOREIGN KEY ("message_id") REFERENCES "public"."workspace_app_posts"("message_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_posts" ADD CONSTRAINT "workspace_app_posts_org_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_posts" ADD CONSTRAINT "workspace_app_posts_app_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_taken_back" ADD CONSTRAINT "workspace_app_taken_back_app_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_taken_back" ADD CONSTRAINT "workspace_app_taken_back_org_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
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
ALTER TABLE "workspace_app_stored_files" ADD CONSTRAINT "workspace_app_stored_files_picked_fk" FOREIGN KEY ("picked_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_stored_files" ADD CONSTRAINT "workspace_app_stored_files_visit_fk" FOREIGN KEY ("visit_id") REFERENCES "public"."workspace_app_visits"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_stored_hours" ADD CONSTRAINT "workspace_app_stored_hours_app_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_stored_hours" ADD CONSTRAINT "workspace_app_stored_hours_org_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_stored_totals" ADD CONSTRAINT "workspace_app_stored_totals_app_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_stored_totals" ADD CONSTRAINT "workspace_app_stored_totals_org_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_voice_uses" ADD CONSTRAINT "workspace_app_voice_uses_org_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_voice_uses" ADD CONSTRAINT "workspace_app_voice_uses_app_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_test_records" ADD CONSTRAINT "workspace_app_test_records_org_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_test_records" ADD CONSTRAINT "workspace_app_test_records_app_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_usage_days" ADD CONSTRAINT "workspace_app_usage_days_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_view_reach" ADD CONSTRAINT "workspace_app_view_reach_app_id_workspace_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_view_reach" ADD CONSTRAINT "workspace_app_view_reach_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_view_reach" ADD CONSTRAINT "workspace_app_view_reach_approved_by_user_id_users_id_fk" FOREIGN KEY ("approved_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_view_reads" ADD CONSTRAINT "workspace_app_view_reads_app_id_workspace_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_view_reads" ADD CONSTRAINT "workspace_app_view_reads_member_fk" FOREIGN KEY ("org_id","user_id") REFERENCES "public"."organization_members"("org_id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_views" ADD CONSTRAINT "workspace_app_views_app_id_workspace_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_views" ADD CONSTRAINT "workspace_app_views_member_fk" FOREIGN KEY ("org_id","user_id") REFERENCES "public"."organization_members"("org_id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_bound_people" ADD CONSTRAINT "workspace_app_bound_people_app_id_workspace_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_bound_people" ADD CONSTRAINT "workspace_app_bound_people_approved_by_user_id_users_id_fk" FOREIGN KEY ("approved_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_bound_people" ADD CONSTRAINT "workspace_app_bound_people_member_fk" FOREIGN KEY ("org_id","user_id") REFERENCES "public"."organization_members"("org_id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_browser_removals" ADD CONSTRAINT "workspace_app_browser_removals_machine_fk" FOREIGN KEY ("org_id","machine_id") REFERENCES "public"."machines"("org_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_browsers" ADD CONSTRAINT "workspace_app_browsers_app_id_workspace_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_browsers" ADD CONSTRAINT "workspace_app_browsers_approved_by_user_id_users_id_fk" FOREIGN KEY ("approved_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_browsers" ADD CONSTRAINT "workspace_app_browsers_machine_fk" FOREIGN KEY ("org_id","machine_id") REFERENCES "public"."machines"("org_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_hand_offs" ADD CONSTRAINT "workspace_app_hand_offs_person_user_id_users_id_fk" FOREIGN KEY ("person_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_hand_offs" ADD CONSTRAINT "workspace_app_hand_offs_controller_user_id_users_id_fk" FOREIGN KEY ("controller_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_hand_offs" ADD CONSTRAINT "workspace_app_hand_offs_app_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_hand_offs" ADD CONSTRAINT "workspace_app_hand_offs_execution_fk" FOREIGN KEY ("execution_id") REFERENCES "public"."workspace_app_executions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_hand_offs" ADD CONSTRAINT "workspace_app_hand_offs_visit_fk" FOREIGN KEY ("visit_id") REFERENCES "public"."workspace_app_visits"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_hand_offs" ADD CONSTRAINT "workspace_app_hand_offs_channel_fk" FOREIGN KEY ("org_id","channel_id") REFERENCES "public"."channels"("org_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_visits" ADD CONSTRAINT "workspace_app_visits_org_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_visits" ADD CONSTRAINT "workspace_app_visits_app_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_visits" ADD CONSTRAINT "workspace_app_visits_execution_fk" FOREIGN KEY ("execution_id") REFERENCES "public"."workspace_app_executions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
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
ALTER TABLE "workspace_app_rebuilds" ADD CONSTRAINT "workspace_app_rebuilds_app_id_workspace_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_rebuilds" ADD CONSTRAINT "workspace_app_rebuilds_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_rebuilds" ADD CONSTRAINT "workspace_app_rebuilds_version_id_workspace_app_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."workspace_app_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_rebuilds" ADD CONSTRAINT "workspace_app_rebuilds_made_id_workspace_app_versions_id_fk" FOREIGN KEY ("made_id") REFERENCES "public"."workspace_app_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_requests" ADD CONSTRAINT "workspace_app_requests_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_requests" ADD CONSTRAINT "workspace_app_requests_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_requests" ADD CONSTRAINT "workspace_app_requests_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_requests" ADD CONSTRAINT "workspace_app_requests_decided_by_user_id_users_id_fk" FOREIGN KEY ("decided_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_requests" ADD CONSTRAINT "workspace_app_requests_app_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_requests" ADD CONSTRAINT "workspace_app_requests_version_fk" FOREIGN KEY ("version_id") REFERENCES "public"."workspace_app_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_requests" ADD CONSTRAINT "workspace_app_requests_superseded_fk" FOREIGN KEY ("superseded_by") REFERENCES "public"."workspace_app_requests"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_revisions" ADD CONSTRAINT "workspace_app_revisions_app_id_workspace_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_revisions" ADD CONSTRAINT "workspace_app_revisions_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_sockets" ADD CONSTRAINT "workspace_app_sockets_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_app_sockets" ADD CONSTRAINT "workspace_app_sockets_app_id_workspace_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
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
ALTER TABLE "workspace_apps" ADD CONSTRAINT "workspace_apps_test_of_workspace_apps_id_fk" FOREIGN KEY ("test_of") REFERENCES "public"."workspace_apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_apps" ADD CONSTRAINT "workspace_apps_conversation_channel_id_channels_id_fk" FOREIGN KEY ("conversation_channel_id") REFERENCES "public"."channels"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "workspace_app_account_changes_key" ON "workspace_app_account_changes" USING btree ("app_id","account","key","id");--> statement-breakpoint
CREATE INDEX "workspace_app_account_changes_halted" ON "workspace_app_account_changes" USING btree ("halted_at") WHERE "workspace_app_account_changes"."halted_at" is not null;--> statement-breakpoint
CREATE INDEX "workspace_app_account_changes_org" ON "workspace_app_account_changes" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_agent_shares_agent" ON "workspace_app_agent_shares" USING btree ("org_id","agent_id");--> statement-breakpoint
CREATE INDEX "workspace_app_agent_spends_agent" ON "workspace_app_agent_spends" USING btree ("org_id","agent_id","period_start");--> statement-breakpoint
CREATE INDEX "workspace_app_agents_agent" ON "workspace_app_agents" USING btree ("org_id","agent_id");--> statement-breakpoint
CREATE INDEX "workspace_app_assignments_line" ON "workspace_app_assignments" USING btree ("app_id","agent_id","id") WHERE "workspace_app_assignments"."state" in ('waiting', 'running');--> statement-breakpoint
CREATE INDEX "workspace_app_assignments_to_clear" ON "workspace_app_assignments" USING btree ("app_id") WHERE "workspace_app_assignments"."state" not in ('waiting', 'running') and not "workspace_app_assignments"."is_cleared";--> statement-breakpoint
CREATE INDEX "workspace_app_assignments_run" ON "workspace_app_assignments" USING btree ("run_id") WHERE "workspace_app_assignments"."run_id" is not null;--> statement-breakpoint
CREATE INDEX "workspace_app_assignments_visit" ON "workspace_app_assignments" USING btree ("visit_id") WHERE "workspace_app_assignments"."visit_id" is not null;--> statement-breakpoint
CREATE INDEX "workspace_app_assignments_execution" ON "workspace_app_assignments" USING btree ("execution_id");--> statement-breakpoint
CREATE INDEX "workspace_app_assignments_step" ON "workspace_app_assignments" USING btree ("step_id");--> statement-breakpoint
CREATE INDEX "workspace_app_assignments_agent" ON "workspace_app_assignments" USING btree ("agent_id");--> statement-breakpoint
CREATE INDEX "workspace_app_assignments_org" ON "workspace_app_assignments" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_calls_share" ON "workspace_app_calls" USING btree ("app_id","id","bytes");--> statement-breakpoint
CREATE INDEX "workspace_app_calls_failed" ON "workspace_app_calls" USING btree ("app_id","id") WHERE "workspace_app_calls"."error" is not null;--> statement-breakpoint
CREATE INDEX "workspace_app_calls_at" ON "workspace_app_calls" USING btree ("at");--> statement-breakpoint
CREATE INDEX "workspace_app_calls_org" ON "workspace_app_calls" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_looks_org" ON "workspace_app_looks" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_looks_app" ON "workspace_app_looks" USING btree ("app_id");--> statement-breakpoint
CREATE INDEX "workspace_app_looks_user" ON "workspace_app_looks" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "workspace_app_looks_agent" ON "workspace_app_looks" USING btree ("agent_id");--> statement-breakpoint
CREATE INDEX "workspace_app_looks_ends" ON "workspace_app_looks" USING btree ("ends_at");--> statement-breakpoint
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
CREATE INDEX "workspace_app_execution_steps_waits_for_assignment" ON "workspace_app_execution_steps" USING btree ("waits_for_assignment") WHERE "workspace_app_execution_steps"."state" = 'open' and "workspace_app_execution_steps"."waits_for_assignment" is not null;--> statement-breakpoint
CREATE INDEX "workspace_app_execution_steps_waits_for_hand_off" ON "workspace_app_execution_steps" USING btree ("waits_for_hand_off") WHERE "workspace_app_execution_steps"."state" = 'open' and "workspace_app_execution_steps"."waits_for_hand_off" is not null;--> statement-breakpoint
CREATE INDEX "workspace_app_execution_steps_org" ON "workspace_app_execution_steps" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_execution_work_line" ON "workspace_app_execution_work" USING btree ("app_id","execution_id","due_at") WHERE "workspace_app_execution_work"."queued_at" is null and not "workspace_app_execution_work"."waits_for_computer";--> statement-breakpoint
CREATE INDEX "workspace_app_execution_work_due" ON "workspace_app_execution_work" USING btree ("app_id","due_at") WHERE "workspace_app_execution_work"."queued_at" is null and not "workspace_app_execution_work"."waits_for_computer";--> statement-breakpoint
CREATE INDEX "workspace_app_execution_work_away" ON "workspace_app_execution_work" USING btree ("app_id","execution_id") WHERE "workspace_app_execution_work"."waits_for_computer";--> statement-breakpoint
CREATE INDEX "workspace_app_execution_work_back" ON "workspace_app_execution_work" USING btree ("app_id") WHERE "workspace_app_execution_work"."waited_since" is not null and not "workspace_app_execution_work"."waits_for_computer";--> statement-breakpoint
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
CREATE INDEX "workspace_app_listener_endings_listed" ON "workspace_app_listener_endings" USING btree ("listener_id","id");--> statement-breakpoint
CREATE INDEX "workspace_app_listener_endings_ended" ON "workspace_app_listener_endings" USING btree ("ended_at");--> statement-breakpoint
CREATE INDEX "workspace_app_listener_endings_app" ON "workspace_app_listener_endings" USING btree ("app_id");--> statement-breakpoint
CREATE INDEX "workspace_app_listener_endings_org" ON "workspace_app_listener_endings" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_listener_logs_listed" ON "workspace_app_listener_logs" USING btree ("listener_id","id");--> statement-breakpoint
CREATE INDEX "workspace_app_listener_logs_app" ON "workspace_app_listener_logs" USING btree ("app_id","id");--> statement-breakpoint
CREATE INDEX "workspace_app_listener_logs_at" ON "workspace_app_listener_logs" USING btree ("at");--> statement-breakpoint
CREATE INDEX "workspace_app_listener_logs_org" ON "workspace_app_listener_logs" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_listener_reach_org" ON "workspace_app_listener_reach" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_listener_sends_waiting" ON "workspace_app_listener_sends" USING btree ("holder") WHERE "workspace_app_listener_sends"."taken_at" is null;--> statement-breakpoint
CREATE INDEX "workspace_app_listener_sends_listener" ON "workspace_app_listener_sends" USING btree ("listener_id");--> statement-breakpoint
CREATE INDEX "workspace_app_listener_sends_made" ON "workspace_app_listener_sends" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "workspace_app_listener_sends_org" ON "workspace_app_listener_sends" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_listeners_due" ON "workspace_app_listeners" USING btree ("due_at") WHERE "workspace_app_listeners"."due_at" is not null;--> statement-breakpoint
CREATE INDEX "workspace_app_listeners_held" ON "workspace_app_listeners" USING btree ("holder") WHERE "workspace_app_listeners"."holder" is not null;--> statement-breakpoint
CREATE INDEX "workspace_app_listeners_ends" ON "workspace_app_listeners" USING btree ("ends_at") WHERE "workspace_app_listeners"."ends_at" is not null;--> statement-breakpoint
CREATE INDEX "workspace_app_listeners_halted" ON "workspace_app_listeners" USING btree ("app_id") WHERE "workspace_app_listeners"."halted_at" is not null;--> statement-breakpoint
CREATE INDEX "workspace_app_listeners_org" ON "workspace_app_listeners" USING btree ("org_id");--> statement-breakpoint
CREATE UNIQUE INDEX "workspace_app_made_artifact" ON "workspace_app_made" USING btree ("artifact_id") WHERE "workspace_app_made"."artifact_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "workspace_app_made_page" ON "workspace_app_made" USING btree ("page_id") WHERE "workspace_app_made"."page_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "workspace_app_made_issue" ON "workspace_app_made" USING btree ("issue_id") WHERE "workspace_app_made"."issue_id" is not null;--> statement-breakpoint
CREATE INDEX "workspace_app_made_app" ON "workspace_app_made" USING btree ("app_id","id");--> statement-breakpoint
CREATE INDEX "workspace_app_made_org" ON "workspace_app_made" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_made_counts_org" ON "workspace_app_made_counts" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_makes_reach_org" ON "workspace_app_makes_reach" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_notice_more_app_id_key_index" ON "workspace_app_notice_more" USING btree ("app_id","key");--> statement-breakpoint
CREATE INDEX "workspace_app_notice_more_org_id_index" ON "workspace_app_notice_more" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_notice_outsiders_org_id_user_id_index" ON "workspace_app_notice_outsiders" USING btree ("org_id","user_id");--> statement-breakpoint
CREATE INDEX "workspace_app_notice_people_org_id_user_id_index" ON "workspace_app_notice_people" USING btree ("org_id","user_id");--> statement-breakpoint
CREATE INDEX "workspace_app_notices_org_id_index" ON "workspace_app_notices" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_bound_places_org_id_kind_index" ON "workspace_app_bound_places" USING btree ("org_id","kind");--> statement-breakpoint
CREATE INDEX "workspace_app_bound_places_channel_id_index" ON "workspace_app_bound_places" USING btree ("channel_id");--> statement-breakpoint
CREATE INDEX "workspace_app_bound_places_folder_id_index" ON "workspace_app_bound_places" USING btree ("folder_id");--> statement-breakpoint
CREATE INDEX "workspace_app_read_days_org_id_index" ON "workspace_app_read_days" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_read_days_day_index" ON "workspace_app_read_days" USING btree ("day");--> statement-breakpoint
CREATE INDEX "workspace_app_sealed_files_org_id_index" ON "workspace_app_sealed_files" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_shared_files_artifact_id_index" ON "workspace_app_shared_files" USING btree ("artifact_id");--> statement-breakpoint
CREATE INDEX "workspace_app_shared_files_org_id_index" ON "workspace_app_shared_files" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_touched_place_id_kind_xact_item_id_index" ON "workspace_app_touched" USING btree ("place_id","kind","xact","item_id");--> statement-breakpoint
CREATE INDEX "workspace_app_touched_at_index" ON "workspace_app_touched" USING btree ("at");--> statement-breakpoint
CREATE INDEX "workspace_app_touched_org_id_index" ON "workspace_app_touched" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_heard_waiting" ON "workspace_app_heard" USING btree ("app_id","channel_id","at") WHERE "workspace_app_heard"."queued_at" is null;--> statement-breakpoint
CREATE INDEX "workspace_app_heard_places" ON "workspace_app_heard" USING btree ("app_id") WHERE "workspace_app_heard"."queued_at" is not null;--> statement-breakpoint
CREATE INDEX "workspace_app_heard_at" ON "workspace_app_heard" USING btree ("at");--> statement-breakpoint
CREATE INDEX "workspace_app_heard_org" ON "workspace_app_heard" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_hearing_failing" ON "workspace_app_hearing" USING btree ("app_id") WHERE "workspace_app_hearing"."failed_at" is not null;--> statement-breakpoint
CREATE INDEX "workspace_app_hearing_org" ON "workspace_app_hearing" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_posted_files_message" ON "workspace_app_posted_files" USING btree ("message_id");--> statement-breakpoint
CREATE INDEX "workspace_app_posted_files_org" ON "workspace_app_posted_files" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_posts_app" ON "workspace_app_posts" USING btree ("app_id","created_at");--> statement-breakpoint
CREATE INDEX "workspace_app_posts_org" ON "workspace_app_posts" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_taken_back_org" ON "workspace_app_taken_back" USING btree ("org_id");--> statement-breakpoint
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
CREATE INDEX "workspace_app_stored_files_deleted" ON "workspace_app_stored_files" USING btree ("app_id","deleted_at" DESC NULLS FIRST,"path","id") WHERE "workspace_app_stored_files"."state" = 'deleted';--> statement-breakpoint
CREATE INDEX "workspace_app_stored_files_over" ON "workspace_app_stored_files" USING btree ("drop_after") WHERE "workspace_app_stored_files"."state" = 'deleted';--> statement-breakpoint
CREATE INDEX "workspace_app_stored_files_left" ON "workspace_app_stored_files" USING btree ("id") WHERE "workspace_app_stored_files"."app_id" is null;--> statement-breakpoint
CREATE INDEX "workspace_app_stored_files_picked" ON "workspace_app_stored_files" USING btree ("picked_by_user_id") WHERE "workspace_app_stored_files"."picked_by_user_id" is not null;--> statement-breakpoint
CREATE INDEX "workspace_app_stored_files_visit" ON "workspace_app_stored_files" USING btree ("visit_id") WHERE "workspace_app_stored_files"."visit_id" is not null;--> statement-breakpoint
CREATE INDEX "workspace_app_stored_files_org" ON "workspace_app_stored_files" USING btree ("org_id","storage_config_id");--> statement-breakpoint
CREATE INDEX "workspace_app_stored_hours_org" ON "workspace_app_stored_hours" USING btree ("org_id","hour");--> statement-breakpoint
CREATE INDEX "workspace_app_stored_totals_org" ON "workspace_app_stored_totals" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_voice_uses_org" ON "workspace_app_voice_uses" USING btree ("org_id","created_at");--> statement-breakpoint
CREATE INDEX "workspace_app_voice_uses_app" ON "workspace_app_voice_uses" USING btree ("app_id");--> statement-breakpoint
CREATE INDEX "workspace_app_test_records_org" ON "workspace_app_test_records" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_test_records_app" ON "workspace_app_test_records" USING btree ("app_id","id");--> statement-breakpoint
CREATE INDEX "workspace_app_test_records_thing" ON "workspace_app_test_records" USING btree ("app_id","thing");--> statement-breakpoint
CREATE INDEX "app_sandbox_batches_kept_at_index" ON "app_sandbox_batches" USING btree ("kept_at");--> statement-breakpoint
CREATE INDEX "workspace_app_usage_days_org_id_day_measure_index" ON "workspace_app_usage_days" USING btree ("org_id","day","measure");--> statement-breakpoint
CREATE INDEX "workspace_app_usage_days_day_index" ON "workspace_app_usage_days" USING btree ("day");--> statement-breakpoint
CREATE INDEX "workspace_app_view_reach_org_id_index" ON "workspace_app_view_reach" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_view_reads_org_id_user_id_index" ON "workspace_app_view_reads" USING btree ("org_id","user_id");--> statement-breakpoint
CREATE INDEX "workspace_app_view_reads_day_index" ON "workspace_app_view_reads" USING btree ("day");--> statement-breakpoint
CREATE INDEX "workspace_app_views_org_id_user_id_index" ON "workspace_app_views" USING btree ("org_id","user_id");--> statement-breakpoint
CREATE INDEX "workspace_app_views_org_id_index" ON "workspace_app_views" USING btree ("org_id") WHERE "workspace_app_views"."away";--> statement-breakpoint
CREATE INDEX "workspace_app_bound_people_user" ON "workspace_app_bound_people" USING btree ("org_id","user_id");--> statement-breakpoint
CREATE INDEX "workspace_app_browser_removals_machine" ON "workspace_app_browser_removals" USING btree ("org_id","machine_id");--> statement-breakpoint
CREATE INDEX "workspace_app_browsers_machine" ON "workspace_app_browsers" USING btree ("org_id","machine_id");--> statement-breakpoint
CREATE UNIQUE INDEX "workspace_app_hand_offs_open" ON "workspace_app_hand_offs" USING btree ("visit_id") WHERE "workspace_app_hand_offs"."state" in ('waiting', 'held');--> statement-breakpoint
CREATE INDEX "workspace_app_hand_offs_visit" ON "workspace_app_hand_offs" USING btree ("visit_id");--> statement-breakpoint
CREATE INDEX "workspace_app_hand_offs_execution" ON "workspace_app_hand_offs" USING btree ("execution_id");--> statement-breakpoint
CREATE INDEX "workspace_app_hand_offs_app" ON "workspace_app_hand_offs" USING btree ("app_id");--> statement-breakpoint
CREATE INDEX "workspace_app_hand_offs_org" ON "workspace_app_hand_offs" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_hand_offs_channel" ON "workspace_app_hand_offs" USING btree ("org_id","channel_id");--> statement-breakpoint
CREATE INDEX "workspace_app_hand_offs_message" ON "workspace_app_hand_offs" USING btree ("message_id");--> statement-breakpoint
CREATE INDEX "workspace_app_visits_there" ON "workspace_app_visits" USING btree ("app_id") WHERE "workspace_app_visits"."is_there";--> statement-breakpoint
CREATE INDEX "workspace_app_visits_execution" ON "workspace_app_visits" USING btree ("execution_id");--> statement-breakpoint
CREATE INDEX "workspace_app_visits_org" ON "workspace_app_visits" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_visits_app" ON "workspace_app_visits" USING btree ("app_id");--> statement-breakpoint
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
CREATE INDEX "workspace_app_outside_calls_test_run" ON "workspace_app_outside_calls" USING btree ("test_run_id","id") WHERE "workspace_app_outside_calls"."test_run_id" is not null;--> statement-breakpoint
CREATE INDEX "workspace_app_outside_calls_org_id_index" ON "workspace_app_outside_calls" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_outside_calls_at_index" ON "workspace_app_outside_calls" USING btree ("at");--> statement-breakpoint
CREATE INDEX "workspace_app_page_errors_app_id_last_at_index" ON "workspace_app_page_errors" USING btree ("app_id","last_at");--> statement-breakpoint
CREATE INDEX "workspace_app_page_errors_org_id_index" ON "workspace_app_page_errors" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_page_errors_last_at_index" ON "workspace_app_page_errors" USING btree ("last_at");--> statement-breakpoint
CREATE INDEX "workspace_app_places_org_id_user_id_index" ON "workspace_app_places" USING btree ("org_id","user_id");--> statement-breakpoint
CREATE INDEX "workspace_app_rebuilds_org_id_index" ON "workspace_app_rebuilds" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_rebuilds_version_id_index" ON "workspace_app_rebuilds" USING btree ("version_id");--> statement-breakpoint
CREATE INDEX "workspace_app_rebuilds_made_id_index" ON "workspace_app_rebuilds" USING btree ("made_id");--> statement-breakpoint
CREATE UNIQUE INDEX "workspace_app_requests_open" ON "workspace_app_requests" USING btree ("app_id") WHERE "workspace_app_requests"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "workspace_app_requests_app_id_created_at_index" ON "workspace_app_requests" USING btree ("app_id","created_at");--> statement-breakpoint
CREATE INDEX "workspace_app_requests_org_id_index" ON "workspace_app_requests" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_revisions_org_id_index" ON "workspace_app_revisions" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_sockets_app_id_id_index" ON "workspace_app_sockets" USING btree ("app_id","id");--> statement-breakpoint
CREATE INDEX "workspace_app_sockets_open" ON "workspace_app_sockets" USING btree ("app_id","id") WHERE "workspace_app_sockets"."closed_at" is null;--> statement-breakpoint
CREATE INDEX "workspace_app_sockets_step" ON "workspace_app_sockets" USING btree ("step_id","id") WHERE "workspace_app_sockets"."step_id" is not null;--> statement-breakpoint
CREATE INDEX "workspace_app_sockets_listener" ON "workspace_app_sockets" USING btree ("listener_id","id") WHERE "workspace_app_sockets"."listener_id" is not null;--> statement-breakpoint
CREATE INDEX "workspace_app_sockets_org_id_index" ON "workspace_app_sockets" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_sockets_closed_at_index" ON "workspace_app_sockets" USING btree ("closed_at");--> statement-breakpoint
CREATE INDEX "workspace_app_tools_org_id_index" ON "workspace_app_tools" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_version_files_file_id_index" ON "workspace_app_version_files" USING btree ("file_id");--> statement-breakpoint
CREATE INDEX "workspace_app_version_files_org_id_index" ON "workspace_app_version_files" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_app_versions_org_id_index" ON "workspace_app_versions" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "workspace_apps_org_id_owner_user_id_index" ON "workspace_apps" USING btree ("org_id","owner_user_id");--> statement-breakpoint
CREATE INDEX "workspace_apps_held" ON "workspace_apps" USING btree ("org_id") WHERE "workspace_apps"."operator_hold_at" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "workspace_apps_test" ON "workspace_apps" USING btree ("test_of","live_version_id") WHERE "workspace_apps"."test_of" is not null and "workspace_apps"."deleted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "workspace_apps_conversation" ON "workspace_apps" USING btree ("conversation_channel_id");--> statement-breakpoint
ALTER TABLE "vault_uses" ADD CONSTRAINT "vault_uses_workspace_app_id_workspace_apps_id_fk" FOREIGN KEY ("workspace_app_id") REFERENCES "public"."workspace_apps"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
-- `build_apps` is every member's by default (ADR 0401), so the `everyone` role of a workspace that exists gains it.
UPDATE "org_roles" SET "permissions" = array_append("permissions", 'build_apps') WHERE "kind" = 'everyone' AND NOT ('build_apps' = ANY("permissions"));
--> statement-breakpoint
-- Checked at commit: an app's files and its Versions both go with it, and PostgreSQL may come to the files first.
ALTER TABLE "workspace_app_version_files" ALTER CONSTRAINT "workspace_app_version_files_file_fk" DEFERRABLE INITIALLY DEFERRED;
--> statement-breakpoint
-- What of the workspace an app may ever read, a row at a time (ADR 0409 §6). The reading module
-- (packages/engine/src/workspace-apps/places/readable.ts) and the triggers below ask the same functions, so what an app
-- is told of is what it reads. Bodies of the SQL standard: they name their tables for good, whatever the search_path.
-- A message: neither deleted, nor sealed, nor a card or a notice of the server's own.
CREATE FUNCTION "workspace_app_reads_message"(body text, meta jsonb, deleted_at timestamptz) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE BEGIN ATOMIC
  SELECT deleted_at IS NULL
    AND coalesce(meta->>'confidential', '') <> 'true'
    AND NOT jsonb_exists_any(meta, ARRAY['notice', 'approvalId', 'questionId', 'secretRequest', 'secretRequestId', 'deviceWait', 'actionCard',
      'browserHandoff', 'missionPlan', 'missionCommand', 'missionDelivery', 'missionReport', 'longWork', 'routineBrief',
      'fileConversation', 'taskConversation'])
    AND (body <> '' OR coalesce(meta#>>'{forwarded,body}', '') <> '' OR jsonb_path_exists(meta, '$.artifacts[*].id'));
END;--> statement-breakpoint
-- A file at all: in the Drive, not in the trash, no block or vote, and of no confidential thread: neither made there, nor
-- ever on a message of one.
CREATE FUNCTION "workspace_app_is_file"(org uuid, file uuid, kind text, in_drive boolean, thread uuid, deleted_at timestamptz) RETURNS boolean
LANGUAGE sql STABLE PARALLEL SAFE BEGIN ATOMIC
  SELECT deleted_at IS NULL AND in_drive AND kind NOT IN ('block', 'poll', 'choices')
    AND NOT EXISTS (SELECT 1 FROM "workspace_app_sealed_files" sf WHERE sf."artifact_id" = file)
    AND (thread IS NULL OR NOT EXISTS (SELECT 1 FROM "confidential_threads" ct
      WHERE ct."org_id" = org AND ct."root_message_id" = thread));
END;--> statement-breakpoint
-- A file everyone in the workspace sees: shared with everyone, or living in a public channel.
CREATE FUNCTION "workspace_app_open_file"(share text, channel uuid) RETURNS boolean
LANGUAGE sql STABLE PARALLEL SAFE BEGIN ATOMIC
  SELECT share = 'everyone' OR EXISTS (SELECT 1 FROM "channels" c WHERE c."id" = channel
    AND c."kind" = 'channel' AND c."dm_key" IS NULL AND c."visibility" = 'public' AND c."deleted_at" IS NULL);
END;--> statement-breakpoint
-- Whether the folder `top` holds `folder`, at any depth.
CREATE FUNCTION "workspace_app_folder_holds"(top uuid, folder uuid) RETURNS boolean
LANGUAGE sql STABLE PARALLEL SAFE BEGIN ATOMIC
  WITH RECURSIVE up("id") AS (
    SELECT folder UNION SELECT f."parent_id" FROM "drive_folders" f JOIN up ON f."id" = up."id" WHERE f."parent_id" IS NOT NULL
  ) SELECT EXISTS (SELECT 1 FROM up WHERE up."id" = top);
END;--> statement-breakpoint
-- The triggers note what was made, changed or taken out of a place an app reads (`workspace_app_touched`), in the
-- transaction that did it: whoever writes, and however, none can forget to. Where no app reads, each costs one look at
-- an index, and none at all for a change that is nothing to an app.
CREATE FUNCTION "workspace_app_touch"(org uuid, place uuid, what text, item uuid) RETURNS void
LANGUAGE sql BEGIN ATOMIC
  INSERT INTO "workspace_app_touched" ("org_id", "place_id", "kind", "item_id") VALUES (org, place, what, item)
    ON CONFLICT ("place_id", "kind", "item_id") DO UPDATE SET "xact" = excluded."xact", "at" = excluded."at";
END;--> statement-breakpoint
-- A message that a channel's app read holds its files: the app is told of the message again once one of them is another,
-- or gone.
CREATE FUNCTION "workspace_app_touch_holders"(org uuid, file uuid, made timestamptz) RETURNS void
LANGUAGE plpgsql SET search_path FROM CURRENT AS $f$
BEGIN
  PERFORM workspace_app_touch(p.org_id, p.id, 'message', m.id) FROM workspace_app_bound_places p
    JOIN messages m ON m.channel_id = p.channel_id
    WHERE p.org_id = org AND p.kind = 'channel' AND p.stopped IS NULL AND (p.with_history OR m.created_at >= p.reads_from)
      AND m.created_at >= made - interval '1 day'
      AND m.meta->'artifacts' @> jsonb_build_array(jsonb_build_object('id', file::text))
      AND workspace_app_reads_message(m.body, m.meta, m.deleted_at);
END $f$;--> statement-breakpoint
CREATE FUNCTION "workspace_app_touch_message"() RETURNS trigger LANGUAGE plpgsql SET search_path FROM CURRENT AS $f$
DECLARE
  was boolean := false;
  still boolean := false;
  it record;
BEGIN
  IF TG_OP <> 'INSERT' THEN was := workspace_app_reads_message(OLD.body, OLD.meta, OLD.deleted_at); it := OLD; END IF;
  IF TG_OP <> 'DELETE' THEN still := workspace_app_reads_message(NEW.body, NEW.meta, NEW.deleted_at); it := NEW; END IF;
  IF NOT was AND NOT still THEN RETURN NULL; END IF;
  IF TG_OP = 'UPDATE' AND was AND still AND OLD.body = NEW.body AND OLD.thread_id IS NOT DISTINCT FROM NEW.thread_id
    AND OLD.meta->'artifacts' IS NOT DISTINCT FROM NEW.meta->'artifacts'
    AND OLD.meta->'voice' IS NOT DISTINCT FROM NEW.meta->'voice' THEN RETURN NULL; END IF;
  PERFORM workspace_app_touch(p.org_id, p.id, 'message', it.id) FROM workspace_app_bound_places p
    WHERE p.channel_id = it.channel_id AND p.stopped IS NULL AND (p.with_history OR it.created_at >= p.reads_from);
  RETURN NULL;
END $f$;--> statement-breakpoint
CREATE TRIGGER "workspace_app_touch_new_message" AFTER INSERT OR DELETE ON "messages"
  FOR EACH ROW EXECUTE FUNCTION "workspace_app_touch_message"();--> statement-breakpoint
CREATE TRIGGER "workspace_app_touch_message" AFTER UPDATE OF "body", "meta", "deleted_at", "thread_id" ON "messages"
  FOR EACH ROW WHEN (OLD.body IS DISTINCT FROM NEW.body OR OLD.meta IS DISTINCT FROM NEW.meta
    OR OLD.deleted_at IS DISTINCT FROM NEW.deleted_at OR OLD.thread_id IS DISTINCT FROM NEW.thread_id)
  EXECUTE FUNCTION "workspace_app_touch_message"();--> statement-breakpoint
CREATE FUNCTION "workspace_app_touch_file"() RETURNS trigger LANGUAGE plpgsql SET search_path FROM CURRENT AS $f$
DECLARE
  was boolean := false;
  still boolean := false;
  was_open boolean := false;
  still_open boolean := false;
  from_folder uuid;
  to_folder uuid;
  it record;
BEGIN
  IF TG_OP = 'DELETE' THEN it := OLD; ELSE it := NEW; END IF;
  IF NOT EXISTS (SELECT 1 FROM workspace_app_bound_places p WHERE p.org_id = it.org_id AND p.stopped IS NULL) THEN
    RETURN NULL;
  END IF;
  IF TG_OP <> 'INSERT' THEN
    was := workspace_app_is_file(OLD.org_id, OLD.id, OLD.kind::text, OLD.in_drive, OLD.thread_id, OLD.deleted_at);
    was_open := was AND workspace_app_open_file(OLD.share, OLD.channel_id);
    from_folder := OLD.folder_id;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    still := workspace_app_is_file(NEW.org_id, NEW.id, NEW.kind::text, NEW.in_drive, NEW.thread_id, NEW.deleted_at);
    still_open := still AND workspace_app_open_file(NEW.share, NEW.channel_id);
    to_folder := NEW.folder_id;
  END IF;
  IF NOT was AND NOT still THEN RETURN NULL; END IF;
  PERFORM workspace_app_touch(p.org_id, p.id, 'file', it.id) FROM workspace_app_bound_places p
    WHERE p.org_id = it.org_id AND p.kind = 'folder' AND p.stopped IS NULL AND (
      (p.everywhere AND ((was AND OLD.share = 'everyone') OR (still AND NEW.share = 'everyone')))
      OR (was_open AND from_folder IS NOT NULL AND workspace_app_folder_holds(p.folder_id, from_folder))
      OR (still_open AND to_folder IS NOT NULL AND workspace_app_folder_holds(p.folder_id, to_folder))
      OR EXISTS (SELECT 1 FROM workspace_app_shared_files s WHERE s.app_id = p.app_id AND s.artifact_id = it.id));
  IF TG_OP = 'INSERT' OR (TG_OP = 'UPDATE' AND OLD.title = NEW.title AND OLD.current_version = NEW.current_version
    AND was = still AND was_open = still_open AND OLD.channel_id IS NOT DISTINCT FROM NEW.channel_id) THEN RETURN NULL;
  END IF;
  PERFORM workspace_app_touch_holders(it.org_id, it.id, it.created_at);
  RETURN NULL;
END $f$;--> statement-breakpoint
CREATE TRIGGER "workspace_app_touch_file" AFTER INSERT OR DELETE OR UPDATE OF "title", "folder_id", "share", "channel_id",
  "thread_id", "in_drive", "deleted_at", "current_version", "updated_at" ON "artifacts"
  FOR EACH ROW EXECUTE FUNCTION "workspace_app_touch_file"();--> statement-breakpoint
CREATE FUNCTION "workspace_app_touch_shared_file"() RETURNS trigger LANGUAGE plpgsql SET search_path FROM CURRENT AS $f$
DECLARE
  it record;
BEGIN
  IF TG_OP = 'DELETE' THEN it := OLD; ELSE it := NEW; END IF;
  PERFORM workspace_app_touch(p.org_id, p.id, 'file', it.artifact_id) FROM workspace_app_bound_places p
    WHERE p.app_id = it.app_id AND p.kind = 'folder' AND p.stopped IS NULL;
  RETURN NULL;
END $f$;--> statement-breakpoint
CREATE TRIGGER "workspace_app_touch_shared_file" AFTER INSERT OR DELETE ON "workspace_app_shared_files"
  FOR EACH ROW EXECUTE FUNCTION "workspace_app_touch_shared_file"();--> statement-breakpoint
-- A folder that moves takes its files along, one with another name has them elsewhere by their path, and one that is
-- deleted leaves them: before it goes, as it is still their way up to the folder an app reads.
CREATE FUNCTION "workspace_app_touch_folder"() RETURNS trigger LANGUAGE plpgsql SET search_path FROM CURRENT AS $f$
BEGIN
  PERFORM workspace_app_touch(p.org_id, p.id, 'file', a.id) FROM workspace_app_bound_places p
    JOIN artifacts a ON a.folder_id IN (WITH RECURSIVE tree(id) AS (
      SELECT OLD.id UNION SELECT f.id FROM drive_folders f JOIN tree ON f.parent_id = tree.id WHERE f.org_id = OLD.org_id
    ) SELECT tree.id FROM tree)
    WHERE p.org_id = OLD.org_id AND p.kind = 'folder' AND p.stopped IS NULL
      AND ((p.everywhere AND a.share = 'everyone') OR workspace_app_folder_holds(p.folder_id, OLD.id)
        OR workspace_app_folder_holds(p.folder_id, OLD.parent_id)
        OR (TG_OP = 'UPDATE' AND workspace_app_folder_holds(p.folder_id, NEW.parent_id)))
      AND workspace_app_is_file(a.org_id, a.id, a.kind::text, a.in_drive, a.thread_id, a.deleted_at)
      AND workspace_app_open_file(a.share, a.channel_id);
  IF TG_OP = 'UPDATE' THEN RETURN NULL; END IF;
  UPDATE workspace_app_bound_places SET stopped = 'gone' WHERE folder_id = OLD.id;
  RETURN OLD;
END $f$;--> statement-breakpoint
CREATE TRIGGER "workspace_app_touch_moved_folder" AFTER UPDATE OF "parent_id", "name" ON "drive_folders"
  FOR EACH ROW WHEN (OLD.parent_id IS DISTINCT FROM NEW.parent_id OR OLD.name <> NEW.name) EXECUTE FUNCTION "workspace_app_touch_folder"();--> statement-breakpoint
CREATE TRIGGER "workspace_app_touch_deleted_folder" BEFORE DELETE ON "drive_folders"
  FOR EACH ROW EXECUTE FUNCTION "workspace_app_touch_folder"();--> statement-breakpoint
-- A channel that turns private, is archived or is deleted stops the apps that read it (ADR 0409 §6), and the Drive's apps
-- lose or gain the files that lived in it.
CREATE FUNCTION "workspace_app_files_on"(meta jsonb) RETURNS uuid[]
LANGUAGE sql IMMUTABLE PARALLEL SAFE BEGIN ATOMIC
  SELECT coalesce(array_agg((one.id)::uuid), '{}') FROM (
    SELECT CASE WHEN f->>'id' ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' THEN f->>'id' END AS id
    FROM jsonb_array_elements(CASE WHEN jsonb_typeof(meta->'artifacts') = 'array' THEN meta->'artifacts' ELSE '[]' END) f
  ) one WHERE one.id IS NOT NULL;
END;--> statement-breakpoint
CREATE FUNCTION "workspace_app_channel_changed"() RETURNS trigger LANGUAGE plpgsql SET search_path FROM CURRENT AS $f$
BEGIN
  IF NEW.archived_at IS NOT NULL OR NEW.deleted_at IS NOT NULL OR NEW.kind <> 'channel' THEN
    UPDATE workspace_app_bound_places SET stopped = 'gone' WHERE channel_id = NEW.id AND stopped IS DISTINCT FROM 'gone';
  ELSIF NEW.visibility = 'private' AND OLD.visibility <> 'private' THEN
    UPDATE workspace_app_bound_places SET stopped = 'private' WHERE channel_id = NEW.id AND stopped IS NULL;
  END IF;
  IF OLD.visibility IS DISTINCT FROM NEW.visibility OR OLD.deleted_at IS DISTINCT FROM NEW.deleted_at THEN
    PERFORM workspace_app_touch(p.org_id, p.id, 'file', a.id) FROM workspace_app_bound_places p JOIN artifacts a ON a.channel_id = NEW.id
      WHERE p.org_id = NEW.org_id AND p.folder_id IS NOT NULL AND p.stopped IS NULL AND a.share <> 'everyone'
        AND workspace_app_is_file(a.org_id, a.id, a.kind::text, a.in_drive, a.thread_id, a.deleted_at)
        AND workspace_app_folder_holds(p.folder_id, a.folder_id);
    PERFORM workspace_app_touch(p.org_id, p.id, 'message', m.id) FROM workspace_app_bound_places p
      JOIN messages m ON m.channel_id = p.channel_id
      WHERE p.org_id = NEW.org_id AND p.kind = 'channel' AND p.channel_id <> NEW.id AND p.stopped IS NULL
        AND (p.with_history OR m.created_at >= p.reads_from) AND m.created_at >= NEW.created_at
        AND jsonb_exists(m.meta, 'artifacts') AND workspace_app_reads_message(m.body, m.meta, m.deleted_at)
        AND EXISTS (SELECT 1 FROM artifacts a WHERE a.id = ANY (workspace_app_files_on(m.meta))
          AND a.channel_id = NEW.id AND a.share <> 'everyone');
  END IF;
  RETURN NULL;
END $f$;--> statement-breakpoint
CREATE TRIGGER "workspace_app_channel_changed" AFTER UPDATE OF "visibility", "archived_at", "deleted_at", "kind" ON "channels"
  FOR EACH ROW EXECUTE FUNCTION "workspace_app_channel_changed"();--> statement-breakpoint
-- What a person attaches in a confidential thread names the thread nowhere: only the message holds it. So each file that is
-- on a sealed message, or was made in such a thread, is marked for good, whether an app reads there or not.
CREATE FUNCTION "workspace_app_seal_files"(org uuid, files uuid[]) RETURNS void LANGUAGE plpgsql SET search_path FROM CURRENT AS $f$
DECLARE
  it record;
BEGIN
  FOR it IN
    WITH sealed AS (
      INSERT INTO workspace_app_sealed_files (org_id, artifact_id)
        SELECT a.org_id, a.id FROM artifacts a WHERE a.org_id = org AND a.id = ANY (files) ON CONFLICT DO NOTHING
        RETURNING artifact_id
    ) SELECT a.* FROM artifacts a JOIN sealed ON sealed.artifact_id = a.id WHERE a.deleted_at IS NULL AND a.in_drive
  LOOP
    PERFORM workspace_app_touch(p.org_id, p.id, 'file', it.id) FROM workspace_app_bound_places p
      WHERE p.org_id = org AND p.kind = 'folder' AND p.stopped IS NULL
        AND ((workspace_app_open_file(it.share, it.channel_id)
            AND ((p.everywhere AND it.share = 'everyone') OR workspace_app_folder_holds(p.folder_id, it.folder_id)))
          OR EXISTS (SELECT 1 FROM workspace_app_shared_files s WHERE s.app_id = p.app_id AND s.artifact_id = it.id));
    PERFORM workspace_app_touch_holders(org, it.id, it.created_at);
  END LOOP;
END $f$;--> statement-breakpoint
CREATE FUNCTION "workspace_app_seal_message"() RETURNS trigger LANGUAGE plpgsql SET search_path FROM CURRENT AS $f$
BEGIN
  IF NEW.meta->>'confidential' = 'true' OR EXISTS (SELECT 1 FROM confidential_threads ct
    WHERE ct.org_id = NEW.org_id AND ct.root_message_id = coalesce(NEW.thread_id, NEW.id)) THEN
    PERFORM workspace_app_seal_files(NEW.org_id, workspace_app_files_on(NEW.meta));
  END IF;
  RETURN NULL;
END $f$;--> statement-breakpoint
CREATE TRIGGER "workspace_app_seal_message" AFTER INSERT OR UPDATE OF "meta", "thread_id" ON "messages"
  FOR EACH ROW WHEN (jsonb_exists(NEW.meta, 'artifacts')) EXECUTE FUNCTION "workspace_app_seal_message"();--> statement-breakpoint
CREATE FUNCTION "workspace_app_seal_file"() RETURNS trigger LANGUAGE plpgsql SET search_path FROM CURRENT AS $f$
BEGIN
  IF EXISTS (SELECT 1 FROM confidential_threads ct WHERE ct.org_id = NEW.org_id AND ct.root_message_id = NEW.thread_id) THEN
    INSERT INTO workspace_app_sealed_files (org_id, artifact_id) VALUES (NEW.org_id, NEW.id) ON CONFLICT DO NOTHING;
  END IF;
  RETURN NULL;
END $f$;--> statement-breakpoint
CREATE TRIGGER "workspace_app_seal_file" AFTER INSERT OR UPDATE OF "thread_id" ON "artifacts"
  FOR EACH ROW WHEN (NEW.thread_id IS NOT NULL) EXECUTE FUNCTION "workspace_app_seal_file"();--> statement-breakpoint
CREATE FUNCTION "workspace_app_seal_thread"(org uuid, channel uuid, root uuid) RETURNS void
LANGUAGE sql SET search_path FROM CURRENT AS $f$
  SELECT workspace_app_seal_files(org, array(
    SELECT a.id FROM artifacts a WHERE a.org_id = org AND a.thread_id = root
    UNION SELECT unnest(workspace_app_files_on(m.meta)) FROM messages m
      WHERE m.org_id = org AND m.channel_id = channel AND (m.id = root OR m.thread_id = root)));
$f$;--> statement-breakpoint
CREATE FUNCTION "workspace_app_thread_sealed"() RETURNS trigger LANGUAGE plpgsql SET search_path FROM CURRENT AS $f$
BEGIN
  PERFORM workspace_app_seal_thread(NEW.org_id, NEW.channel_id, NEW.root_message_id);
  RETURN NULL;
END $f$;--> statement-breakpoint
CREATE TRIGGER "workspace_app_thread_sealed" AFTER INSERT ON "confidential_threads"
  FOR EACH ROW EXECUTE FUNCTION "workspace_app_thread_sealed"();--> statement-breakpoint
CREATE FUNCTION "workspace_app_touch_page"() RETURNS trigger LANGUAGE plpgsql SET search_path FROM CURRENT AS $f$
DECLARE
  was boolean := false;
  still boolean := false;
  it record;
BEGIN
  IF TG_OP <> 'INSERT' THEN was := NOT OLD.restricted AND OLD.deleted_at IS NULL; it := OLD; END IF;
  IF TG_OP <> 'DELETE' THEN still := NOT NEW.restricted AND NEW.deleted_at IS NULL; it := NEW; END IF;
  IF NOT was AND NOT still THEN RETURN NULL; END IF;
  IF TG_OP = 'UPDATE' AND was AND still AND OLD.title = NEW.title AND OLD.body = NEW.body AND OLD.folder = NEW.folder
    AND OLD.tags = NEW.tags THEN RETURN NULL; END IF;
  PERFORM workspace_app_touch(p.org_id, p.id, 'page', it.id) FROM workspace_app_bound_places p
    WHERE p.org_id = it.org_id AND p.kind = 'wiki' AND p.stopped IS NULL;
  RETURN NULL;
END $f$;--> statement-breakpoint
CREATE TRIGGER "workspace_app_touch_page" AFTER INSERT OR DELETE OR UPDATE OF "title", "body", "folder", "tags", "restricted", "deleted_at"
  ON "wiki_pages" FOR EACH ROW EXECUTE FUNCTION "workspace_app_touch_page"();--> statement-breakpoint
CREATE FUNCTION "workspace_app_touch_task"() RETURNS trigger LANGUAGE plpgsql SET search_path FROM CURRENT AS $f$
DECLARE
  was uuid;
  still uuid;
  it record;
BEGIN
  IF TG_OP <> 'INSERT' THEN was := CASE WHEN NOT OLD.restricted THEN OLD.channel_id END; it := OLD; END IF;
  IF TG_OP <> 'DELETE' THEN still := CASE WHEN NOT NEW.restricted THEN NEW.channel_id END; it := NEW; END IF;
  IF was IS NULL AND still IS NULL THEN RETURN NULL; END IF;
  IF TG_OP = 'UPDATE' AND was IS NOT DISTINCT FROM still AND OLD.title = NEW.title AND OLD.description = NEW.description
    AND OLD.status = NEW.status AND OLD.priority = NEW.priority AND OLD.due_date IS NOT DISTINCT FROM NEW.due_date
    AND OLD.labels = NEW.labels AND OLD.criteria = NEW.criteria THEN RETURN NULL; END IF;
  PERFORM workspace_app_touch(p.org_id, p.id, 'task', it.id) FROM workspace_app_bound_places p
    WHERE p.channel_id IN (was, still) AND p.stopped IS NULL AND (p.with_history OR it.created_at >= p.reads_from);
  RETURN NULL;
END $f$;--> statement-breakpoint
CREATE TRIGGER "workspace_app_touch_task" AFTER INSERT OR DELETE OR UPDATE OF "title", "description", "status", "priority", "due_date",
  "labels", "criteria", "restricted", "channel_id" ON "issues" FOR EACH ROW EXECUTE FUNCTION "workspace_app_touch_task"();--> statement-breakpoint
CREATE FUNCTION "workspace_app_touch_assigned_task"() RETURNS trigger LANGUAGE plpgsql SET search_path FROM CURRENT AS $f$
DECLARE
  task uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN task := OLD.issue_id; ELSE task := NEW.issue_id; END IF;
  PERFORM workspace_app_touch(p.org_id, p.id, 'task', i.id) FROM issues i JOIN workspace_app_bound_places p ON p.channel_id = i.channel_id
    WHERE i.id = task AND NOT i.restricted AND p.stopped IS NULL AND (p.with_history OR i.created_at >= p.reads_from);
  RETURN NULL;
END $f$;--> statement-breakpoint
CREATE TRIGGER "workspace_app_touch_assigned_task" AFTER INSERT OR DELETE ON "issue_assignees"
  FOR EACH ROW EXECUTE FUNCTION "workspace_app_touch_assigned_task"();--> statement-breakpoint
-- The threads that were confidential before, and what their runs reported outside them.
SELECT workspace_app_seal_thread(ct."org_id", ct."channel_id", ct."root_message_id") FROM "confidential_threads" ct;--> statement-breakpoint
SELECT workspace_app_seal_files(m."org_id", workspace_app_files_on(m."meta")) FROM "confidential_threads" ct
  JOIN "agent_runs" r ON r."org_id" = ct."org_id" AND r."thread_root_id" = ct."root_message_id"
  JOIN "messages" m ON m."agent_run_id" = r."id" AND m."org_id" = r."org_id"
  WHERE m."meta"->>'confidential' = 'true' AND jsonb_exists(m."meta", 'artifacts');--> statement-breakpoint
-- A post stays when its app goes (ADR 0414 §6), marked with the name the app had last.
CREATE FUNCTION "workspace_app_posts_named"() RETURNS trigger LANGUAGE plpgsql SET search_path FROM CURRENT AS $f$
BEGIN
  UPDATE workspace_app_posts SET app_name = OLD.name WHERE app_id = OLD.id AND app_name <> OLD.name;
  RETURN OLD;
END $f$;--> statement-breakpoint
CREATE TRIGGER "workspace_app_posts_named" BEFORE DELETE ON "workspace_apps"
  FOR EACH ROW EXECUTE FUNCTION "workspace_app_posts_named"();--> statement-breakpoint
-- What an app made keeps its last name too (the trigger `workspace_app_posts_named`).
CREATE FUNCTION "workspace_app_made_named"() RETURNS trigger LANGUAGE plpgsql SET search_path FROM CURRENT AS $f$
BEGIN
  UPDATE workspace_app_made SET app_name = OLD.name WHERE app_id = OLD.id AND app_name <> OLD.name;
  RETURN OLD;
END $f$;--> statement-breakpoint
CREATE TRIGGER "workspace_app_made_named" BEFORE DELETE ON "workspace_apps"
  FOR EACH ROW EXECUTE FUNCTION "workspace_app_made_named"();--> statement-breakpoint
-- The ways a message reaches apps (ADR 0406 §6): the place it was said in, by each Need of a live Version that has a handler
-- for it. An app that reads the channel hears what was said there since it was given it, or ever where it was given the
-- history (`reads`); one that posts there, what is answered under its own posts. The trigger notes a message by this, and
-- packages/engine/src/workspace-apps/messages tells it by this. Another way to hear a message is another SELECT here. A
-- channel that turned private is among them: what is said there waits until a person lets the app hear it again. An Archived
-- app is too, for it may be restored.
-- The second: the channels a person is in, for an app that hears in the name of those who lent it their view also for when
-- they are away (ADR 0409 §7). Its `place_id` is that view. Never a direct conversation, nor a channel they only administer.
CREATE FUNCTION "workspace_app_ways"(channel uuid, thread uuid, said_at timestamptz) RETURNS TABLE ("app_id" uuid, "place_id" uuid, "reads" boolean)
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
-- Each new message, edit and deletion, noted for the apps it reaches by the transaction that wrote it, whoever writes and
-- however. An app's own message is told to no app, nor is a card, a notice, or a message of a confidential thread. Where no
-- app was given the channel, by a Need or by the view of somebody in it, this is a look at two indexes: what lets an app hear
-- a channel in another way is looked at there too.
CREATE FUNCTION "workspace_app_hear"() RETURNS trigger LANGUAGE plpgsql SET search_path FROM CURRENT AS $f$
DECLARE
  was boolean := false;
  still boolean := false;
  what text;
  unsaid uuid[] := '{}';
  it record;
BEGIN
  IF TG_OP = 'INSERT' AND NEW.thread_id IS NOT NULL THEN
    -- An answer and the post's deletion wait for one another: one that comes second is no answer to it.
    PERFORM 1 FROM workspace_app_posts WHERE message_id = NEW.thread_id FOR KEY SHARE;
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
END $f$;--> statement-breakpoint
CREATE TRIGGER "workspace_app_hear_new" AFTER INSERT OR DELETE ON "messages"
  FOR EACH ROW EXECUTE FUNCTION "workspace_app_hear"();--> statement-breakpoint
CREATE TRIGGER "workspace_app_hear_changed" AFTER UPDATE OF "body", "meta", "deleted_at" ON "messages"
  FOR EACH ROW WHEN (OLD.body IS DISTINCT FROM NEW.body OR OLD.meta IS DISTINCT FROM NEW.meta
    OR OLD.deleted_at IS DISTINCT FROM NEW.deleted_at) EXECUTE FUNCTION "workspace_app_hear"();
