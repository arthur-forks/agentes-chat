ALTER TABLE "workspace_app_account_reach" ADD COLUMN "own" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_app_account_reach" DROP CONSTRAINT "workspace_app_account_reach_app_id_account_pk";--> statement-breakpoint
ALTER TABLE "workspace_app_account_reach" ADD CONSTRAINT "workspace_app_account_reach_app_id_account_own_pk" PRIMARY KEY("app_id","account","own");
