import { useWorkspaceAppWebhookCalls, type WorkspaceAppWebhook } from "@agenteschat/client";
import { callRow } from "@agenteschat/client/lib/workspace-app-webhooks";
import { Button, EmptyState, Icon, List, Section, SettingNote } from "@agenteschat/ui";
import { useTranslation } from "react-i18next";
import { ErrorState, LoadingList } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { softBreaks } from "@/lib/soft-breaks";

/** The record of a webhook's calls, the newest first: when, what became of each, and why. Never what one brought. */
export function WebhookCalls({ hook }: { hook: WorkspaceAppWebhook }) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const list = useWorkspaceAppWebhookCalls(org.id, hook.app.handle, hook.webhook);
  const calls = list.data?.pages.flatMap((page) => page.calls);
  return (
    <Section title={t("workspaceApps.webhooks.calls.title")}>
      {hook.waiting > 0 && (
        <SettingNote icon="clock">{t("workspaceApps.webhooks.waiting", { count: hook.waiting })}</SettingNote>
      )}
      {!calls ? (
        list.error ? (
          <ErrorState error={list.error} onRetry={() => void list.refetch()} />
        ) : (
          <LoadingList count={4} avatar={false} />
        )
      ) : calls.length === 0 ? (
        <EmptyState size="inline" title={t("workspaceApps.webhooks.calls.none")} />
      ) : (
        <List role="list">
          {calls.map((call) => {
            const { id, state, tone, when, at, facts, why } = callRow(t, i18n.language, call);
            const sign = TONES[tone];
            return (
              <li key={id} className="ac-list__row app-hook__call">
                <span className="app-hook__head">
                  <b className="ac-iconline">
                    {sign && <Icon {...sign} size={16} />}
                    <span>{state ?? facts}</span>
                  </b>
                  <time className="app-hook__quiet" title={at}>
                    {when}
                  </time>
                </span>
                {state && <span className="app-hook__quiet">{facts}</span>}
                {why && <span className="app-hook__why">{softBreaks(why, "._/")}</span>}
              </li>
            );
          })}
        </List>
      )}
      {list.hasNextPage && (
        <Button className="app-hook__older" loading={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
          {t("workspaceApps.webhooks.calls.older")}
        </Button>
      )}
    </Section>
  );
}
const TONES = {
  success: { name: "check", tone: "ok" },
  danger: { name: "alert", tone: "danger" },
  warning: { name: "alert", tone: "warn" },
  neutral: null,
} as const;
