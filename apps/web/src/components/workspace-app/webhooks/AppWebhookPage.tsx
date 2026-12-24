import {
  useChangeAppAccess,
  useDecideWebhook,
  useWorkspaceAppAccess,
  useWorkspaceAppWebhook,
  useWorkspaceAppWebhookCalls,
  type WorkspaceAppWebhook,
} from "@agenteschat/client";
import { errorText, isGone } from "@agenteschat/client/lib/errors";
import { sentTo } from "@agenteschat/client/lib/workspace-app-reach";
import { callErrorsLeftOut, missingWebhook, webhookStands } from "@agenteschat/client/lib/workspace-app-webhooks";
import { Button, Chip, EmptyState, Icon, Notice, PageHeader } from "@agenteschat/ui";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ErrorState, LoadingList } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { usePageTitle } from "@/lib/page-title";
import { softBreaks } from "@/lib/soft-breaks";
import { useToast } from "@/lib/toast";
import { Outsider } from "../activity/ActivityParts";
import { TakeBack } from "../manage/TakeBack";
import { RequestDialog } from "../ReachRequest";
import { HaltedCalls } from "./HaltedCalls";
import { WebhookCalls } from "./WebhookCalls";
import { WebhookCheck } from "./WebhookCheck";
import "../app-tools.css";
import "./webhooks.css";

/**
 * One address outside services call an app at (ADR 0406 §10), for the app's owner and whoever manages the workspace's apps:
 * what waits for them, its address behind a press, how a call is checked, and the record of its calls. Never what one
 * brought. `app`: its handle or its id.
 */
export function AppWebhookPage({ app, webhook }: { app: string; webhook: string }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const { data: hook, error, refetch } = useWorkspaceAppWebhook(org.id, app, webhook);
  usePageTitle([webhook, hook?.app.name]);
  return (
    <div className="page page--list">
      <Link
        to="/org/$orgId/app-manage/$app"
        params={{ orgId: org.id, app: hook?.app.handle ?? app }}
        className="ac-back"
      >
        <Icon name="chevronLeft" />
        {hook?.app.name ?? t("workspaceApps.manage.tabs.reach")}
      </Link>
      {hook ? (
        <Webhook hook={hook} />
      ) : (
        <>
          <PageHeader title={softBreaks(webhook, "._-")} />
          {!error ? (
            <LoadingList count={6} avatar={false} />
          ) : isGone(error) ? (
            <EmptyState size="page" title={t("errors.said.gone")} />
          ) : (
            <ErrorState error={error} onRetry={() => void refetch()} />
          )}
        </>
      )}
    </div>
  );
}

function Webhook({ hook }: { hook: WorkspaceAppWebhook }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const { app, webhook } = hook;
  const decide = useDecideWebhook(org.id, app.handle, webhook);
  const stands = webhookStands(t, hook);
  const calls = useWorkspaceAppWebhookCalls(org.id, app.handle, webhook).data?.pages.flatMap((page) => page.calls);
  const failed = (error: unknown) => toast.show(errorText(t, error), "error");
  const resume = () =>
    decide.mutate("resume", {
      onSuccess: () => toast.show(t("workspaceApps.webhooks.resumed", { webhook })),
      onError: failed,
    });
  return (
    <>
      <PageHeader
        title={softBreaks(webhook, "._-")}
        count={hook.pausedAt && hook.approvedAt && <Chip icon="pause">{t("workspaceApps.webhooks.paused")}</Chip>}
        meta={t("workspaceApps.webhooks.of", { app: app.name })}
        actions={hook.standing.state !== "archived" && <Allowed hook={hook} />}
      />
      {stands && (
        <Notice
          icon={hook.standing.state === "archived" ? "archiveBox" : stands.resumes ? "pause" : "alert"}
          action={
            stands.resumes && (
              <Button size="sm" loading={decide.isPending} onClick={resume}>
                {t("workspaceApps.act.resume")}
              </Button>
            )
          }
        >
          {stands.text}
        </Notice>
      )}
      {callErrorsLeftOut(hook, calls) && <Outsider app={app.id} />}
      <div className="app-tools">
        <HaltedCalls hook={hook} />
        <WebhookCheck hook={hook} />
        <WebhookCalls hook={hook} />
      </div>
    </>
  );
}

/** Whether outside services may call it: taken back here, and asked for again where the live Version still has it. */
function Allowed({ hook: { app, webhook, approvedAt } }: { hook: WorkspaceAppWebhook }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const { data: access } = useWorkspaceAppAccess(org.id, app.id);
  const { mutate, isPending } = useChangeAppAccess(org.id, app.id);
  const [asks, setAsks] = useState(false);
  const [request, setRequest] = useState<string | null>(null);
  const failed = (error: unknown) => toast.show(errorText(t, error), "error");
  const missing = access && missingWebhook(access, webhook);
  const askAgain = () =>
    mutate(
      { webhooksAgain: [webhook] },
      {
        onSuccess: ({ request, decides }) => {
          if (request && decides) setRequest(request.id);
          else if (request) toast.show(sentTo(t, request.decider));
        },
        onError: failed,
      },
    );
  return (
    <>
      {approvedAt ? (
        <Button onClick={() => setAsks(true)}>{t("workspaceApps.outside.takeBack")}</Button>
      ) : (
        missing &&
        (missing.asked && access.request ? (
          <Button onClick={() => setRequest(access.request?.id ?? null)}>{t("workspaceApps.reach.see")}</Button>
        ) : (
          <Button variant="primary" loading={isPending} onClick={askAgain}>
            {t("workspaceApps.versions.ask")}
          </Button>
        ))
      )}
      {asks && (
        <TakeBack
          title={t("workspaceApps.webhooks.asking", { name: app.name, webhook })}
          line={t("workspaceApps.webhooks.askingLine")}
          action={t("workspaceApps.outside.takeBack")}
          pending={isPending}
          onConfirm={() => mutate({ webhooksOut: [webhook] }, { onSuccess: () => setAsks(false), onError: failed })}
          onClose={() => setAsks(false)}
        />
      )}
      {request && <RequestDialog id={request} onClose={() => setRequest(null)} />}
    </>
  );
}
