import { useWorkspaceAppAccess } from "@agenteschat/client";
import { useWorkspaceAppPage } from "@agenteschat/client/lib/workspace-app-host";
import { lendingStrip, useLendingCard } from "@agenteschat/client/lib/workspace-app-lending";
import {
  type AppWithPage,
  appWithoutPage,
  isClosed,
  saysItsStanding,
} from "@agenteschat/client/lib/workspace-app-page";
import { reachTitle } from "@agenteschat/client/lib/workspace-app-reach";
import { appActs, appStandingLine, takesVersions } from "@agenteschat/client/lib/workspace-app-states";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { useOrg } from "@/providers/org";
import { ACT_LINE, Button, EmptyState, type HeaderAction, Notice, SCREEN_X, Text } from "@/ui";
import { router } from "@/ui/navigation";
import { SPACE } from "@/ui/rhythm";
import { PageBones } from "../files/PageBones";
import {
  appAccessHref,
  appLendHref,
  appManageHref,
  appRequestHref,
  appTestHref,
  appVersionHref,
  lentAppHref,
} from "../links/logic";
import { LoadFailed } from "../shared/FirstUse";
import { useColors, useConnection } from "../shared/hooks";
import { AppFrame, AppPageScreen, type Held, Strip, useBackOnTop } from "./AppFrame";
import { useAppActs } from "./AppState";
import { Lending } from "./Lending";
import { BrokenPage, useAppTalk } from "./talk/open";

/**
 * A Workspace app opened on the phone (ADR 0410 §11): its name in the bar, its page under it, and what the product has to
 * say about it. `app`: its handle, or its id from a card; `at`: the route a link opens it on; `talk`: the message of its
 * own conversation that an address opens it at, or "open".
 */
export function AppScreen({ app, at, talk }: { app: string; at?: string; talk?: string }) {
  const { t, i18n } = useTranslation();
  const c = useColors();
  const { orgId, org } = useOrg();
  const pages = useConnection()?.appPages;
  const { data: opened, error, refetch, hasNew, refused, changed, isFetching } = useWorkspaceAppPage(orgId, app, pages);
  const card = useLendingCard(opened);
  /** Where they sign in to what they let the app hold on its card: the page opens there. */
  const [signsAt, setSignsAt] = useState<string | null>(null);
  useBackOnTop(changed);
  const { act, isPending } = useAppActs();
  const here = { workspace: org?.name ?? "", locale: i18n.language };
  const why = opened?.page ? null : appWithoutPage(t, opened ? { opened, ...here } : { error });
  const archived = opened?.without === "archived";
  const closed = opened !== undefined && isClosed(opened);
  const paused = opened && !saysItsStanding(opened) ? appStandingLine(t, opened, here) : null;
  const does = opened?.manages ? appActs(opened.standing)[0] : undefined;
  const run = (what: "resume" | "restore") => opened && act({ ...opened.app, owner: opened.owner }, what);
  const [held, setHeld] = useState<Held | null>(null);
  // Whoever may have it changed reads its source too (ADR 0401 §5), but of one agentes.chat holds.
  const reads = opened && (opened.manages || (opened.viewer.level === "edit" && !closed));
  const talks = opened?.viewer.level === "edit" && opened.without !== "held";
  const its = useAppTalk(opened?.app, {
    reads: talks,
    begins: !archived,
    page: opened?.page ? { version: opened.page.version, test: false } : null,
    at: talk,
  });
  const actions: HeaderAction[] = !opened
    ? []
    : [
        ...(its.action ? [its.action] : []),
        ...(opened.holds && !archived
          ? [
              {
                icon: "key" as const,
                sf: "key" as const,
                label: t("workspaceApps.lending.open"),
                onPress: () => router.push(lentAppHref(opened.app.handle)),
              },
            ]
          : []),
        ...(opened.manages
          ? [
              {
                icon: "filter" as const,
                sf: "slider.horizontal.3" as const,
                label: t("workspaceApps.manage.open"),
                onPress: () => router.push(appManageHref(opened.app.handle)),
              },
            ]
          : reads
            ? [
                {
                  icon: "clock" as const,
                  sf: "clock.arrow.circlepath" as const,
                  label: t("workspaceApps.versions.title"),
                  onPress: () => router.push(appVersionHref(opened.app.handle)),
                },
              ]
            : []),
        ...(opened.manages && !closed && !opened.app.draft
          ? [
              {
                icon: "share" as const,
                sf: "square.and.arrow.up" as const,
                label: t("workspaceApps.share.open"),
                onPress: () => router.push(appAccessHref(opened.app.id)),
              },
            ]
          : []),
      ];
  // What it asks of the person's own comes before its page: no code of the app runs yet.
  if (opened && card.shows)
    return (
      <Lending
        key={opened.app.id}
        app={opened.app}
        before
        actions={actions}
        onDone={(where) => {
          if (where) setSignsAt(where);
          card.settle();
          changed();
        }}
      />
    );
  const lends = opened?.page ? lendingStrip(t, opened.app.name, opened.lending) : null;
  return (
    <AppPageScreen
      title={opened?.app.name ?? ""}
      subtitle={opened?.app.draft ? t("workspaceApps.draft") : undefined}
      actions={actions}
      held={held}
      says={
        <>
          {/* It is the person's own to settle, so it stands whatever the app says to whoever manages it. */}
          {opened && lends ? (
            <View style={[styles.asks, { backgroundColor: c.plate }]} accessibilityRole="alert">
              <Text variant="footnote" tone="ink2" style={styles.fill}>
                {lends}
              </Text>
              <Button
                variant="text"
                size="sm"
                label={t("appKit.review")}
                onPress={() => router.push(appLendHref(opened.app.id))}
              />
            </View>
          ) : null}
          {/* One line at a time: a page out of date first, then a Version to make live, then what the app asks. */}
          {!opened || closed || hasNew ? null : opened.ready && takesVersions(opened.standing) ? (
            <Ready
              app={opened.app.handle}
              version={opened.ready}
              manages={opened.manages}
              tries={opened.viewer.level === "edit"}
            />
          ) : opened.manages ? (
            <Asks opened={opened} />
          ) : null}
          {paused ? (
            <Strip icon="pause" line={paused}>
              {does === "resume" ? (
                <Button
                  variant="text"
                  size="sm"
                  loading={isPending}
                  label={t("workspaceApps.act.resume")}
                  onPress={() => run("resume")}
                />
              ) : null}
            </Strip>
          ) : null}
          {hasNew ? (
            <Notice
              icon="replay"
              style={styles.news}
              action={{
                label: t("workspaceApps.newVersion.open"),
                loading: isFetching,
                onPress: () => void refetch(),
              }}
            >
              <Text variant="footnote" tone="ink2">
                {t("workspaceApps.newVersion.line")}
              </Text>
            </Notice>
          ) : null}
        </>
      }
    >
      {opened?.page ? (
        <AppFrame
          key={opened.app.id}
          opened={{ ...opened, page: opened.page }}
          at={signsAt ?? at}
          pages={pages}
          onRefused={refused}
          onHeld={setHeld}
          onRoute={its.onRoute}
          broken={
            talks
              ? (why, retry, route) => (
                  <BrokenPage
                    app={opened.app}
                    page={{ route, version: opened.page?.version ?? 1, test: false }}
                    why={why}
                    onRetry={retry}
                  />
                )
              : undefined
          }
        />
      ) : why ? (
        <EmptyState
          size="page"
          icon={why.lock ? "lock" : "info"}
          title={why.title}
          subtitle={why.line}
          action={
            does === "restore" ? (
              <Button
                variant="secondary"
                loading={isPending}
                label={t("workspaceApps.act.restore")}
                onPress={() => run("restore")}
              />
            ) : reads && opened?.without === "needs_update" ? (
              // The Version built again, or what broke in it, is there (ADR 0410 §9).
              <Button
                variant="secondary"
                label={t("workspaceApps.versions.title")}
                onPress={() => router.push(appVersionHref(opened.app.handle))}
              />
            ) : undefined
          }
        />
      ) : error ? (
        <LoadFailed size="page" onRetry={() => void refetch()} />
      ) : (
        <PageBones />
      )}
    </AppPageScreen>
  );
}

/** Over the page, for whoever may read the app's source: a newer Version waits to be tried, and made live by whoever may. */
function Ready({ app, version, manages, tries }: { app: string; version: number; manages: boolean; tries: boolean }) {
  const { t } = useTranslation();
  const c = useColors();
  return (
    <View style={[styles.asks, styles.ready, { backgroundColor: c.plate }]}>
      <View style={[ACT_LINE.text, styles.words]}>
        <Text variant="footnote" tone="ink2">
          {t("workspaceApps.versions.ready", { version })}
        </Text>
      </View>
      {tries ? (
        <Button
          variant="text"
          size="sm"
          label={t("workspaceApps.test.open")}
          onPress={() => router.push(appTestHref(app, version))}
        />
      ) : null}
      <Button
        variant="text"
        size="sm"
        label={t(`workspaceApps.versions.${manages ? "makeLive" : "see"}`)}
        onPress={() => router.push(appVersionHref(app, version, manages ? { part: "live" } : {}))}
      />
    </View>
  );
}

/** Over the page, for whoever manages the app: what it asks now, or that a Draft may be shared. */
function Asks({ opened: { app, asks } }: { opened: Pick<AppWithPage, "app" | "asks"> }) {
  const { t } = useTranslation();
  const c = useColors();
  const { data: access } = useWorkspaceAppAccess(useOrg().orgId, app.id);
  const request = access?.request;
  // Its line is there as the page opens, so nothing under it moves once the request is read.
  const asking = access ? Boolean(request) : asks;
  if (!asking && !app.draft) return null;
  return (
    <View style={[styles.asks, { backgroundColor: c.plate }]}>
      <Text variant="footnote" tone="ink2" style={styles.fill}>
        {request ? reachTitle(t, request) : asking ? "\u00a0" : t("workspaceApps.draftLine")}
      </Text>
      <Button
        variant="text"
        size="sm"
        disabled={asking && !request}
        label={t(asking ? "workspaceApps.reach.see" : "workspaceApps.share.open")}
        onPress={() => router.push(request ? appRequestHref(request.id) : appAccessHref(app.id))}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  asks: { flexDirection: "row", alignItems: "center", gap: SPACE[2], paddingLeft: SCREEN_X, paddingRight: SPACE[2] },
  ready: { flexWrap: "wrap", rowGap: 0 },
  words: { paddingVertical: SPACE[2] },
  news: { marginHorizontal: SCREEN_X, marginVertical: SPACE[2] },
});
