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
  scheduleState,
  scheduleSwitch,
} from "@agenteschat/client/lib/workspace-app-schedules";
import {
  Button,
  Card,
  EmptyState,
  Icon,
  Notice,
  PageHeader,
  Section,
  SettingRow,
  SettingRows,
  Switch,
} from "@agenteschat/ui";
import { Link } from "@tanstack/react-router";
import { Fragment } from "react";
import { useTranslation } from "react-i18next";
import { ErrorState, LoadingList } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { usePageTitle } from "@/lib/page-title";
import { softBreaks } from "@/lib/soft-breaks";
import { useToast } from "@/lib/toast";
import { Outsider } from "../activity/ActivityParts";
import { AppRecord } from "../Record";
import { ScheduleChip } from "./ScheduleChip";
import "../app-tools.css";

/**
 * One time an app's code runs by itself (ADR 0406 §2, §10), for the app's owner and whoever manages the workspace's apps:
 * how often, its switch, and the times it ran. `app`: its handle or its id.
 */
export function AppSchedulePage({ app, schedule }: { app: string; schedule: string }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const { data: line, error, refetch } = useWorkspaceAppSchedule(org.id, app, schedule);
  usePageTitle([schedule, line?.app.name]);
  return (
    <div className="page page--list">
      <Link
        to="/org/$orgId/app-manage/$app"
        params={{ orgId: org.id, app: line?.app.handle ?? app }}
        search={{ tab: "activity" }}
        className="ac-back"
      >
        <Icon name="chevronLeft" />
        {line?.app.name ?? t("workspaceApps.manage.tabs.activity")}
      </Link>
      {line ? (
        <Schedule line={line} />
      ) : (
        <>
          <PageHeader title={softBreaks(schedule, "._-")} />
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

function Schedule({ line }: { line: WorkspaceAppSchedule }) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const { app, schedule, standing } = line;
  const { mutate, isPending } = useChangeSchedule(org.id, app.handle, schedule);
  const list = useWorkspaceAppFirings(org.id, app.handle, schedule);
  const firings = list.data?.pages.flatMap((page) => page.firings);
  const stands = scheduleStands(t, i18n.language, line);
  const facts = scheduleFacts(t, i18n.language, line);
  const toggle = scheduleSwitch(line);
  const change = (act: WorkspaceAppScheduleAct) =>
    mutate(act, {
      onSuccess: () => toast.show(scheduleChanged(t, act, schedule)),
      onError: (error) => toast.show(errorText(t, error), "error"),
    });
  return (
    <>
      <PageHeader
        title={softBreaks(schedule, "._-")}
        count={<ScheduleChip stands={scheduleState(t, line)} />}
        meta={t("workspaceApps.schedules.of", { app: app.name })}
      />
      {stands && (
        <Notice
          icon={standing.state === "archived" ? "archiveBox" : stands.resumes ? "pause" : "info"}
          action={
            stands.resumes && (
              <Button size="sm" loading={isPending} onClick={() => change("resume")}>
                {t("workspaceApps.act.resume")}
              </Button>
            )
          }
        >
          {stands.text}
        </Notice>
      )}
      {firingErrorsLeftOut(line, firings) && <Outsider app={app.id} />}
      <div className="app-tools">
        {facts.length > 0 && (
          <Section title={t("workspaceApps.schedules.times")}>
            <Card>
              <SettingRows>
                {facts.map(({ key, title, value }) => (
                  <SettingRow key={key} title={title} status={value} />
                ))}
                {toggle && (
                  <SettingRow
                    title={t("workspaceApps.schedules.switch")}
                    hint={toggle.on ? t("workspaceApps.schedules.switchHint") : undefined}
                  >
                    <Switch checked={toggle.on} disabled={isPending} onCheckedChange={() => change(toggle.act)} />
                  </SettingRow>
                )}
              </SettingRows>
            </Card>
          </Section>
        )}
        <AppRecord
          title={t("workspaceApps.schedules.ran.title")}
          rows={firings?.map((firing) => {
            const { started, ...row } = firingRow(t, i18n.language, firing);
            return { ...row, more: started && <Started app={app.handle} started={started} /> };
          })}
          list={list}
          none={t("workspaceApps.schedules.never")}
          older={t("workspaceApps.schedules.ran.older")}
        />
      </div>
    </>
  );
}

/** The executions one time it ran started: how many, and a way to the first few. */
function Started({ app, started }: { app: string; started: NonNullable<ReturnType<typeof firingRow>["started"]> }) {
  const { org } = useOrg();
  return (
    <span className="app-record__quiet">
      {started.text}
      {started.first.map(({ id, title }, i) => (
        <Fragment key={id}>
          {i === 0 ? " " : " · "}
          <Link
            to="/org/$orgId/app-manage/$app/executions/$execution"
            params={{ orgId: org.id, app, execution: id }}
            className="ac-link"
          >
            {softBreaks(title, "._-")}
          </Link>
        </Fragment>
      ))}
    </span>
  );
}
