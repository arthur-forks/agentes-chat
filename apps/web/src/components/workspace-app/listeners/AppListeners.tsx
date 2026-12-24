import { useChangeAppAccess, type WorkspaceAppAccess } from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { listenerReachRows } from "@agenteschat/client/lib/workspace-app-listeners";
import { sentTo } from "@agenteschat/client/lib/workspace-app-reach";
import { Button, Card, Section, SettingRow, SettingRows } from "@agenteschat/ui";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";
import { softBreaks } from "@/lib/soft-breaks";
import { useToast } from "@/lib/toast";
import { TakeBack } from "../manage/TakeBack";
import { RequestDialog } from "../ReachRequest";

/**
 * What an app may keep running all the time (ADR 0407 §10), each to take back at once: what runs of it is stopped, and
 * runs again only once a person approves it again. Each one that runs is on the Activity tab. An app with none has no section.
 */
export function AppListeners({ access, archived }: { access: WorkspaceAppAccess; archived: boolean }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const { mutate, isPending, variables } = useChangeAppAccess(org.id, access.app.id);
  const [taking, setTaking] = useState<string | null>(null);
  const [request, setRequest] = useState<string | null>(null);
  const rows = listenerReachRows(t, access);
  if (rows.length === 0) return null;
  const failed = (error: unknown) => toast.show(errorText(t, error), "error");
  const askAgain = (listener: string) =>
    mutate(
      { listenersAgain: [listener] },
      {
        onSuccess: ({ request, decides }) => {
          if (request && decides) setRequest(request.id);
          else if (request) toast.show(sentTo(t, request.decider));
        },
        onError: failed,
      },
    );
  const title = t("workspaceApps.reach.groups.listener");
  return (
    <Section
      title={title}
      info={{ name: t("common.about", { label: title }), text: t("workspaceApps.listeners.hint") }}
    >
      <Card>
        <SettingRows>
          {rows.map(({ listener, line, missing, asked }) => (
            <SettingRow
              key={listener}
              fit
              title={softBreaks(listener, "._-")}
              status={line}
              value={asked ? t("workspaceApps.share.waiting") : undefined}
            >
              {!missing ? (
                <Button
                  size="sm"
                  aria-label={t("workspaceApps.listeners.takeBackName", { listener })}
                  onClick={() => setTaking(listener)}
                >
                  {t("workspaceApps.outside.takeBack")}
                </Button>
              ) : (
                !asked &&
                !archived && (
                  <Button
                    size="sm"
                    aria-label={`${t("workspaceApps.versions.ask")}: ${listener}`}
                    loading={isPending && variables.listenersAgain?.includes(listener)}
                    disabled={isPending}
                    onClick={() => askAgain(listener)}
                  >
                    {t("workspaceApps.versions.ask")}
                  </Button>
                )
              )}
            </SettingRow>
          ))}
        </SettingRows>
      </Card>
      {taking && (
        <TakeBack
          title={t("workspaceApps.listeners.asking", { name: access.app.name, listener: taking })}
          line={t("workspaceApps.listeners.askingLine")}
          action={t("workspaceApps.outside.takeBack")}
          pending={isPending}
          onConfirm={() => mutate({ listenersOut: [taking] }, { onSuccess: () => setTaking(null), onError: failed })}
          onClose={() => setTaking(null)}
        />
      )}
      {request && <RequestDialog id={request} onClose={() => setRequest(null)} />}
    </Section>
  );
}
