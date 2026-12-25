import {
  useManagedApps,
  useWorkspaceAppExecution,
  useWorkspaceAppSockets,
  useWorkspaceAppStep,
  useWorkspaceAppSteps,
  type WorkspaceAppExecution,
  type WorkspaceAppStep,
} from "@agenteschat/client";
import { isGone } from "@agenteschat/client/lib/errors";
import {
  agentWorkRows,
  executionActs,
  executionFacts,
  executionStateText,
  executionTitle,
  haltedNotice,
  logText,
  outsideRows,
  stepLimits,
  stepRow,
  type TryRow,
  tryRows,
} from "@agenteschat/client/lib/workspace-app-activity";
import { visitsShown } from "@agenteschat/client/lib/workspace-app-browsers";
import { workspaceAppColor } from "@agenteschat/client/lib/workspace-app-cards";
import { heldLine } from "@agenteschat/client/lib/workspace-app-hand-offs";
import { managedAppNamed } from "@agenteschat/client/lib/workspace-app-manage";
import { appActs, appStandingLine } from "@agenteschat/client/lib/workspace-app-states";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { useOrg } from "@/providers/org";
import {
  AppMark,
  Button,
  EmptyState,
  GroupedFooter,
  GroupedHeader,
  GroupedList,
  GroupedRow,
  Notice,
  ROW_TILE,
  Segmented,
  SkeletonList,
  Text,
} from "@/ui";
import { router } from "@/ui/navigation";
import { SPACE } from "@/ui/rhythm";
import { appExecutionHref, appPageHref, appTestHref, appWatchHref } from "../links/logic";
import { Gap, SettingsPage } from "../settings/parts";
import { LoadFailed } from "../shared/FirstUse";
import { useOrgId } from "../shared/hooks";
import { taskScreenHref } from "../task-manager/rows";
import { AppText, DecisionButtons, Failure, OutsideCalls, Outsider, stateTone } from "./ActivityParts";
import { SeeAll } from "./AppReach";
import { useAppActs } from "./AppState";
import { NotReached } from "./AppTestRuns";
import { Connections } from "./Connections";

const TONES = { success: "ok", danger: "danger", warning: "amber", neutral: "ink" } as const;

/**
 * One execution of an app (ADR 0405 §11), as the web's page: how it stands, why it Halted, what started it, and a row for
 * each of its Steps, which opens a screen of its own. What may be decided is docked under the thumb.
 */
export function AppExecutionScreen({ app, id }: { app: string; id: string }) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const { data: execution, error, refetch } = useWorkspaceAppExecution(orgId, app, id);
  const [notDone, setNotDone] = useState(false);
  const steps = useWorkspaceAppSteps(orgId, app, id, { notDone, live: execution?.endedAt === null });
  const acts = execution ? executionActs(t, execution) : [];
  return (
    <SettingsPage
      title={t("workspaceApps.activity.execution.one")}
      onRefresh={() => Promise.all([refetch(), steps.refetch()])}
      bottom={acts.length > 0 ? <DecisionButtons app={app} acts={acts} count={1} /> : undefined}
    >
      {execution ? (
        <>
          <Head execution={execution} />
          <Steps execution={execution} list={steps} notDone={notDone} onNotDone={setNotDone} />
        </>
      ) : isGone(error) ? (
        <EmptyState size="inline" title={t("workspaceApps.activity.execution.gone")} />
      ) : error ? (
        <LoadFailed onRetry={() => void refetch()} />
      ) : (
        <SkeletonList rows={6} />
      )}
    </SettingsPage>
  );
}

function Head({ execution }: { execution: WorkspaceAppExecution }) {
  const { t, i18n } = useTranslation();
  const {
    app,
    state,
    version,
    readsAll,
    link,
    input,
    result,
    log,
    isTest,
    notReached,
    browsers = [],
    watch,
  } = execution;
  const halted = haltedNotice(t, i18n.language, execution);
  const said = (key: "input" | "result" | "log") => t(`workspaceApps.activity.execution.${key}`);
  const texts = [
    ...(input ? [{ key: "input", title: said("input"), json: true, ...input }] : []),
    ...(result ? [{ key: "result", title: said("result"), json: true, ...result }] : []),
    ...(log && log.lines.length > 0
      ? [{ key: "log", title: said("log"), json: false, text: logText(i18n.language, log), cut: log.cut }]
      : []),
  ];
  return (
    <>
      <Stopped execution={execution} />
      <Gap />
      <GroupedList>
        <GroupedRow
          leading={<AppMark color={workspaceAppColor(app.id)} name={app.name} size={ROW_TILE} />}
          label={executionTitle(execution)}
          labelLines={0}
          sub={t("workspaceApps.activity.execution.of", { app: app.name })}
          subLines={0}
          {...(isTest ? { belowText: t("workspaceApps.test.title", { version }) } : {})}
          value={executionStateText(t, state)}
          valueTone={stateTone(state)}
          wholeValue
        />
      </GroupedList>
      {halted ? (
        <>
          <GroupedFooter>{`${halted.why}. ${halted.line}`}</GroupedFooter>
          {halted.failure ? (
            <>
              <Gap />
              <Failure failure={halted.failure} />
            </>
          ) : null}
        </>
      ) : null}
      {readsAll ? null : <Outsider app={app.id} />}
      {isTest && notReached ? <NotReached rows={notReached} app={app} version={version} /> : null}
      <Gap />
      <GroupedList>
        {executionFacts(t, i18n.language, execution).map(({ key, title, value, execution: other }) => (
          <GroupedRow
            key={key}
            label={title}
            value={value}
            wholeValue
            {...(other ? { chevron: true, onPress: () => router.push(appExecutionHref(app.handle, other)) } : {})}
          />
        ))}
        {link ? (
          <GroupedRow
            label={t("workspaceApps.activity.execution.link")}
            value={link}
            wholeValue
            chevron
            onPress={() => router.push(isTest ? appTestHref(app.handle, version, link) : appPageHref(app.handle, link))}
          />
        ) : null}
      </GroupedList>
      {browsers.length > 0 ? (
        <>
          <GroupedHeader>{t("browser.title")}</GroupedHeader>
          <GroupedList>
            {browsers.map((one) => {
              const line = heldLine(t, i18n.language, one);
              const see = t("browser.card.watch");
              return (
                <GroupedRow
                  key={one.id}
                  label={one.computer}
                  labelLines={0}
                  {...(line ? { sub: line, subLines: 0 } : {})}
                  {...(watch
                    ? {
                        action: {
                          label: see,
                          said: `${see}: ${one.computer}`,
                          onPress: () => router.push(appWatchHref(app.handle, execution.id, one.id)),
                        },
                      }
                    : {})}
                />
              );
            })}
          </GroupedList>
        </>
      ) : null}
      {texts.map(({ key, title, ...text }) => (
        <View key={key}>
          <GroupedHeader>{title}</GroupedHeader>
          <AppText {...text} />
        </View>
      ))}
    </>
  );
}

/** Over what an app that doesn't act has in flight: why it doesn't, and the way back where the person has it. */
function Stopped({ execution: { app, endedAt } }: { execution: WorkspaceAppExecution }) {
  const { t, i18n } = useTranslation();
  const { orgId, org } = useOrg();
  const { act, isPending } = useAppActs();
  const apps = useManagedApps(orgId).data;
  const managed = apps && managedAppNamed(apps, app.id);
  const line =
    managed && endedAt === null && appStandingLine(t, managed, { workspace: org?.name ?? "", locale: i18n.language });
  if (!managed || !line) return null;
  return (
    <Notice
      icon={managed.standing.state === "archived" ? "archive" : "pause"}
      style={styles.top}
      {...(appActs(managed.standing).includes("resume")
        ? {
            action: {
              label: t("workspaceApps.act.resume"),
              loading: isPending,
              onPress: () => act(managed, "resume"),
            },
          }
        : {})}
    >
      <Text variant="footnote">{line}</Text>
    </Notice>
  );
}

/** A row for each Step, in the order it came to them. */
function Steps({
  execution,
  list,
  notDone,
  onNotDone,
}: {
  execution: WorkspaceAppExecution;
  list: ReturnType<typeof useWorkspaceAppSteps>;
  notDone: boolean;
  onNotDone: (notDone: boolean) => void;
}) {
  const { t, i18n } = useTranslation();
  const { app, id, detailed, steps } = execution;
  const rows = list.data?.pages.flatMap((page) => page.steps);
  if (!detailed) return <GroupedFooter>{t("workspaceApps.activity.execution.gone30")}</GroupedFooter>;
  return (
    <>
      <GroupedHeader>{t("workspaceApps.activity.step.title")}</GroupedHeader>
      {steps.notDone > 0 && steps.notDone < steps.count ? (
        <>
          <Segmented
            items={[
              { key: "all", label: t("workspaceApps.activity.step.all"), count: steps.count },
              { key: "notDone", label: t("workspaceApps.activity.step.notDone"), count: steps.notDone },
            ]}
            value={notDone ? "notDone" : "all"}
            onChange={(key) => onNotDone(key === "notDone")}
          />
          <Gap />
        </>
      ) : null}
      {!rows ? (
        list.error ? (
          <LoadFailed onRetry={() => void list.refetch()} />
        ) : (
          <SkeletonList rows={4} />
        )
      ) : rows.length === 0 ? (
        <EmptyState size="inline" title={t(`workspaceApps.activity.step.${notDone ? "noneLeft" : "none"}`)} />
      ) : (
        <GroupedList>
          {rows.map((step) => {
            const row = stepRow(t, i18n.language, step);
            return (
              <GroupedRow
                key={row.id}
                label={row.title}
                labelLines={0}
                value={row.state}
                valueTone={TONES[row.tone]}
                wholeValue
                {...(row.facts ? { sub: row.facts, subLines: 0 } : {})}
                chevron
                onPress={() => router.push(appExecutionHref(app.handle, id, row.id))}
              />
            );
          })}
        </GroupedList>
      )}
      {list.hasNextPage ? (
        <View style={styles.top}>
          <Button
            variant="secondary"
            wide
            label={t("workspaceApps.activity.step.more")}
            loading={list.isFetchingNextPage}
            onPress={() => void list.fetchNextPage()}
          />
        </View>
      ) : null}
    </>
  );
}

/** What one Step did, the web's right side on a screen of its own. */
export function AppStepScreen({ app, execution, id }: { app: string; execution: string; id: string }) {
  const { t, i18n } = useTranslation();
  const orgId = useOrgId();
  const { data: step, error, refetch } = useWorkspaceAppStep(orgId, app, execution, id);
  const sockets = useWorkspaceAppSockets(orgId, app, { step: id });
  return (
    <SettingsPage
      title={step ? stepRow(t, i18n.language, step).title : t("workspaceApps.activity.step.title")}
      onRefresh={() => Promise.all([refetch(), sockets.refetch()])}
    >
      {step ? (
        <StepDetail app={app} step={step} />
      ) : isGone(error) ? (
        <EmptyState size="inline" title={t("workspaceApps.activity.step.gone")} />
      ) : error ? (
        <LoadFailed onRetry={() => void refetch()} />
      ) : (
        <SkeletonList rows={4} />
      )}
    </SettingsPage>
  );
}

function StepDetail({ app, step }: { app: string; step: WorkspaceAppStep }) {
  const { t, i18n } = useTranslation();
  const row = stepRow(t, i18n.language, step);
  const limits = stepLimits(t, step);
  const calls = outsideRows(t, i18n.language, step);
  const work = agentWorkRows(t, step);
  const { result, waitsFor, outside, readsAll } = step;
  const answered = t("workspaceApps.activity.execution.result");
  return (
    <>
      {readsAll ? null : <Outsider app={app} />}
      <Gap />
      <GroupedList>
        <GroupedRow
          label={row.title}
          labelLines={0}
          value={row.state}
          valueTone={TONES[row.tone]}
          wholeValue
          {...(row.facts ? { sub: row.facts, subLines: 0 } : {})}
        />
        {waitsFor ? (
          <GroupedRow
            label={t("workspaceApps.activity.step.waitsFor")}
            labelLines={0}
            value={executionTitle(waitsFor)}
            wholeValue
            chevron
            onPress={() => router.push(appExecutionHref(app, waitsFor.id))}
          />
        ) : null}
      </GroupedList>
      {limits ? <GroupedFooter>{limits}</GroupedFooter> : null}
      {result ? (
        <>
          <GroupedHeader>{answered}</GroupedHeader>
          <AppText {...result} json />
        </>
      ) : null}
      {work.length > 0 ? (
        <>
          <GroupedHeader>{t("workspaceApps.reach.groups.tool")}</GroupedHeader>
          <GroupedList>
            {work.map(({ id, title, state, task }) => (
              <GroupedRow
                key={id}
                label={title}
                labelLines={0}
                sub={state}
                subLines={0}
                {...(task ? { chevron: true, onPress: () => router.push(taskScreenHref(task)) } : {})}
              />
            ))}
          </GroupedList>
        </>
      ) : null}
      {tryRows(t, i18n.language, step).map((one) => (
        <Try key={one.key} one={one} reads={readsAll} />
      ))}
      {calls.length > 0 ? (
        <>
          <GroupedHeader>{t("workspaceApps.activity.step.outside")}</GroupedHeader>
          <OutsideCalls calls={calls} />
          {outside.more ? <GroupedFooter>{t("workspaceApps.activity.step.moreCalls")}</GroupedFooter> : null}
        </>
      ) : null}
      <Connections app={app} of={{ step: step.id }} />
    </>
  );
}

function Try({ one, reads }: { one: TryRow; reads: boolean }) {
  const { t, i18n } = useTranslation();
  const { title, when, took, state, tone, failure, log, changes, visits } = one;
  const [all, setAll] = useState(false);
  const done = visitsShown(visits, all);
  return (
    <>
      <GroupedHeader>{title}</GroupedHeader>
      <GroupedList>
        <GroupedRow
          label={when}
          value={state}
          valueTone={TONES[tone]}
          wholeValue
          {...(took ? { sub: took } : {})}
          {...(changes.length > 0
            ? { belowText: `${t("workspaceApps.activity.step.changed")}: ${changes.join(", ")}`, subLines: 0 }
            : {})}
        />
      </GroupedList>
      {failure ? (
        <>
          <Gap />
          <Failure failure={failure} />
        </>
      ) : null}
      {visits.length > 0 ? (
        <>
          <GroupedHeader>{`${title}: ${t("browser.title")}`}</GroupedHeader>
          <GroupedList>
            {done.shown.map(({ key, title: command, took, failed }) => (
              <GroupedRow
                key={key}
                label={command}
                labelLines={0}
                value={took}
                wholeValue
                {...(failed ? { sub: failed, subLines: 0, subTone: "amber" as const } : {})}
              />
            ))}
          </GroupedList>
          {done.folds && !all ? <SeeAll count={visits.length} onPress={() => setAll(true)} /> : null}
        </>
      ) : null}
      {log && log.lines.length > 0 ? (
        <>
          <Gap />
          <AppText text={logText(i18n.language, log)} cut={log.cut} />
        </>
      ) : reads && tone !== "neutral" ? (
        <GroupedFooter>{t("workspaceApps.activity.step.noLog")}</GroupedFooter>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({ top: { marginTop: SPACE[3] } });
