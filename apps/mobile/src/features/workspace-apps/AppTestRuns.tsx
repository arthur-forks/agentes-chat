import {
  useWorkspaceAppExecutions,
  useWorkspaceAppTestRun,
  useWorkspaceAppTestRuns,
  type WorkspaceAppNotReached,
  type WorkspaceAppTestRun,
  type WorkspaceAppTestRunLine,
} from "@agenteschat/client";
import { isGone } from "@agenteschat/client/lib/errors";
import { failureSaid, logText } from "@agenteschat/client/lib/workspace-app-activity";
import { visitRows } from "@agenteschat/client/lib/workspace-app-browsers";
import { workspaceAppColor } from "@agenteschat/client/lib/workspace-app-cards";
import {
  type NotReachedRow,
  notReachedRows,
  realCallRows,
  testRunRow,
  testRunTitle,
} from "@agenteschat/client/lib/workspace-app-test-runs";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { serverUrl } from "@/lib/server";
import {
  AppMark,
  Button,
  CARD_PAD,
  Chip,
  EmptyState,
  GroupedHeader,
  GroupedList,
  GroupedRow,
  SkeletonList,
  Text,
} from "@/ui";
import { router } from "@/ui/navigation";
import { SPACE } from "@/ui/rhythm";
import { MessageText } from "../chat/MessageText";
import { ownLinkHref } from "../links/app-links";
import { appTestRunHref } from "../links/logic";
import { Gap, SettingsPage } from "../settings/parts";
import { LoadFailed } from "../shared/FirstUse";
import { useOrgId } from "../shared/hooks";
import { AppText, ExecutionRow, Failure, OutsideCalls, Outsider } from "./ActivityParts";
import { BrowserCommands } from "./BrowserCommands";

/** The face beside a post, as a conversation's rows have it. */
const FACE = 36;

/**
 * The Test runs of one Version (ADR 0412 §10), for whoever may test it, whether or not they look after the app, whose
 * Activity screen has every Version's.
 */
export function TestRunsScreen({ app, version }: { app: string; version: number }) {
  const { t } = useTranslation();
  const list = useWorkspaceAppTestRuns(useOrgId(), app, version);
  return (
    <SettingsPage
      title={t("workspaceApps.test.runs.ofVersion", { version })}
      subtitle={list.data?.pages[0]?.app.name}
      onRefresh={list.refetch}
    >
      <Gap />
      <TestActivity app={app} version={version} />
    </SettingsPage>
  );
}

/** The newest first, each with a screen of its own, then what keeps running of them. No `version`: every one's. */
function TestRuns({ app, version }: { app: string; version?: number }) {
  const { t } = useTranslation();
  const list = useWorkspaceAppTestRuns(useOrgId(), app, version);
  const runs = list.data?.pages.flatMap((page) => page.runs);
  const listeners = list.data?.pages[0]?.listeners ?? [];
  if (!runs)
    return !list.error ? (
      <SkeletonList rows={6} />
    ) : isGone(list.error) ? (
      <EmptyState
        size="inline"
        title={t("workspaceApps.states.gone.title")}
        subtitle={t("workspaceApps.states.gone.line")}
      />
    ) : (
      <LoadFailed onRetry={() => void list.refetch()} />
    );
  if (runs.length === 0)
    return (
      <EmptyState
        size="inline"
        title={t("workspaceApps.test.runs.none")}
        subtitle={t("workspaceApps.test.runs.noneLine")}
      />
    );
  return (
    <>
      <Rows app={app} runs={runs} withVersion={version === undefined} />
      <Older list={list} label={t("workspaceApps.test.runs.older")} />
      {listeners.length > 0 ? (
        <>
          <GroupedHeader>{t("workspaceApps.listeners.title")}</GroupedHeader>
          <Rows app={app} runs={listeners} withVersion={version === undefined} />
        </>
      ) : null}
    </>
  );
}

function Rows({ app, runs, withVersion }: { app: string; runs: WorkspaceAppTestRunLine[]; withVersion: boolean }) {
  const { t, i18n } = useTranslation();
  return (
    <GroupedList>
      {runs.map((run) => {
        const { id, title, why, counts, facts } = testRunRow(t, i18n.language, run, { withVersion });
        const said = [why, counts.join(" · ")].filter(Boolean).join("\n");
        return (
          <GroupedRow
            key={id}
            label={title}
            labelLines={0}
            {...(why ? { value: t("workspaceApps.test.runs.failed"), valueTone: "amber" as const } : {})}
            wholeValue
            subLines={0}
            {...(said ? { sub: said, belowText: facts } : { sub: facts })}
            chevron
            onPress={() => router.push(appTestRunHref(app, id))}
          />
        );
      })}
    </GroupedList>
  );
}

function Older({
  list: { hasNextPage, isFetchingNextPage, fetchNextPage },
  label,
}: {
  list: Pick<ReturnType<typeof useWorkspaceAppTestRuns>, "hasNextPage" | "isFetchingNextPage"> & {
    fetchNextPage: () => unknown;
  };
  label: string;
}) {
  return hasNextPage ? (
    <View style={styles.older}>
      <Button
        variant="secondary"
        wide
        label={label}
        loading={isFetchingNextPage}
        onPress={() => void fetchNextPage()}
      />
    </View>
  ) : null;
}

/**
 * What the tests of an app's Versions did, or of one: each run, and what went on by itself after it, the Listeners and the
 * executions that it started.
 */
export function TestActivity({ app, version }: { app: string; version?: number }) {
  const { t } = useTranslation();
  const list = useWorkspaceAppExecutions(useOrgId(), { app, tests: version ?? "all" });
  const executions = list.data?.pages.flatMap((page) => page.executions) ?? [];
  // Whoever may read none of it is told so where the runs are.
  const failed = !list.data && list.error && !isGone(list.error);
  return (
    <>
      <TestRuns app={app} version={version} />
      {failed ? (
        <>
          <GroupedHeader>{t("workspaceApps.activity.executions")}</GroupedHeader>
          <LoadFailed onRetry={() => void list.refetch()} />
        </>
      ) : null}
      {executions.length > 0 ? (
        <>
          <GroupedHeader>{t("workspaceApps.activity.executions")}</GroupedHeader>
          <GroupedList>
            {executions.map(({ app: its, ...line }) => (
              <ExecutionRow key={line.id} app={its} line={line} />
            ))}
          </GroupedList>
          <Older list={list} label={t("workspaceApps.activity.list.older")} />
        </>
      ) : null}
    </>
  );
}

/**
 * One Test run: what nobody got, as it would have looked, then what really happened, then what the code was given,
 * answered and logged. `app`: the app's handle or its id.
 */
export function TestRunScreen({ app, id }: { app: string; id: string }) {
  const { t } = useTranslation();
  const { data: run, error, refetch } = useWorkspaceAppTestRun(useOrgId(), app, id);
  return (
    <SettingsPage title={t("workspaceApps.test.runs.one")} subtitle={run?.app.name} onRefresh={refetch}>
      {run ? (
        <Run run={run} />
      ) : !error ? (
        <SkeletonList rows={6} />
      ) : isGone(error) ? (
        <EmptyState size="inline" title={t("workspaceApps.test.runs.gone")} />
      ) : (
        <LoadFailed onRetry={() => void refetch()} />
      )}
    </SettingsPage>
  );
}

function Run({ run }: { run: WorkspaceAppTestRun }) {
  const { t, i18n } = useTranslation();
  const { app, version, failure, readsAll, notReached, given, answered, lines } = run;
  const calls = realCallRows(t, i18n.language, run);
  const commands = visitRows(t, i18n.language, run);
  const texts = [
    { key: "input", text: given, json: true },
    { key: "result", text: answered, json: true },
    { key: "log", text: lines && lines.length > 0 ? logText(i18n.language, { lines, cut: false }) : null },
  ] as const;
  return (
    <>
      <Gap />
      <GroupedList>
        <GroupedRow
          label={testRunTitle(t, run)}
          labelLines={0}
          sub={testRunRow(t, i18n.language, run, { withVersion: true }).facts}
          subLines={0}
        />
      </GroupedList>
      {readsAll ? null : <Outsider app={app.id} />}
      {failure ? (
        <>
          <Gap />
          <Failure failure={failureSaid(t, failure)} />
        </>
      ) : null}
      <NotReached rows={notReached} app={app} version={version} />
      <GroupedHeader>{t("workspaceApps.test.runs.real")}</GroupedHeader>
      {calls.length > 0 ? (
        <OutsideCalls calls={calls} />
      ) : commands.length === 0 ? (
        <EmptyState size="inline" title={t("workspaceApps.test.runs.noCalls")} />
      ) : null}
      {commands.length > 0 ? (
        <>
          <GroupedHeader>{t("browser.title")}</GroupedHeader>
          <BrowserCommands commands={commands} />
        </>
      ) : null}
      {texts.map(({ key, text, ...how }) =>
        text === null ? null : (
          <View key={key}>
            <GroupedHeader>{t(`workspaceApps.activity.execution.${key}`)}</GroupedHeader>
            <AppText {...how} text={text} />
          </View>
        ),
      )}
    </>
  );
}

interface Of {
  app: { id: string; handle: string; name: string };
  version: number;
}

/** What nobody got of a test, each as it would have looked where it was for. */
export function NotReached({ rows, app, version }: Of & { rows: readonly WorkspaceAppNotReached[] }) {
  const { t, i18n } = useTranslation();
  const orgId = useOrgId();
  const title = t("workspaceApps.test.runs.notDelivered");
  return (
    <>
      <GroupedHeader
        hint={{ name: t("common.about", { label: title }), text: t("workspaceApps.test.runs.notDeliveredHint") }}
      >
        {title}
      </GroupedHeader>
      {rows.length === 0 ? (
        <EmptyState size="inline" title={t("workspaceApps.test.runs.nothingToDeliver")} />
      ) : (
        <GroupedList>
          {notReachedRows(t, i18n.language, rows, { orgId, app: app.handle, version }).map((row) => (
            <Kept key={row.key} row={row} app={app} />
          ))}
        </GroupedList>
      )}
    </>
  );
}

/** A post as a message of the app's in its channel, and anything else by its title. */
function Kept({ row, app }: { row: NotReachedRow; app: Of["app"] }) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const { what, title, to, head, text, files, facts, waits, opens, time } = row;
  const rest = [...facts, ...files].join(" · ");
  const href = opens && ownLinkHref(serverUrl() + opens, serverUrl(), orgId);
  const post = (what === "post" || what === "post_edit") && text !== null;
  return (
    <View style={styles.kept}>
      <Text variant="footnote" tone="muted">
        {[title, to].filter(Boolean).join(" · ")}
      </Text>
      {post ? (
        <View style={styles.post}>
          <AppMark color={workspaceAppColor(app.id)} name={app.name} size={FACE} />
          <View style={styles.words}>
            <View style={styles.by}>
              <Text variant="label" style={styles.name}>
                {app.name}
              </Text>
              <Chip size="sm" label={t("workspaceApps.posts.badge")} />
              <Text variant="footnote" tone="faint">
                {time}
              </Text>
            </View>
            <MessageText body={text} selectable={false} />
          </View>
        </View>
      ) : (
        <>
          {head !== null ? <Text variant="label">{head}</Text> : null}
          {waits ? (
            <View style={styles.by}>
              <Chip tone="wait" label={t("workspaceApps.test.runs.waits")} />
            </View>
          ) : null}
          {text !== null ? (
            <Text variant="small" tone="ink2">
              {text}
            </Text>
          ) : null}
        </>
      )}
      {rest ? (
        <Text variant="footnote" tone="muted">
          {rest}
        </Text>
      ) : null}
      {href ? (
        <View style={styles.by}>
          <Button
            variant="secondary"
            size="sm"
            wrap
            label={t("workspaceApps.posts.openPage", { name: app.name })}
            onPress={() => router.push(href as never)}
          />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  older: { marginTop: SPACE[3] },
  kept: { padding: CARD_PAD, gap: SPACE[2] },
  post: { flexDirection: "row", gap: SPACE[2] },
  words: { flex: 1, gap: SPACE[1] },
  by: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: SPACE[2] },
  name: { flexShrink: 1 },
});
