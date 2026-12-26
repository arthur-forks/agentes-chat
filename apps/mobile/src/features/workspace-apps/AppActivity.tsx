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
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  EmptyState,
  GroupedFooter,
  GroupedHeader,
  GroupedList,
  GroupedRow,
  Segmented,
  SkeletonList,
  useToast,
} from "@/ui";
import { router } from "@/ui/navigation";
import { appExecutionHref, appExecutionsHref, appListenerHref, appScheduleHref, appWebhookHref } from "../links/logic";
import { AuditRowView } from "../settings/AuditScreen";
import { confirmAction, Gap } from "../settings/parts";
import { LoadFailed } from "../shared/FirstUse";
import { useOrgId } from "../shared/hooks";
import { Away, ExecutionRow, Outsider } from "./ActivityParts";
import { listenerTone } from "./AppListener";
import { SeeAll } from "./AppReach";
import { TestActivity } from "./AppTestRuns";
import { Connections } from "./Connections";

/** The app's own activity or, apart from it, that of its Versions' tests (ADR 0412 §10). `tests`: it opens on these. */
export function AppActivity({ app, tests: first }: { app: string; tests: boolean }) {
  const { t } = useTranslation();
  const [tests, setTests] = useState(first);
  return (
    <>
      <Gap />
      <Segmented
        wide="fit"
        items={[
          { key: "live", label: t("workspaceApps.test.runs.live") },
          { key: "tests", label: t("workspaceApps.test.runs.title") },
        ]}
        value={tests ? "tests" : "live"}
        onChange={(key) => setTests(key === "tests")}
      />
      <Gap />
      {tests ? <TestActivity app={app} /> : <LiveActivity app={app} />}
    </>
  );
}

/**
 * What an app does and did (ADR 0405 §11), as the web's tab: what waits for a person first, how many executions are in each
 * state, the newest ones, what keeps running, and what starts its code by itself: its schedules and its webhooks.
 */
function LiveActivity({ app }: { app: string }) {
  const { t, i18n } = useTranslation();
  const orgId = useOrgId();
  const { data, isError, refetch } = useWorkspaceAppActivity(orgId, app);
  const { open, closed } = appConnections(useWorkspaceAppSockets(orgId, app).data?.pages);
  if (!data) return isError ? <LoadFailed onRetry={() => void refetch()} /> : <SkeletonList rows={5} />;
  const { counts, needs, newest, listeners = [], schedules = [], webhooks, readsAll } = data;
  const { handle } = data.app;
  const states = stateCounts(t, i18n.language, counts).filter(({ count }) => count > 0);
  const quiet = [listeners, schedules, webhooks, open, closed].every((some) => some.length === 0);
  const title = t("workspaceApps.activity.needs.title");
  return (
    <>
      <Away away={data.away} />
      {readsAll ? null : <Outsider app={data.app.id} />}
      {states.length === 0 && needs.count === 0 && quiet ? (
        <EmptyState size="inline" title={t("workspaceApps.activity.none")} />
      ) : (
        <>
          <GroupedHeader
            hint={{ name: t("common.about", { label: title }), text: t("workspaceApps.activity.needs.hint") }}
          >
            {title}
          </GroupedHeader>
          {needs.rows.length === 0 ? (
            <EmptyState size="inline" title={t("workspaceApps.activity.needs.none")} />
          ) : (
            <GroupedList>
              {needs.rows.map((need) => {
                const row = needRow(t, i18n.language, need);
                const { key, title, why, line, opens } = row;
                // It has no page: what is said of it is said here.
                if ("changes" in opens)
                  return (
                    <ChangesRow
                      key={key}
                      app={handle}
                      account={opens.changes}
                      title={title}
                      why={why.join(" · ")}
                      line={line}
                    />
                  );
                if ("again" in opens) return <TellAgainRow key={key} app={handle} row={row} label={opens.again} />;
                return (
                  <GroupedRow
                    key={key}
                    label={title}
                    labelLines={0}
                    sub={why.join(" · ")}
                    subLines={0}
                    belowText={line}
                    chevron
                    onPress={() =>
                      router.push(
                        "webhook" in opens
                          ? appWebhookHref(handle, opens.webhook)
                          : "schedule" in opens
                            ? appScheduleHref(handle, opens.schedule)
                            : "listener" in opens
                              ? appListenerHref(handle, opens.listener)
                              : "execution" in opens
                                ? appExecutionHref(handle, opens.execution)
                                : appExecutionsHref(handle, { on: opens.on }),
                      )
                    }
                  />
                );
              })}
            </GroupedList>
          )}
          {needs.count > needs.rows.length ? (
            <GroupedFooter>{t("workspaceApps.activity.needs.more")}</GroupedFooter>
          ) : null}
          {states.length > 0 ? (
            <>
              <GroupedHeader>{t("workspaceApps.activity.executions")}</GroupedHeader>
              <GroupedList>
                {states.map(({ state, label, text }) => (
                  <GroupedRow
                    key={state}
                    label={label}
                    value={text}
                    figure
                    chevron
                    onPress={() => router.push(appExecutionsHref(handle, { state }))}
                  />
                ))}
              </GroupedList>
              <Gap />
              <GroupedList>
                {newest.map((line) => (
                  <ExecutionRow key={line.id} app={data.app} line={line} />
                ))}
                <GroupedRow
                  label={t("workspaceApps.activity.all")}
                  accent
                  onPress={() => router.push(appExecutionsHref(handle))}
                />
              </GroupedList>
            </>
          ) : null}
          <Listeners app={handle} listeners={listeners} />
          <Connections app={app} />
          {schedules.length > 0 || webhooks.length > 0 ? (
            <>
              <GroupedHeader>{t("workspaceApps.activity.startsItself")}</GroupedHeader>
              <GroupedList>
                {schedules.map((one) => {
                  const { schedule, state, timing, line } = scheduleRow(t, i18n.language, one);
                  return (
                    <GroupedRow
                      key={`schedule ${schedule}`}
                      label={schedule}
                      labelLines={0}
                      {...(state
                        ? { value: state.text, ...(state.state === "paused" ? { valueTone: "amber" as const } : {}) }
                        : {})}
                      sub={`${timing}\n${line}`}
                      subLines={0}
                      chevron
                      onPress={() => router.push(appScheduleHref(handle, schedule))}
                    />
                  );
                })}
                {webhooks.map(({ webhook, approvedAt, pausedAt, lastCallAt }) => (
                  <GroupedRow
                    key={`webhook ${webhook}`}
                    label={webhook}
                    labelLines={0}
                    {...(approvedAt && pausedAt
                      ? { value: t("workspaceApps.webhooks.paused"), valueTone: "amber" as const }
                      : {})}
                    sub={[
                      approvedAt ? "" : t("workspaceApps.webhooks.gone"),
                      lastCallAt
                        ? t("workspaceApps.activity.lastCall", { when: whenAt(t, i18n.language, lastCallAt) })
                        : t("workspaceApps.activity.noCall"),
                    ]
                      .filter(Boolean)
                      .join("\n")}
                    subLines={0}
                    chevron
                    onPress={() => router.push(appWebhookHref(handle, webhook))}
                  />
                ))}
              </GroupedList>
            </>
          ) : null}
        </>
      )}
      <Audit app={app} />
    </>
  );
}

/**
 * Its own entries of the workspace's audit log (ADR 0414 §12): what was changed of it, and what it did by itself. The
 * first is that it was made, so only an app older than that entry has none.
 */
function Audit({ app }: { app: string }) {
  const { t, i18n } = useTranslation();
  const audit = useWorkspaceAppAudit(useOrgId(), app);
  const rows = audit.data?.pages.flatMap((page) => page.rows) ?? [];
  if (audit.data && rows.length === 0) return null;
  return (
    <>
      <GroupedHeader>{t("settings.section.audit")}</GroupedHeader>
      {audit.isPending ? <SkeletonList rows={3} /> : null}
      {audit.isError && !audit.data ? <LoadFailed onRetry={() => void audit.refetch()} /> : null}
      {rows.length > 0 ? (
        <GroupedList>
          {rows.map((row) => (
            <AuditRowView key={row.id} row={row} time={whenAt(t, i18n.language, row.at)} />
          ))}
          {audit.hasNextPage ? (
            <GroupedRow
              label={t("audit.loadMore")}
              accent
              disabled={audit.isFetchingNextPage}
              onPress={() => void audit.fetchNextPage()}
            />
          ) : null}
        </GroupedList>
      ) : null}
    </>
  );
}

/**
 * What its code failed on until it was told no more: messages, which it hears again from the first it didn't, and the places
 * it lost (ADR 0406 §7, ADR 0409 §13).
 */
function TellAgainRow({ app, row: { title, why, line }, label }: { app: string; row: NeedRow; label: string }) {
  const { t } = useTranslation();
  const toast = useToast();
  const { mutate, isPending } = useResumeAppMessages(useOrgId(), app);
  return (
    <GroupedRow
      label={title}
      labelLines={0}
      sub={why.join(" · ")}
      subLines={0}
      belowText={line}
      action={{
        label,
        disabled: isPending,
        onPress: () => mutate(undefined, { onError: (error) => toast({ title: errorText(t, error), icon: "x" }) }),
      }}
    />
  );
}

/** What became of an account and its code never took (ADR 0408 §8): it is told again, or that is let go of. */
function ChangesRow({
  app,
  account,
  title,
  why,
  line,
}: {
  app: string;
  account: string;
  title: string;
  why: string;
  line: string;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const { mutate, isPending } = useDecideAccountChanges(useOrgId(), app, account);
  const decide = (act: "retry" | "discard") =>
    mutate(act, { onError: (error) => toast({ title: errorText(t, error), icon: "x" }) });
  const words = (act: "retry" | "discard") => t(`workspaceApps.webhooks.waits.${act}`);
  return (
    <GroupedRow
      label={title}
      labelLines={0}
      sub={why}
      subLines={0}
      belowText={line}
      action={{
        label: words("retry"),
        said: `${words("retry")}: ${account}`,
        disabled: isPending,
        onPress: () => decide("retry"),
      }}
      actions={{
        label: t("connectors.actionsName", { name: account }),
        items: [
          {
            icon: "trash",
            label: words("discard"),
            destructive: true,
            disabled: isPending,
            onPress: () =>
              confirmAction({
                title: t("workspaceApps.activity.needs.askingChanges", { account }),
                text: t("workspaceApps.activity.needs.askingChangesLine"),
                action: words("discard"),
                cancel: t("common.cancel"),
                onConfirm: () => decide("discard"),
              }),
          },
        ],
      }}
    />
  );
}

/** What it keeps running (ADR 0407 §10), what needs a look first. */
function Listeners({ app, listeners }: { app: string; listeners: NonNullable<WorkspaceAppActivity["listeners"]> }) {
  const { t, i18n } = useTranslation();
  const [all, setAll] = useState(false);
  if (listeners.length === 0) return null;
  const { shown, folds } = folded(listeners, all);
  return (
    <>
      <GroupedHeader>{t("workspaceApps.listeners.title")}</GroupedHeader>
      <GroupedList>
        {shown.map((one) => {
          const { id, title, state, stateText, why, facts } = listenerRow(t, i18n.language, one);
          return (
            <GroupedRow
              key={id}
              label={title}
              labelLines={0}
              value={stateText}
              valueTone={listenerTone(state)}
              wholeValue
              subLines={0}
              {...(why ? { sub: why, belowText: facts } : { sub: facts })}
              chevron
              onPress={() => router.push(appListenerHref(app, id))}
            />
          );
        })}
      </GroupedList>
      {folds && !all ? <SeeAll count={listeners.length} onPress={() => setAll(true)} /> : null}
      <GroupedFooter>{t("workspaceApps.listeners.hint")}</GroupedFooter>
    </>
  );
}
