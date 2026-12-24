import {
  useChangeSchedule,
  useWorkspaceAppFirings,
  useWorkspaceAppSchedule,
  type WorkspaceAppSchedule,
  type WorkspaceAppScheduleAct,
} from "@agenteschat/client";
import { errorText, isGone } from "@agenteschat/client/lib/errors";
import {
  firingErrorsLeftOut,
  firingRow,
  scheduleChanged,
  scheduleFacts,
  scheduleStands,
  scheduleSwitch,
} from "@agenteschat/client/lib/workspace-app-schedules";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native";
import {
  EmptyState,
  GroupedFooter,
  GroupedHeader,
  GroupedList,
  GroupedRow,
  Notice,
  SkeletonList,
  Text,
  useToast,
} from "@/ui";
import { router } from "@/ui/navigation";
import { SPACE } from "@/ui/rhythm";
import { appExecutionHref } from "../links/logic";
import { SettingsPage } from "../settings/parts";
import { LoadFailed } from "../shared/FirstUse";
import { useOrgId } from "../shared/hooks";
import { Outsider } from "./ActivityParts";
import { AppRecord } from "./AppRecord";

/** One time an app's code runs by itself (ADR 0406 §2, §10), as the web's page: how often, its switch, the times it ran. */
export function AppScheduleScreen({ app, schedule }: { app: string; schedule: string }) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const { data: line, error, refetch } = useWorkspaceAppSchedule(orgId, app, schedule);
  const firings = useWorkspaceAppFirings(orgId, app, schedule);
  return (
    <SettingsPage
      title={schedule}
      subtitle={line && t("workspaceApps.schedules.of", { app: line.app.name })}
      onRefresh={() => Promise.all([refetch(), firings.refetch()])}
    >
      {line ? (
        <Schedule line={line} />
      ) : isGone(error) ? (
        <EmptyState size="inline" title={t("errors.said.gone")} />
      ) : error ? (
        <LoadFailed onRetry={() => void refetch()} />
      ) : (
        <SkeletonList rows={6} />
      )}
    </SettingsPage>
  );
}

function Schedule({ line }: { line: WorkspaceAppSchedule }) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const orgId = useOrgId();
  const { app, schedule, standing } = line;
  const { mutate, isPending } = useChangeSchedule(orgId, app.handle, schedule);
  const list = useWorkspaceAppFirings(orgId, app.handle, schedule);
  const firings = list.data?.pages.flatMap((page) => page.firings);
  const stands = scheduleStands(t, i18n.language, line);
  const facts = scheduleFacts(t, i18n.language, line);
  const toggle = scheduleSwitch(line);
  const change = (act: WorkspaceAppScheduleAct) =>
    mutate(act, {
      onSuccess: () => toast({ title: scheduleChanged(t, act, schedule), icon: "check" }),
      onError: (error) => toast({ title: errorText(t, error), icon: "x" }),
    });
  return (
    <>
      {stands ? (
        <Notice
          icon={standing.state === "archived" ? "archive" : stands.resumes ? "pause" : "info"}
          style={styles.notice}
          {...(stands.resumes
            ? {
                action: {
                  label: t("workspaceApps.act.resume"),
                  loading: isPending,
                  onPress: () => change("resume"),
                },
              }
            : {})}
        >
          <Text variant="footnote">{stands.text}</Text>
        </Notice>
      ) : null}
      {firingErrorsLeftOut(line, firings) ? <Outsider app={app.id} /> : null}
      {facts.length > 0 ? (
        <>
          <GroupedHeader>{t("workspaceApps.schedules.times")}</GroupedHeader>
          <GroupedList>
            {facts.map(({ key, title, value }) => (
              <GroupedRow key={key} label={title} labelLines={0} sub={value} subLines={0} />
            ))}
            {toggle ? (
              <GroupedRow
                label={t("workspaceApps.schedules.switch")}
                toggle={toggle.on}
                disabled={isPending}
                onPress={() => change(toggle.act)}
              />
            ) : null}
          </GroupedList>
          {toggle?.on ? <GroupedFooter>{t("workspaceApps.schedules.switchHint")}</GroupedFooter> : null}
        </>
      ) : null}
      <AppRecord
        title={t("workspaceApps.schedules.ran.title")}
        rows={firings?.map((firing) => {
          const { started, ...row } = firingRow(t, i18n.language, firing);
          return {
            ...row,
            opens: started && {
              ...started,
              menu: t("connectors.actionsName", { name: row.when }),
              onOpen: (id) => router.push(appExecutionHref(app.handle, id)),
            },
          };
        })}
        list={list}
        none={t("workspaceApps.schedules.never")}
        older={t("workspaceApps.schedules.ran.older")}
      />
    </>
  );
}

const styles = StyleSheet.create({ notice: { marginTop: SPACE[3] } });
