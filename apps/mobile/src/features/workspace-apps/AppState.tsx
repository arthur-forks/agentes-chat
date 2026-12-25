import {
  type ManagedWorkspaceApp,
  useChangeAppState,
  useDeleteApp,
  type WorkspaceAppStateAct,
} from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import {
  appActError,
  appActs,
  appRunsLine,
  canDeleteApp,
  deletedLine,
  deletingLines,
} from "@agenteschat/client/lib/workspace-app-states";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/providers/org";
import { GroupedFooter, GroupedHeader, GroupedList, GroupedRow, useToast } from "@/ui";
import { router } from "@/ui/navigation";
import { confirmAction } from "../settings/parts";
import { useMeId, useOrgId } from "../shared/hooks";
import { goBack } from "../shared/parts";

/** Pauses, resumes, archives or restores an app, as the web does. Archiving asks first. */
export function useAppActs() {
  const { t } = useTranslation();
  const toast = useToast();
  const me = useMeId();
  const { mutate, isPending } = useChangeAppState(useOrgId());
  const act = (app: Pick<ManagedWorkspaceApp, "id" | "name" | "owner">, what: WorkspaceAppStateAct) => {
    const send = () =>
      mutate(
        { app, act: what },
        { onError: (error) => toast({ title: appActError(t, error, app, me ?? undefined), icon: "x" }) },
      );
    if (what !== "archive") return send();
    confirmAction({
      title: t("workspaceApps.archiving.title", { name: app.name }),
      text: t("workspaceApps.archiving.line"),
      action: t("workspaceApps.act.archive"),
      cancel: t("common.cancel"),
      onConfirm: send,
    });
  };
  return { act, isPending };
}

/**
 * Deletes an app once a person said so, reading what goes and what stays, as the web does. The screen goes at once: the app
 * is no longer listed while it logs out of its services, which may take a minute.
 */
function useDeleting() {
  const { t } = useTranslation();
  const toast = useToast();
  const { mutateAsync } = useDeleteApp(useOrgId());
  return (app: ManagedWorkspaceApp) =>
    confirmAction({
      title: t("workspaceApps.deleting.title", { name: app.name }),
      text: deletingLines(t, app).join("\n\n"),
      action: t("workspaceApps.act.delete"),
      cancel: t("common.cancel"),
      onConfirm: () => {
        goBack("/connectors");
        void mutateAsync(app).then(
          ({ notLoggedOut }) => {
            const { text, all } = deletedLine(t, app, notLoggedOut);
            toast({ title: text, ...(all ? { icon: "check" } : { icon: "alert", tone: "warning" }) });
          },
          (error) => toast({ title: errorText(t, error), icon: "x" }),
        );
      },
    });
}

/** Whether an app acts and why not, over what may be done about it. */
export function Running({ app }: { app: ManagedWorkspaceApp }) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const { act, isPending } = useAppActs();
  const { standing, hasPage, level, handle } = app;
  const acts = appActs(standing);
  const remove = useDeleting();
  const deletes = canDeleteApp(standing);
  const opens = hasPage && level && standing.state !== "archived";
  return (
    <>
      <GroupedHeader>{t("workspaceApps.running")}</GroupedHeader>
      {opens || acts.length > 0 || deletes ? (
        <GroupedList>
          {opens ? (
            <GroupedRow
              label={t("workspaceApps.openApp")}
              chevron
              onPress={() => router.push(`/apps/${handle}` as never)}
            />
          ) : null}
          {acts.map((what) => (
            <GroupedRow
              key={what}
              label={t(`workspaceApps.act.${what}`)}
              accent={what !== "archive"}
              danger={what === "archive"}
              disabled={isPending}
              onPress={() => act(app, what)}
            />
          ))}
          {deletes ? <GroupedRow label={t("workspaceApps.act.delete")} danger onPress={() => remove(app)} /> : null}
        </GroupedList>
      ) : null}
      <GroupedFooter>{appRunsLine(t, app, { workspace: org?.name ?? "", locale: i18n.language })}</GroupedFooter>
    </>
  );
}
