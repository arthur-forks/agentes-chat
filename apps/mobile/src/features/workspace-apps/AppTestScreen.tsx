import { ApiError, useWorkspaceAppVersion } from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { useWorkspaceAppTest } from "@agenteschat/client/lib/workspace-app-host";
import { appWithoutPage } from "@agenteschat/client/lib/workspace-app-page";
import {
  asPlayed,
  NOTHING_PLAYED,
  pairingStrip,
  type TestPlay,
  testOver,
  testPlaying,
} from "@agenteschat/client/lib/workspace-app-test";
import { type ReactNode, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { ScrollView, StyleSheet, View } from "react-native";
import { useOrg } from "@/providers/org";
import { ACT_LINE, Button, EmptyState, type HeaderAction, Icon, type IconName, SCREEN_X, Text } from "@/ui";
import { router } from "@/ui/navigation";
import { SPACE } from "@/ui/rhythm";
import { PageBones } from "../files/PageBones";
import { appPageHref, appTestRunsHref, appVersionHref } from "../links/logic";
import { useOpenDm } from "../new/useOpenDm";
import { LoadFailed } from "../shared/FirstUse";
import { useColors, useConnection, useDirectory, useNow } from "../shared/hooks";
import { AppText } from "./ActivityParts";
import { AppFrame, AppPageScreen, type Held, useBackOnTop } from "./AppFrame";
import { Switches } from "./TestSwitches";

/**
 * A Version's page opened as a test (ADR 0412 §9), in the app's own screen: the page itself, told nothing of it, and over
 * it what the product says and plays. `app`: the app's handle or its id; `at`: the route a link opens it on.
 */
export function AppTestScreen({ app, version, at }: { app: string; version: number; at?: string }) {
  const { t, i18n } = useTranslation();
  const { orgId, org } = useOrg();
  const pages = useConnection()?.appPages;
  const test = useWorkspaceAppTest(orgId, app, version, pages);
  const { data: opened, error, changed } = test;
  useBackOnTop(changed);
  const [play, setPlay] = useState<TestPlay>(NOTHING_PLAYED);
  const [switching, setSwitching] = useState(false);
  const [held, setHeld] = useState<Held | null>(null);
  /** Where the page is: another language draws it again there. */
  const [route, setRoute] = useState(at ?? "/");

  const over = testOver(t, opened?.over);
  const page = opened && !over ? opened.page : null;
  const its = opened?.test;
  // What is played is answered by one object while the switches stand as they are.
  const { level, state } = play;
  const playing = useMemo(
    () => (page ? testPlaying({ level, state }, { test: its, page }) : undefined),
    [level, state, its, page],
  );
  const shown = useMemo(
    () => opened && page && asPlayed({ ...opened, page }, { level, state }),
    [opened, page, level, state],
  );
  const title = t("workspaceApps.test.title", { version });
  const refused = !opened && error ? error : null;
  const without =
    opened && !over && !page ? appWithoutPage(t, { opened, workspace: org?.name ?? "", locale: i18n.language }) : null;
  const actions: HeaderAction[] = !opened
    ? []
    : [
        ...(page
          ? [
              {
                icon: "filter" as const,
                sf: "slider.horizontal.3" as const,
                label: t("workspaceApps.test.shown"),
                onPress: () => setSwitching(true),
              },
            ]
          : []),
        {
          icon: "clock" as const,
          sf: "clock.arrow.circlepath" as const,
          label: t("workspaceApps.versions.see"),
          onPress: () => router.push(appVersionHref(app, version)),
        },
      ];
  return (
    <AppPageScreen
      title={opened?.app.name ?? ""}
      subtitle={refused ? undefined : over ? t("workspaceApps.test.over.ended") : title}
      actions={actions}
      held={held}
      says={
        // Nothing is said of a test that didn't open: there is none.
        refused ? null : (
          <>
            <Strip
              icon={over ? "stop" : "info"}
              line={over ? t("workspaceApps.test.over.said", { version }) : t("workspaceApps.test.line", { version })}
            >
              <Button
                variant="text"
                size="sm"
                label={t("workspaceApps.test.seeRuns")}
                onPress={() => router.push(appTestRunsHref(app, version))}
              />
            </Strip>
            {page && opened ? <Pairing test={test} id={opened.app.id} route={route} /> : null}
          </>
        )
      }
    >
      {refused ? (
        <Refused error={refused} app={app} version={version} onRetry={() => void test.refetch()} />
      ) : !opened ? (
        <PageBones />
      ) : over ? (
        <EmptyState
          size="page"
          icon="info"
          title={t("workspaceApps.test.over.title")}
          subtitle={over.line}
          action={
            over.again ? (
              <Button
                variant="secondary"
                loading={test.isFetching}
                label={t("workspaceApps.test.over.open")}
                onPress={() => void test.again({ anew: false })}
              />
            ) : undefined
          }
        />
      ) : shown && playing ? (
        <AppFrame
          // Another language is another document: the kit's words are written into it.
          key={`${opened.app.id} ${its?.run} ${play.language}`}
          opened={shown}
          at={route}
          pages={pages}
          onRefused={test.refused}
          onHeld={setHeld}
          onRoute={setRoute}
          accountsOf={its?.of}
          playing={playing}
          shown={play}
          broken={(why, retry) => (
            <Broken app={app} name={opened.app.name} version={version} why={why} onRetry={retry} />
          )}
        />
      ) : without ? (
        <EmptyState size="page" icon={without.lock ? "lock" : "info"} title={without.title} subtitle={without.line} />
      ) : null}
      <Switches
        open={switching && page !== null}
        onClose={() => setSwitching(false)}
        play={play}
        onPlay={setPlay}
        test={its}
        onAnew={() => void test.again({ anew: true })}
      />
    </AppPageScreen>
  );
}

/** A line of the product's over the page, its press beside it where both fit. */
function Strip({ icon, line, children }: { icon: IconName; line: string; children?: ReactNode }) {
  const c = useColors();
  return (
    <View style={[styles.strip, { backgroundColor: c.plate }]} accessibilityRole="alert">
      <View style={styles.sign}>
        <Icon name={icon} size={16} color={c.ink2} />
      </View>
      <View style={[ACT_LINE.row, styles.said]}>
        <View style={[ACT_LINE.text, styles.words]}>
          <Text variant="footnote" tone="ink2">
            {line}
          </Text>
        </View>
        {children}
      </View>
    </View>
  );
}

/** Where a person pairs a phone number with the app: whose the number is, for how long, and its end (ADR 0407 §9). */
function Pairing({
  test: { data, pair, pairing, pairingFailed },
  id,
  route,
}: {
  test: ReturnType<typeof useWorkspaceAppTest>;
  id: string;
  route: string;
}) {
  const { t } = useTranslation();
  const its = data?.test?.pairing;
  const strip = pairingStrip(t, its, route, useNow(its?.until ? 1000 : 60_000));
  if (!strip) return null;
  const { line, act, label } = strip;
  return (
    <Strip icon="phone" line={pairingFailed ? errorText(t, pairingFailed) : line}>
      {act ? (
        <Button variant="text" size="sm" loading={pairing} label={label} onPress={() => pair({ test: id, act })} />
      ) : null}
    </Strip>
  );
}

/** Why it didn't open. A Version that is live has no test: its page is the app itself. */
function Refused({
  error,
  app,
  version,
  onRetry,
}: {
  error: unknown;
  app: string;
  version: number;
  onRetry: () => void;
}) {
  const { t } = useTranslation();
  const code = error instanceof ApiError ? error.code : null;
  if (code === "workspace_app.is_live")
    return (
      <EmptyState
        size="page"
        icon="info"
        title={t("errors.workspaceApps.isLive", { version })}
        action={
          <Button
            variant="secondary"
            label={t("notifications.open")}
            onPress={() => router.replace(appPageHref(app))}
          />
        }
      />
    );
  if (code === "workspace_app.not_editor") return <EmptyState size="page" icon="lock" title={errorText(t, error)} />;
  const why = appWithoutPage(t, { error });
  return why ? (
    <EmptyState size="page" icon={why.lock ? "lock" : "info"} title={why.title} subtitle={why.line} />
  ) : (
    <LoadFailed size="page" onRetry={onRetry} />
  );
}

/** The page's code broke before it drew anything: how it broke, for whoever builds the app, and the way to ask them. */
function Broken({
  app,
  name,
  version,
  why,
  onRetry,
}: {
  app: string;
  name: string;
  version: number;
  why: string | null;
  onRetry: () => void;
}) {
  const { t } = useTranslation();
  const { orgId } = useOrg();
  const { data } = useWorkspaceAppVersion(orgId, app, version, {});
  const { agents } = useDirectory();
  const openDm = useOpenDm();
  const builder = agents.find(({ id }) => id === data?.version.by.agent?.id);
  return (
    <ScrollView contentContainerStyle={styles.broken}>
      <EmptyState
        size="panel"
        icon="info"
        title={t("workspaceApps.states.failed.title", { name })}
        subtitle={why ? undefined : t("workspaceApps.states.failed.line")}
        action={
          <View style={styles.acts}>
            {builder ? (
              <Button
                variant="primary"
                wrap
                label={t("workspaceApps.test.askBuilder", { name: builder.name })}
                onPress={() =>
                  void openDm(
                    { agentId: builder.id },
                    {
                      push: true,
                      compose: true,
                      text: t("workspaceApps.test.askDraft", { version, app: name, error: why ?? "" }).trim(),
                    },
                  )
                }
              />
            ) : null}
            <Button variant="secondary" label={t("common.retry")} onPress={onRetry} />
          </View>
        }
      />
      {why ? <AppText text={why} /> : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  strip: {
    flexDirection: "row",
    gap: SPACE[2],
    paddingLeft: SCREEN_X,
    paddingRight: SPACE[2],
    paddingVertical: SPACE[1],
  },
  sign: { paddingTop: SPACE[2] },
  said: { flex: 1, alignItems: "center", columnGap: SPACE[2] },
  words: { paddingVertical: SPACE[2] },
  broken: { paddingHorizontal: SCREEN_X, paddingBottom: SPACE[6] },
  acts: { gap: SPACE[2], alignItems: "center" },
});
