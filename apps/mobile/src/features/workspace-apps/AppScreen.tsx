import { APP_PAGE_PRESS_MS } from "@agenteschat/adapters/app-guards";
import { useApi, useWorkspaceAppAccess } from "@agenteschat/client";
import {
  type AppPages,
  useAppFrame,
  useKitTexts,
  useWorkspaceAppPage,
} from "@agenteschat/client/lib/workspace-app-host";
import {
  type AppWithPage,
  appOpenPath,
  appPageDocument,
  appWithoutPage,
} from "@agenteschat/client/lib/workspace-app-page";
import { reachTitle } from "@agenteschat/client/lib/workspace-app-reach";
import { appActs, appStandingLine } from "@agenteschat/client/lib/workspace-app-states";
import { Stack, useIsFocused, usePreventRemove } from "expo-router";
import { HeaderHeightContext } from "expo-router/react-navigation";
import { useCallback, useContext, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Platform, Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { FullWindowOverlay } from "react-native-screens";
import { WebView } from "react-native-webview";
import { useScreenReaderOn } from "@/lib/screen-reader";
import { serverUrl } from "@/lib/server";
import { INACTIVE_GRACE_MS, useAppActive } from "@/lib/useAppActive";
import { useOrg } from "@/providers/org";
import { ACT_LINE, Button, EmptyState, Icon, Notice, SCREEN_X, Text, useTheme, useToast } from "@/ui";
import { barTitleStyle, router } from "@/ui/navigation";
import { SPACE } from "@/ui/rhythm";
import { ISOLATED_WEB_VIEW } from "../blocks/logic";
import { mixHex } from "../dashboards/logic";
import { PageBones } from "../files/PageBones";
import { ownLinkHref } from "../links/app-links";
import { appAccessHref, appRequestHref } from "../links/logic";
import { LoadFailed } from "../shared/FirstUse";
import { useColors, useConnection } from "../shared/hooks";
import { copyText, PushedHeader } from "../shared/parts";
import { useAppActs } from "./AppState";
import { keptKitFile } from "./kit-files";
import { moveTo, shownRoute, startRoutes, stepBack } from "./routes";

const IOS = Platform.OS === "ios";

/**
 * A Workspace app opened on the phone (ADR 0410 §11): its name in the bar, its page under it, and what the product has to
 * say about it. `app`: its handle, or its id from a card; `at`: the route a link opens it on.
 */
export function AppScreen({ app, at }: { app: string; at?: string }) {
  const { t, i18n } = useTranslation();
  const c = useColors();
  const { orgId, org } = useOrg();
  const pages = useConnection()?.appPages;
  const { data: opened, error, refetch, hasNew, refused, isFetching } = useWorkspaceAppPage(orgId, app, pages);
  const { act, isPending } = useAppActs();
  const here = { workspace: org?.name ?? "", locale: i18n.language };
  const why = opened?.page ? null : appWithoutPage(t, opened ? { opened, ...here } : { error });
  const archived = opened?.without === "archived";
  // What has no page to show for the same reason says it once.
  const saidBelow = why && (archived || opened?.standing.reason === "outdated");
  const paused = opened && !saidBelow ? appStandingLine(t, opened, here) : null;
  const does = opened?.manages ? appActs(opened.standing)[0] : undefined;
  const run = (what: "resume" | "restore") => opened && act({ ...opened.app, owner: opened.owner }, what);
  return (
    <View style={[styles.fill, { backgroundColor: c.bg }]}>
      <PushedHeader
        title={opened?.app.name ?? ""}
        subtitle={opened?.app.draft ? t("workspaceApps.draft") : undefined}
        actions={
          opened?.manages && !archived && !opened.app.draft
            ? [
                {
                  icon: "share",
                  sf: "square.and.arrow.up",
                  label: t("workspaceApps.share.open"),
                  onPress: () => router.push(appAccessHref(opened.app.id)),
                },
              ]
            : undefined
        }
      />
      {opened?.manages && !archived ? <Asks opened={opened} /> : null}
      {paused ? (
        <View style={[styles.strip, { backgroundColor: c.plate }]} accessibilityRole="alert">
          <Icon name="pause" size={16} color={c.ink2} />
          <View style={[ACT_LINE.row, styles.said]}>
            <View style={ACT_LINE.text}>
              <Text variant="footnote" tone="ink2">
                {paused}
              </Text>
            </View>
            {does === "resume" ? (
              <Button
                variant="text"
                size="sm"
                loading={isPending}
                label={t("workspaceApps.act.resume")}
                onPress={() => run("resume")}
              />
            ) : null}
          </View>
        </View>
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
      {opened?.page ? (
        <AppFrame
          key={opened.app.id}
          opened={{ ...opened, page: opened.page }}
          at={at}
          pages={pages}
          onRefused={refused}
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
            ) : undefined
          }
        />
      ) : error ? (
        <LoadFailed size="page" onRetry={() => void refetch()} />
      ) : (
        <PageBones />
      )}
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

/**
 * The app's page in a web view apart from the app (`ISOLATED_WEB_VIEW`), behind the policy its document starts with. It
 * reaches the app by messages alone, which `useAppFrame` weighs.
 */
function AppFrame({
  opened,
  at,
  pages,
  onRefused,
}: {
  opened: AppWithPage;
  at?: string;
  pages: AppPages | undefined;
  onRefused: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { scheme } = useTheme();
  const c = useColors();
  const { orgId, org } = useOrg();
  const api = useApi();
  const toast = useToast();
  const insets = useSafeAreaInsets();
  const web = useRef<WebView<object>>(null);
  const [routes, setRoutes] = useState(() => startRoutes(at));
  const back = (fallback?: string) => setRoutes((now) => stepBack(now, fallback));

  const onTop = useIsFocused();
  // What a glance away doesn't stop: the connection stays through it too.
  const inFront = useAppActive(INACTIVE_GRACE_MS);
  const reader = useScreenReaderOn();
  const touchedAt = useRef(Number.NEGATIVE_INFINITY);
  /** The person is in the page: by itself, or from under another screen, it neither opens nor copies anything. */
  // A screen reader presses inside the web view, where no touch is seen from here.
  const asked = () => onTop && (reader || performance.now() - touchedAt.current < APP_PAGE_PRESS_MS);

  const files = useKitTexts(
    opened.page.kit,
    useCallback((path: string) => keptKitFile(api, path), [api]),
  );
  const frame = useAppFrame(opened, files.kit, {
    orgId,
    t,
    language: i18n.language,
    // Every language is whole here (ADR 0122): English is not read for a word it lacks.
    strings: { own: i18n.getResourceBundle(i18n.language, "translation") ?? {}, english: {} },
    look: { theme: scheme === "dark" ? "dark" : "light", accent: org?.accent ?? null },
    route: shownRoute(routes),
    inset: insets.bottom,
    pages,
    visible: onTop && inFront,
    refused: onRefused,
    post: (text) =>
      web.current?.injectJavaScript(`window.__agentesHost&&window.__agentesHost(${JSON.stringify(text)});true;`),
    go: (route) => setRoutes((now) => moveTo(now, route, Date.now())),
    back,
    open: (kind, id) => {
      if (!asked()) return;
      void appOpenPath(api, orgId, kind, id).then((path) => {
        const href = path && ownLinkHref(serverUrl() + path, serverUrl(), orgId);
        if (href) router.push(href);
      });
    },
    copy: (text) => {
      if (!asked()) return;
      // What an app holds is its own to know: its text may be a secret.
      const confirm = () => toast({ title: t("common.copied"), icon: "check" });
      void copyText(text, { sensitive: true, confirm }).then(
        (copied) => copied || toast({ title: t("common.unknownError"), icon: "x" }),
      );
    },
  });
  const { document, stage, hear, left, undim, retry } = frame;
  // Another screen over this one has a bar of its own.
  const dimmed = frame.dimmed && onTop;
  const html = useMemo(() => document && appPageDocument(document.parts), [document]);

  // Back closes what the page has open over itself, then goes back inside the app, and only then leaves it (ADR 0410 §11).
  usePreventRemove(dimmed || routes.stack.length > 1, ({ data, repeat }) => {
    const { type, payload } = data.action as { type: string; payload?: { count?: number } };
    // Anything but one step back takes the person somewhere else: it goes through.
    if (type !== "GO_BACK" && !(type === "POP" && (payload?.count ?? 1) === 1)) return repeat();
    if (dimmed) undim();
    else back();
  });
  const held = dimmed || routes.stack.length > 1;
  const bar = useMemo(() => {
    const dim = (color: string) => (dimmed && !IOS ? under(c.scrim, color) : color);
    return {
      // The iPhone's own swipe takes the whole screen away, whatever the route.
      gestureEnabled: !held,
      headerStyle: { backgroundColor: dim(c.bg) },
      headerTintColor: dim(c.ink),
      headerTitleStyle: barTitleStyle(dim(c.ink)),
    };
  }, [held, dimmed, c.bg, c.ink, c.scrim]);

  if (files.failed) return <LoadFailed size="page" onRetry={files.retry} />;
  if (stage === "failed")
    return (
      <EmptyState
        size="page"
        icon="info"
        title={t("workspaceApps.states.failed.title", { name: opened.app.name })}
        subtitle={t("workspaceApps.states.failed.line")}
        action={<Button variant="primary" label={t("common.retry")} onPress={retry} />}
      />
    );
  return (
    <View
      style={styles.fill}
      onTouchStart={() => {
        touchedAt.current = performance.now();
        frame.pressed();
        setRoutes((now) => (now.touched ? now : { ...now, touched: true }));
      }}
    >
      <Stack.Screen options={bar} />
      {document === null ? null : (
        <WebView
          key={document.opening}
          ref={web}
          source={{ html: html ?? "" }}
          {...ISOLATED_WEB_VIEW}
          // Its document is there once it is open: anything that loads after it is the page going somewhere else.
          onShouldStartLoadWithRequest={(to) =>
            ISOLATED_WEB_VIEW.onShouldStartLoadWithRequest(to) && (stage !== "open" || to.isTopFrame === false)
          }
          onLoadStart={() => stage === "open" && left()}
          bounces={false}
          overScrollMode="never"
          style={[styles.fill, { backgroundColor: c.bg }]}
          accessibilityLabel={t("workspaceApps.page", { name: opened.app.name })}
          onMessage={(event) => hear(event.nativeEvent.data)}
          // The phone took the page's memory: it starts again where it was.
          onContentProcessDidTerminate={retry}
          onRenderProcessGone={retry}
        />
      )}
      {stage === "opening" ? (
        <View style={StyleSheet.absoluteFill} pointerEvents="none">
          <PageBones cover />
        </View>
      ) : null}
      {dimmed && IOS ? <BarScrim onPress={undim} label={t("common.close")} /> : null}
    </View>
  );
}

/** A colour of the bar's under the scrim, whose own colour is `rgba()`: Android's bar takes no view over it. */
function under(scrim: string, color: string): string {
  const [r = 0, g = 0, b = 0, share = 0] = (scrim.match(/[\d.]+/g) ?? []).map(Number);
  return mixHex(`#${[r, g, b].map((part) => part.toString(16).padStart(2, "0")).join("")}`, color, share);
}

/** The iPhone's bar under the tone of the dialog open in the page: its button and the status icons with it. */
function BarScrim({ onPress, label }: { onPress: () => void; label: string }) {
  const { colors } = useTheme();
  const height = useContext(HeaderHeightContext) ?? 0;
  return (
    <FullWindowOverlay>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={onPress}
        style={[styles.scrim, { height, backgroundColor: colors.scrim }]}
      />
    </FullWindowOverlay>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  strip: { flexDirection: "row", gap: SPACE[2], paddingHorizontal: SCREEN_X, paddingVertical: SPACE[2] },
  said: { flex: 1, columnGap: SPACE[2] },
  asks: { flexDirection: "row", alignItems: "center", gap: SPACE[2], paddingLeft: SCREEN_X, paddingRight: SPACE[2] },
  news: { marginHorizontal: SCREEN_X },
  scrim: { position: "absolute", top: 0, left: 0, right: 0 },
});
