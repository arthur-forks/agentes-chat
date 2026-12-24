import { type ManagedWorkspaceApp, useChangeAppState, type WorkspaceAppStateAct } from "@agenteschat/client";
import { appActError, appActs, appRunsLine } from "@agenteschat/client/lib/workspace-app-states";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/providers/org";
import { GroupedFooter, GroupedHeader, GroupedList, GroupedRow, useToast } from "@/ui";
import { router } from "@/ui/navigation";
import { confirmAction } from "../settings/parts";
import { useMeId, useOrgId } from "../shared/hooks";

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

/** Whether an app acts and why not, over what may be done about it. */
export function Running({ app }: { app: ManagedWorkspaceApp }) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const { act, isPending } = useAppActs();
  const { standing, hasPage, level, handle } = app;
  const acts = appActs(standing);
  const opens = hasPage && level && standing.state !== "archived";
  return (
    <>
      <GroupedHeader>{t("workspaceApps.running")}</GroupedHeader>
      {opens || acts.length > 0 ? (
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
        </GroupedList>
      ) : null}
      <GroupedFooter>{appRunsLine(t, app, { workspace: org?.name ?? "", locale: i18n.language })}</GroupedFooter>
    </>
  );
}
