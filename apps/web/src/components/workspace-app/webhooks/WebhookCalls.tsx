import { useWorkspaceAppWebhookCalls, type WorkspaceAppWebhook } from "@agenteschat/client";
import { callRow } from "@agenteschat/client/lib/workspace-app-webhooks";
import { SettingNote } from "@agenteschat/ui";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";
import { AppRecord } from "../Record";

/** The record of a webhook's calls, the newest first: when, what became of each, and why. Never what one brought. */
export function WebhookCalls({ hook }: { hook: WorkspaceAppWebhook }) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const list = useWorkspaceAppWebhookCalls(org.id, hook.app.handle, hook.webhook);
  return (
    <AppRecord
      title={t("workspaceApps.webhooks.calls.title")}
      note={
        hook.waiting > 0 && (
          <SettingNote icon="clock">{t("workspaceApps.webhooks.waiting", { count: hook.waiting })}</SettingNote>
        )
      }
      rows={list.data?.pages.flatMap((page) => page.calls).map((call) => callRow(t, i18n.language, call))}
      list={list}
      none={t("workspaceApps.webhooks.calls.none")}
      older={t("workspaceApps.webhooks.calls.older")}
    />
  );
}
