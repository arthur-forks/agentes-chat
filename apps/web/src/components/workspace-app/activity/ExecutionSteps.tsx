import {
  useWorkspaceAppStep,
  useWorkspaceAppSteps,
  type WorkspaceAppExecution,
  type WorkspaceAppStep,
  type WorkspaceAppStepLine,
} from "@agenteschat/client";
import { isGone } from "@agenteschat/client/lib/errors";
import {
  agentWorkRows,
  executionTitle,
  logText,
  outsideRows,
  pickedStep,
  stepLimits,
  stepRow,
  type TryRow,
  tryRows,
} from "@agenteschat/client/lib/workspace-app-activity";
import { visitsShown } from "@agenteschat/client/lib/workspace-app-browsers";
import {
  Button,
  Card,
  EmptyState,
  Icon,
  type IconProps,
  List,
  Section,
  Segmented,
  SettingNote,
  SettingRow,
  SettingRows,
} from "@agenteschat/ui";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ErrorState, LoadingList } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { Connections } from "../Connections";
import { SeeAll } from "../manage/SeeAll";
import { AppText, Failure, named } from "./ActivityParts";

/** How a Step stands. Each has a sign, so their names stand under each other. */
const SIGNS = {
  running: { name: "play", tone: "muted" },
  queued: { name: "waiting", tone: "muted" },
  again: { name: "alert", tone: "warn" },
  sleeping: { name: "clock", tone: "muted" },
  waiting: { name: "waiting", tone: "muted" },
  done: { name: "check", tone: "ok" },
  failed: { name: "alert", tone: "danger" },
  left: { name: "close", tone: "muted" },
} as const satisfies Record<WorkspaceAppStepLine["state"], Pick<IconProps, "name" | "tone">>;
const TRIES = { success: SIGNS.done, danger: SIGNS.failed, neutral: SIGNS.left } as const;

/**
 * An execution's Steps in the order it came to them, and beside them what the picked one did. Where the two don't fit side
 * by side, one or the other: a Step's address (`?step=`) shows it alone, with a way back.
 */
export function ExecutionSteps({
  execution,
  picked,
}: {
  execution: WorkspaceAppExecution;
  picked: string | undefined;
}) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const { app, id, steps, halted, endedAt } = execution;
  const [notDone, setNotDone] = useState(false);
  const list = useWorkspaceAppSteps(org.id, app.handle, id, { notDone, live: endedAt === null });
  const rows = list.data?.pages.flatMap((page) => page.steps);
  const shown = picked ?? (rows && pickedStep(rows, halted?.stepId));
  const at = {
    to: "/org/$orgId/app-manage/$app/executions/$execution",
    params: { orgId: org.id, app: app.handle, execution: id },
    resetScroll: false,
  } as const;
  const title = t("workspaceApps.activity.step.title");
  return (
    <Section title={title}>
      <div className="app-act__pair" data-picked={picked ? "" : undefined}>
        <div className="app-act__side">
          {steps.notDone > 0 && steps.notDone < steps.count && (
            <Segmented
              size="sm"
              label={t("workspaceApps.activity.step.filter")}
              value={notDone ? "notDone" : "all"}
              onValueChange={(value) => setNotDone(value === "notDone")}
              options={[
                { value: "all", label: t("workspaceApps.activity.step.all"), hint: steps.count },
                { value: "notDone", label: t("workspaceApps.activity.step.notDone"), hint: steps.notDone },
              ]}
            />
          )}
          {!rows ? (
            list.error ? (
              <ErrorState error={list.error} onRetry={() => void list.refetch()} />
            ) : (
              <LoadingList count={4} avatar={false} />
            )
          ) : rows.length === 0 ? (
            <EmptyState size="inline" title={t(`workspaceApps.activity.step.${notDone ? "noneLeft" : "none"}`)} />
          ) : (
            <List className="app-act__steps">
              {rows.map((step) => {
                const row = stepRow(t, i18n.language, step);
                return (
                  <Link
                    key={row.id}
                    {...at}
                    search={{ step: row.id }}
                    className="ac-list__row app-act__step"
                    aria-current={row.id === shown ? "true" : undefined}
                  >
                    <b className="ac-iconline app-act__name">
                      <Icon {...SIGNS[step.state]} size={16} />
                      <span>{named(row.title)}</span>
                    </b>
                    <span className="app-ver__quiet">{[row.state, row.facts].filter(Boolean).join(" · ")}</span>
                  </Link>
                );
              })}
            </List>
          )}
          {list.hasNextPage && (
            <Button
              className="app-ver__more"
              loading={list.isFetchingNextPage}
              onClick={() => void list.fetchNextPage()}
            >
              {t("workspaceApps.activity.step.more")}
            </Button>
          )}
        </div>
        <div className="app-act__side">
          {picked && (
            <Link {...at} search={{}} className="ac-back app-act__back">
              <Icon name="chevronLeft" />
              {title}
            </Link>
          )}
          {shown && <Step key={shown} app={app.handle} execution={id} id={shown} />}
        </div>
      </div>
    </Section>
  );
}

function Step({ app, execution, id }: { app: string; execution: string; id: string }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const { data: step, error, refetch } = useWorkspaceAppStep(org.id, app, execution, id);
  if (step) return <StepDetail app={app} step={step} />;
  return !error ? (
    <LoadingList count={3} avatar={false} />
  ) : isGone(error) ? (
    <EmptyState size="panel" title={t("workspaceApps.activity.step.gone")} />
  ) : (
    <ErrorState error={error} onRetry={() => void refetch()} />
  );
}

/** What a Step did: how it stands, what it answered, every try of it with what failed and what it logged, its outside calls. */
function StepDetail({ app, step }: { app: string; step: WorkspaceAppStep }) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const row = stepRow(t, i18n.language, step);
  const limits = stepLimits(t, step);
  const tries = tryRows(t, i18n.language, step);
  const calls = outsideRows(t, i18n.language, step);
  const work = agentWorkRows(t, step);
  const { result, waitsFor, outside } = step;
  return (
    <>
      <div>
        <h3 className="ac-iconline app-act__name">
          <Icon {...SIGNS[step.state]} size={16} />
          <span>{named(row.title)}</span>
        </h3>
        <span className="app-ver__quiet">{[row.state, row.facts].filter(Boolean).join(" · ")}</span>
        {limits && <span className="app-ver__quiet">{limits}</span>}
      </div>
      {(waitsFor || result) && (
        <Card>
          <SettingRows>
            {waitsFor && (
              <SettingRow
                title={t("workspaceApps.activity.step.waitsFor")}
                sub={
                  <Link
                    to="/org/$orgId/app-manage/$app/executions/$execution"
                    params={{ orgId: org.id, app, execution: waitsFor.id }}
                    className="ac-link"
                  >
                    {named(executionTitle(waitsFor))}
                  </Link>
                }
              />
            )}
            {result && (
              <SettingRow
                title={t("workspaceApps.activity.execution.result")}
                under={<AppText {...result} json label={t("workspaceApps.activity.execution.result")} />}
              />
            )}
          </SettingRows>
        </Card>
      )}
      {work.length > 0 && (
        <Section title={t("workspaceApps.reach.groups.tool")}>
          <Card>
            <SettingRows>
              {work.map(({ id, title, state, task }) => (
                <SettingRow
                  key={id}
                  title={title}
                  sub={
                    <>
                      {state}
                      {task && (
                        <>
                          {" · "}
                          <Link
                            to="/org/$orgId/task-manager"
                            params={{ orgId: org.id }}
                            search={{ task }}
                            className="ac-link"
                          >
                            {t("taskManager.actions.openManager")}
                          </Link>
                        </>
                      )}
                    </>
                  }
                />
              ))}
            </SettingRows>
          </Card>
        </Section>
      )}
      {tries.length > 0 && (
        <Section title={t("workspaceApps.activity.step.tried")}>
          <ol className="app-act__tries">
            {tries.map((one) => (
              <Try key={one.key} one={one} reads={step.readsAll} />
            ))}
          </ol>
        </Section>
      )}
      {calls.length > 0 && (
        <Section title={t("workspaceApps.activity.step.outside")}>
          <Card>
            <SettingRows>
              {calls.map(({ key, host, line, failed }) => (
                <SettingRow
                  key={key}
                  title={named(host)}
                  sub={line}
                  lead={failed ? <Icon name="alert" size={16} tone="danger" /> : undefined}
                />
              ))}
            </SettingRows>
          </Card>
          {outside.more && (
            <SettingNote icon="info" quiet>
              {t("workspaceApps.activity.step.moreCalls")}
            </SettingNote>
          )}
        </Section>
      )}
      <Connections app={app} of={{ step: step.id }} />
    </>
  );
}

function Try({ one, reads }: { one: TryRow; reads: boolean }) {
  const { t, i18n } = useTranslation();
  const { title, when, at, took, state, tone, failure, log, changes, visits, going } = one;
  const [all, setAll] = useState(false);
  const done = visitsShown(visits, all);
  const label = `${title}: ${t("workspaceApps.activity.execution.log")}`;
  return (
    <li className="app-act__try">
      <span>
        <b className="ac-iconline app-act__name">
          <Icon {...(going ? SIGNS.running : TRIES[tone])} size={16} />
          <span>{`${title}: ${state}`}</span>
        </b>
        <span className="app-ver__quiet" title={at}>
          {[when, took].filter(Boolean).join(" · ")}
        </span>
      </span>
      {failure && <Failure failure={failure} />}
      {changes.length > 0 && (
        <span className="app-ver__quiet">
          {`${t("workspaceApps.activity.step.changed")}: `}
          {changes.join(", ")}
        </span>
      )}
      {visits.length > 0 && (
        <Card aria-label={`${title}: ${t("browser.title")}`} role="group">
          <SettingRows>
            {done.shown.map(({ key, title: command, took, failed }) => (
              <SettingRow
                key={key}
                title={named(command)}
                value={took}
                sub={failed ?? undefined}
                lead={failed ? <Icon name="alert" size={16} tone="danger" /> : undefined}
              />
            ))}
          </SettingRows>
          {done.folds && <SeeAll count={visits.length} all={all} onChange={setAll} />}
        </Card>
      )}
      {log && log.lines.length > 0 ? (
        <AppText text={logText(i18n.language, log)} cut={log.cut} label={label} />
      ) : (
        reads && tone !== "neutral" && <span className="app-ver__quiet">{t("workspaceApps.activity.step.noLog")}</span>
      )}
    </li>
  );
}
