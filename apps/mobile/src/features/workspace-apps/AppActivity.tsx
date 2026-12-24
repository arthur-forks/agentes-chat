import { useResumeAppMessages, useWorkspaceAppActivity } from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { whenAt } from "@agenteschat/client/lib/format";
import { needRow, stateCounts } from "@agenteschat/client/lib/workspace-app-activity";
import { scheduleRow } from "@agenteschat/client/lib/workspace-app-schedules";
import { useTranslation } from "react-i18next";
import { EmptyState, GroupedFooter, GroupedHeader, GroupedList, GroupedRow, SkeletonList, useToast } from "@/ui";
import { router } from "@/ui/navigation";
import { appExecutionHref, appExecutionsHref, appScheduleHref, appWebhookHref } from "../links/logic";
import { Gap } from "../settings/parts";
import { LoadFailed } from "../shared/FirstUse";
import { useOrgId } from "../shared/hooks";
import { ExecutionRow, Outsider } from "./ActivityParts";

/**
 * What an app does and did (ADR 0405 §11), as the web's tab: what waits for a person first, how many executions are in each
 * state, the newest ones, and what starts its code by itself: its schedules and its webhooks.
 */
export function AppActivity({ app }: { app: string }) {
  const { t, i18n } = useTranslation();
  const { data, isError, refetch } = useWorkspaceAppActivity(useOrgId(), app);
  if (!data) return isError ? <LoadFailed onRetry={() => void refetch()} /> : <SkeletonList rows={5} />;
  const { counts, needs, newest, schedules = [], webhooks, readsAll } = data;
  const { handle } = data.app;
  const states = stateCounts(t, i18n.language, counts).filter(({ count }) => count > 0);
  const title = t("workspaceApps.activity.needs.title");
  return (
    <>
      {readsAll ? null : <Outsider app={data.app.id} />}
      {states.length === 0 && needs.count === 0 && schedules.length === 0 && webhooks.length === 0 ? (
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
                const { key, title, why, line, opens } = needRow(t, i18n.language, need);
                // It has no page: what is said of it is said here.
                if (opens === "resume")
                  return <MessagesRow key={key} app={handle} title={title} why={why.join(" · ")} line={line} />;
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
    </>
  );
}

/** The app stopped hearing the answers to its posts (ADR 0406 §7): it hears them again, from the first it didn't. */
function MessagesRow({ app, title, why, line }: { app: string; title: string; why: string; line: string }) {
  const { t } = useTranslation();
  const toast = useToast();
  const { mutate, isPending } = useResumeAppMessages(useOrgId(), app);
  return (
    <GroupedRow
      label={title}
      labelLines={0}
      sub={why}
      subLines={0}
      belowText={line}
      action={{
        label: t("workspaceApps.act.resume"),
        disabled: isPending,
        onPress: () => mutate(undefined, { onError: (error) => toast({ title: errorText(t, error), icon: "x" }) }),
      }}
    />
  );
}
