import {
  useDecideAccountChanges,
  useResumeAppMessages,
  useWorkspaceAppActivity,
  useWorkspaceAppAudit,
  useWorkspaceAppSockets,
  type WorkspaceAppActivity,
} from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { whenAt } from "@agenteschat/client/lib/format";
import { type NeedRow, needRow, stateCounts } from "@agenteschat/client/lib/workspace-app-activity";
import { listenerRow } from "@agenteschat/client/lib/workspace-app-listeners";
import { folded } from "@agenteschat/client/lib/workspace-app-manage";
import { scheduleRow } from "@agenteschat/client/lib/workspace-app-schedules";
import { appConnections } from "@agenteschat/client/lib/workspace-app-sockets";
import { Button, Chip, CountChip, EmptyState, List, Section, Segmented, SettingNote } from "@agenteschat/ui";
import { Link, useNavigate } from "@tanstack/react-router";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { AuditLog } from "@/components/Audit";
import { ErrorState, LoadingList } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { softBreaks } from "@/lib/soft-breaks";
import { useToast } from "@/lib/toast";
import { Connections } from "../Connections";
import { ListenerChip } from "../listeners/ListenerChip";
import { SeeAll } from "../manage/SeeAll";
import { TakeBack } from "../manage/TakeBack";
import { ScheduleChip } from "../schedules/ScheduleChip";
import { TestActivity } from "../tests/TestActivity";
import { ExecutionRow, named, Outsider } from "./ActivityParts";
import "../app-tools.css";

/**
 * What an app does and did (ADR 0405 §11, ADR 0406 §10, ADR 0407 §10): how many executions are in each state, what waits
 * for a person, the newest executions, what keeps running, and what starts its code by itself: its schedules and its
 * webhooks. What each kind of work that is written later has to say gets its section here, and what of it waits for a person its row in "Needs a person" (`activity/needs.ts` in the engine).
 * `tests`: of its Versions' tests, which are never listed nor counted among the rest (ADR 0412 §10).
 */
export function ActivityTab({ app, tests }: { app: string; tests: boolean }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const navigate = useNavigate();
  return (
    <div className="app-tools">
      <Segmented
        label={t("workspaceApps.test.runs.switch")}
        value={tests ? "tests" : "live"}
        onValueChange={(of) =>
          void navigate({
            to: "/org/$orgId/app-manage/$app",
            params: { orgId: org.id, app },
            search: { tab: "activity", ...(of === "tests" ? { of } : {}) },
            replace: true,
            resetScroll: false,
          })
        }
        options={[
          { value: "live", label: t("workspaceApps.test.runs.live") },
          { value: "tests", label: t("workspaceApps.test.runs.title") },
        ]}
      />
      {tests ? <TestActivity app={app} /> : <LiveActivity app={app} />}
    </div>
  );
}

function LiveActivity({ app }: { app: string }) {
  const { org } = useOrg();
  const { data, error, refetch } = useWorkspaceAppActivity(org.id, app);
  if (!data) return error ? <ErrorState error={error} onRetry={() => void refetch()} /> : <LoadingList count={6} />;
  return (
    <div className="app-tools">
      {!data.readsAll && <Outsider app={data.app.id} />}
      <Activity activity={data} />
      <Audit app={app} />
    </div>
  );
}

/**
 * Its own entries of the workspace's audit log (ADR 0414 §12): what was changed of it, and what it did by itself. The
 * first is that it was made, so only an app older than that entry has none.
 */
function Audit({ app }: { app: string }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const audit = useWorkspaceAppAudit(org.id, app);
  if (audit.data?.pages[0]?.rows.length === 0) return null;
  return (
    <Section title={t("settings.section.audit")}>
      <AuditLog audit={audit} loadingRows={3} empty={null} />
    </Section>
  );
}

function Activity({ activity }: { activity: WorkspaceAppActivity }) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const { app, counts, needs, newest, listeners = [], schedules = [], webhooks } = activity;
  const states = stateCounts(t, i18n.language, counts).filter(({ count }) => count > 0);
  const { open, closed } = appConnections(useWorkspaceAppSockets(org.id, app.handle).data?.pages);
  const quiet = [listeners, schedules, webhooks, open, closed].every((some) => some.length === 0);
  if (states.length === 0 && needs.count === 0 && quiet)
    return <EmptyState size="inline" title={t("workspaceApps.activity.none")} />;
  const title = t("workspaceApps.activity.needs.title");
  const list = { to: "/org/$orgId/app-manage/$app/executions", params: { orgId: org.id, app: app.handle } } as const;
  return (
    <>
      {states.length > 0 && (
        <ul className="app-act__counts">
          {states.map(({ state, label, text }) => (
            <li key={state}>
              <Button size="sm" asChild>
                <Link {...list} search={{ state }}>
                  {label}
                  <CountChip size="sm">{text}</CountChip>
                </Link>
              </Button>
            </li>
          ))}
        </ul>
      )}
      <Section
        title={title}
        info={{ name: t("common.about", { label: title }), text: t("workspaceApps.activity.needs.hint") }}
      >
        {needs.rows.length === 0 ? (
          <EmptyState size="inline" title={t("workspaceApps.activity.needs.none")} />
        ) : (
          <List role="list">
            {needs.rows.map((need) => {
              const row = needRow(t, i18n.language, need);
              return <Need key={row.key} app={app.handle} row={row} />;
            })}
          </List>
        )}
        {needs.count > needs.rows.length && (
          <SettingNote icon="info" quiet>
            {t("workspaceApps.activity.needs.more")}
          </SettingNote>
        )}
      </Section>
      {states.length > 0 && (
        <Section title={t("workspaceApps.activity.executions")}>
          <List role="list">
            {newest.map((line) => (
              <ExecutionRow key={line.id} app={app} line={line} />
            ))}
          </List>
          <Button variant="link" className="app-act__more" asChild>
            <Link {...list}>{t("workspaceApps.activity.all")}</Link>
          </Button>
        </Section>
      )}
      <Listeners app={app.handle} listeners={listeners} />
      <Connections app={app.handle} />
      {(schedules.length > 0 || webhooks.length > 0) && (
        <Section title={t("workspaceApps.activity.startsItself")}>
          <List role="list">
            {schedules.map((one) => {
              const { schedule, state, timing, line } = scheduleRow(t, i18n.language, one);
              return (
                <Row
                  key={`schedule ${schedule}`}
                  name={
                    <Link
                      to="/org/$orgId/app-manage/$app/schedules/$schedule"
                      params={{ orgId: org.id, app: app.handle, schedule }}
                      className="app-listed__name"
                    >
                      {named(schedule)}
                    </Link>
                  }
                  chip={<ScheduleChip stands={state} />}
                  why={timing}
                  quiet={line}
                />
              );
            })}
            {webhooks.map(({ webhook, approvedAt, pausedAt, lastCallAt }) => (
              <Row
                key={`webhook ${webhook}`}
                name={
                  <Link
                    to="/org/$orgId/app-manage/$app/webhooks/$webhook"
                    params={{ orgId: org.id, app: app.handle, webhook }}
                    className="app-listed__name"
                  >
                    {named(webhook)}
                  </Link>
                }
                chip={approvedAt && pausedAt && <Chip icon="pause">{t("workspaceApps.webhooks.paused")}</Chip>}
                why={approvedAt ? undefined : t("workspaceApps.webhooks.gone")}
                quiet={
                  lastCallAt
                    ? t("workspaceApps.activity.lastCall", { when: whenAt(t, i18n.language, lastCallAt) })
                    : t("workspaceApps.activity.noCall")
                }
              />
            ))}
          </List>
        </Section>
      )}
    </>
  );
}

/** What it keeps running, what needs a look first. */
function Listeners({ app, listeners }: { app: string; listeners: NonNullable<WorkspaceAppActivity["listeners"]> }) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const [all, setAll] = useState(false);
  if (listeners.length === 0) return null;
  const { shown, folds } = folded(listeners, all);
  const label = t("workspaceApps.listeners.title");
  return (
    <Section title={label} info={{ name: t("common.about", { label }), text: t("workspaceApps.listeners.hint") }}>
      <List role="list">
        {shown.map((one) => {
          const { id, title, state, why, facts } = listenerRow(t, i18n.language, one);
          return (
            <Row
              key={id}
              name={
                <Link
                  to="/org/$orgId/app-manage/$app/listeners/$listener"
                  params={{ orgId: org.id, app, listener: id }}
                  className="app-listed__name"
                >
                  {named(title)}
                </Link>
              }
              chip={<ListenerChip state={state} />}
              why={why ?? undefined}
              quiet={facts}
            />
          );
        })}
      </List>
      {folds && <SeeAll count={listeners.length} all={all} onChange={setAll} />}
    </Section>
  );
}

function Need({ app, row }: { app: string; row: NeedRow }) {
  const { org } = useOrg();
  const { title, why, line, opens } = row;
  const at = { orgId: org.id, app };
  // It has no page: what is said of it is said here.
  if ("changes" in opens)
    return (
      <Row
        name={named(title)}
        why={why.join(" · ")}
        quiet={line}
        act={<DecideChanges app={app} account={opens.changes} />}
      />
    );
  if ("again" in opens)
    return (
      <Row
        name={title}
        why={why.join(" · ")}
        quiet={line}
        act={<TellAgain app={app} title={title} label={opens.again} />}
      />
    );
  const link = { className: "app-listed__name", children: named(title) };
  return (
    <Row
      name={
        "webhook" in opens ? (
          <Link
            to="/org/$orgId/app-manage/$app/webhooks/$webhook"
            params={{ ...at, webhook: opens.webhook }}
            {...link}
          />
        ) : "schedule" in opens ? (
          <Link
            to="/org/$orgId/app-manage/$app/schedules/$schedule"
            params={{ ...at, schedule: opens.schedule }}
            {...link}
          />
        ) : "listener" in opens ? (
          <Link
            to="/org/$orgId/app-manage/$app/listeners/$listener"
            params={{ ...at, listener: opens.listener }}
            {...link}
          />
        ) : "execution" in opens ? (
          <Link
            to="/org/$orgId/app-manage/$app/executions/$execution"
            params={{ ...at, execution: opens.execution }}
            {...link}
          />
        ) : (
          <Link
            to="/org/$orgId/app-manage/$app/executions"
            params={at}
            search={{ ...opens.on, step: opens.on.step ?? undefined }}
            {...link}
          />
        )
      }
      why={why.join(" · ")}
      quiet={line}
    />
  );
}

/** Has its code told again: of messages, from the first it didn't hear, and of the places it lost (ADR 0406 §7, ADR 0409 §13). */
function TellAgain({ app, title, label }: { app: string; title: string; label: string }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const { mutate, isPending } = useResumeAppMessages(org.id, app);
  return (
    <Button
      size="sm"
      aria-label={`${label}: ${title}`}
      loading={isPending}
      className="app-ver__more"
      onClick={() => mutate(undefined, { onError: (error) => toast.show(errorText(t, error), "error") })}
    >
      {label}
    </Button>
  );
}

/** Has the app told again what became of an account, such as that it was disconnected, or lets go of it (ADR 0408 §8). */
function DecideChanges({ app, account }: { app: string; account: string }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const [asks, setAsks] = useState(false);
  const { mutate, isPending, variables } = useDecideAccountChanges(org.id, app, account);
  const failed = (error: unknown) => toast.show(errorText(t, error), "error");
  const words = (act: "retry" | "discard") => t(`workspaceApps.webhooks.waits.${act}`);
  return (
    <div className="ac-acts app-ver__more">
      <Button
        size="sm"
        aria-label={`${words("retry")}: ${account}`}
        loading={isPending && variables === "retry"}
        disabled={isPending}
        onClick={() => mutate("retry", { onError: failed })}
      >
        {words("retry")}
      </Button>
      <Button
        size="sm"
        aria-label={`${words("discard")}: ${account}`}
        disabled={isPending}
        onClick={() => setAsks(true)}
      >
        {words("discard")}
      </Button>
      {asks && (
        <TakeBack
          title={softBreaks(t("workspaceApps.activity.needs.askingChanges", { account }), "._")}
          line={t("workspaceApps.activity.needs.askingChangesLine")}
          action={words("discard")}
          pending={isPending}
          onConfirm={() => mutate("discard", { onSuccess: () => setAsks(false), onError: failed })}
          onClose={() => setAsks(false)}
        />
      )}
    </div>
  );
}

function Row({
  name,
  chip,
  why,
  quiet,
  act,
}: {
  name: ReactNode;
  chip?: ReactNode;
  why?: string;
  quiet: string;
  act?: ReactNode;
}) {
  return (
    <li className="ac-list__row app-listed app-ver__row">
      <span className="app-ver__name">
        {name}
        {chip}
      </span>
      {why && <span className="app-ver__message">{why}</span>}
      <span className="app-ver__quiet">{quiet}</span>
      {act}
    </li>
  );
}
