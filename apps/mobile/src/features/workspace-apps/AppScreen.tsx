import { useApi, type WorkspaceAppPage } from "@agenteschat/client";
import { useAppFrame, useKitTexts, useWorkspaceAppPage } from "@agenteschat/client/lib/workspace-app-host";
import { appOpenPath, appWithoutPage } from "@agenteschat/client/lib/workspace-app-page";
import * as Clipboard from "expo-clipboard";
import { Stack, usePreventRemove } from "expo-router";
import { HeaderHeightContext } from "expo-router/react-navigation";
import { useCallback, useContext, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Platform, Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { FullWindowOverlay } from "react-native-screens";
import { WebView } from "react-native-webview";
import { serverUrl } from "@/lib/server";
import { useOrg } from "@/providers/org";
import { Button, EmptyState, Icon, SCREEN_X, Text, useTheme, useToast } from "@/ui";
import { barTitleStyle, router } from "@/ui/navigation";
import { SPACE } from "@/ui/rhythm";
import { ISOLATED_WEB_VIEW } from "../blocks/logic";
import { mixHex } from "../dashboards/logic";
import { PageBones } from "../files/PageBones";
import { ownLinkHref } from "../links/app-links";
import { LoadFailed } from "../shared/FirstUse";
import { useColors } from "../shared/hooks";
import { PushedHeader } from "../shared/parts";
import { keptKitFile } from "./kit-files";
import { moveTo, shownRoute, startRoutes, stepBack } from "./routes";

type Opened = WorkspaceAppPage & { page: NonNullable<WorkspaceAppPage["page"]> };

const IOS = Platform.OS === "ios";

/**
 * A Workspace app opened on the phone (ADR 0410 §11): its name in the bar, its page under it, and what the product has to
 * say about it. `app`: its handle, or its id from a card; `at`: the route a link opens it on.
 */
export function AppScreen({ app, at }: { app: string; at?: string }) {
  const { t } = useTranslation();
  const c = useColors();
  const { orgId, org } = useOrg();
  const { data: opened, error, refetch } = useWorkspaceAppPage(orgId, app);
  const why = opened?.page ? null : appWithoutPage(t, opened ? { opened } : { error });
  return (
    <View style={[styles.fill, { backgroundColor: c.bg }]}>
      <PushedHeader
        title={opened?.app.name ?? ""}
        subtitle={opened?.app.draft ? t("workspaceApps.draft") : undefined}
      />
      {opened?.standing.reason === "workspace_hold" ? (
        <View style={[styles.strip, { backgroundColor: c.plate }]} accessibilityRole="alert">
          <Icon name="pause" size={16} color={c.ink2} />
          <Text variant="footnote" tone="ink2" style={styles.fill}>
            {t("workspaceApps.onHold", { workspace: org?.name ?? "" })}
          </Text>
        </View>
      ) : null}
      {opened?.page ? (
        <AppFrame key={opened.app.id} opened={{ ...opened, page: opened.page }} at={at} />
      ) : why ? (
        <EmptyState size="page" icon={why.lock ? "lock" : "info"} title={why.title} subtitle={why.line} />
      ) : error ? (
        <LoadFailed size="page" onRetry={() => void refetch()} />
      ) : (
        <PageBones />
      )}
    </View>
  );
}

/**
 * The app's page in a web view apart from the app (`ISOLATED_WEB_VIEW`), behind the policy its document starts with. It
 * reaches the app by messages alone, which `useAppFrame` weighs.
 */
function AppFrame({ opened, at }: { opened: Opened; at?: string }) {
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
    post: (text) =>
      web.current?.injectJavaScript(`window.__agentesHost&&window.__agentesHost(${JSON.stringify(text)});true;`),
    go: (route) => setRoutes((now) => moveTo(now, route, Date.now())),
    back,
    open: (kind, id) =>
      void appOpenPath(api, orgId, kind, id).then((path) => {
        const href = path && ownLinkHref(serverUrl() + path, serverUrl(), orgId);
        if (href) router.push(href);
      }),
    copy: (text) =>
      void Clipboard.setStringAsync(text).then(
        (copied) => copied && toast({ title: t("common.copied"), icon: "check" }),
        () => toast({ title: t("common.unknownError"), icon: "x" }),
      ),
  });
  const { document, stage, dimmed, hear, undim, retry } = frame;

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
    const dim = (color: string) => (dimmed && !IOS ? mixHex("#000000", color, scheme === "dark" ? 0.5 : 0.32) : color);
    return {
      // The iPhone's own swipe takes the whole screen away, whatever the route.
      gestureEnabled: !held,
      headerStyle: { backgroundColor: dim(c.bg) },
      headerTintColor: dim(c.ink),
      headerTitleStyle: barTitleStyle(dim(c.ink)),
    };
  }, [held, dimmed, scheme, c.bg, c.ink]);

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
        frame.pressed();
        setRoutes((now) => (now.touched ? now : { ...now, touched: true }));
      }}
    >
      <Stack.Screen options={bar} />
      {document === null ? null : (
        <WebView
          key={document.opening}
          ref={web}
          source={{ html: document.html }}
          {...ISOLATED_WEB_VIEW}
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
  scrim: { position: "absolute", top: 0, left: 0, right: 0 },
});
