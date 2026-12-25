import { APP_PAGE_PRESS_MS } from "@agenteschat/adapters/app-guards";
import { useApi, useAppPageSeen } from "@agenteschat/client";
import { type AppPages, type AppPlaying, useAppFrame, useKitTexts } from "@agenteschat/client/lib/workspace-app-host";
import { type AppWithPage, appOpenPath, appPageDocument } from "@agenteschat/client/lib/workspace-app-page";
import { Stack, useIsFocused, usePreventRemove } from "expo-router";
import { HeaderHeightContext } from "expo-router/react-navigation";
import { type ReactNode, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Platform, Pressable, type StyleProp, StyleSheet, View, type ViewStyle } from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import { useKeyboardHandler } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { FullWindowOverlay } from "react-native-screens";
import { WebView } from "react-native-webview";
import { scheduleOnRN } from "react-native-worklets";
import { useScreenReaderOn } from "@/lib/screen-reader";
import { serverUrl } from "@/lib/server";
import { INACTIVE_GRACE_MS, useAppActive } from "@/lib/useAppActive";
import { useOrg } from "@/providers/org";
import {
  ACT_LINE,
  Button,
  EmptyState,
  type HeaderAction,
  Icon,
  type IconName,
  SCREEN_X,
  Text,
  TO_END,
  useTheme,
  useToast,
} from "@/ui";
import { barTitleStyle, router } from "@/ui/navigation";
import { SPACE } from "@/ui/rhythm";
import { ISOLATED_WEB_VIEW } from "../blocks/logic";
import { mixHex } from "../dashboards/logic";
import { PageBones } from "../files/PageBones";
import { ownLinkHref } from "../links/app-links";
import { appAccountHref, appLendHref } from "../links/logic";
import { LoadFailed } from "../shared/FirstUse";
import { useColors } from "../shared/hooks";
import { copyText, PushedHeader } from "../shared/parts";
import { keptKitFile } from "./kit-files";
import { usePageFiles } from "./page-files";
import { usePageSound } from "./page-sound";
import { moveTo, shownRoute, startRoutes, stepBack, stripGoesBack } from "./routes";

const IOS = Platform.OS === "ios";
/** How wide the strip along the iPhone's edge is (ADR 0410 §11). */
const STRIP = 24;

/** What the page holds of the screen while a step back is its own: `undim` where it is a dialog's. */
export interface Held {
  undim: (() => void) | null;
}

/**
 * The screen an app's page is on: its bar, what the product says over the page (`says`), and the page under them, whose
 * open dialog takes them all into its tone. `held`: what the page holds of the screen now.
 */
export function AppPageScreen({
  title,
  subtitle,
  actions = [],
  held,
  says,
  children,
}: {
  title: string;
  subtitle?: string | undefined;
  actions?: HeaderAction[];
  held: Held | null;
  says: ReactNode;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const c = useColors();
  const undim = held?.undim;
  // The iPhone has a scrim over its bar; elsewhere the bar itself takes the scrim's tone.
  const tinted = Boolean(undim) && !IOS;
  // Set on every screen this can be, the ones without the page too: the navigator keeps what a screen last gave it.
  const bar = useMemo(() => {
    const dim = (color: string) => (tinted ? under(c.scrim, color) : color);
    return {
      // The iPhone's own swipe takes the whole screen away, whatever the route.
      gestureEnabled: !held,
      headerStyle: { backgroundColor: dim(c.bg) },
      headerTintColor: dim(c.ink),
      headerTitleStyle: barTitleStyle(dim(c.ink)),
    };
  }, [held, tinted, c.bg, c.ink, c.scrim]);
  return (
    <View style={[styles.fill, { backgroundColor: c.bg }]}>
      <PushedHeader
        title={title}
        subtitle={subtitle}
        {...(tinted ? { titleColor: under(c.scrim, c.ink), subtitleColor: under(c.scrim, c.muted) } : {})}
        {...(actions.length > 0
          ? { actions: actions.map((one) => ({ ...one, disabled: tinted || one.disabled === true })) }
          : {})}
      />
      <Stack.Screen options={bar} />
      <View
        accessibilityElementsHidden={Boolean(undim)}
        importantForAccessibility={undim ? "no-hide-descendants" : "auto"}
      >
        {says}
        {undim ? <Scrim onPress={undim} style={StyleSheet.absoluteFill} /> : null}
      </View>
      {undim && IOS ? <BarScrim onPress={undim} label={t("common.close")} /> : null}
      {children}
    </View>
  );
}

/** Back from a screen over this one, where the person may have changed what its page uses of theirs. */
export function useBackOnTop(back: () => void) {
  const onTop = useIsFocused();
  const wasOnTop = useRef(onTop);
  useEffect(() => {
    if (onTop && !wasOnTop.current) back();
    wasOnTop.current = onTop;
  }, [onTop, back]);
}

/**
 * The app's page in a web view apart from the app (`ISOLATED_WEB_VIEW`), behind the policy its document starts with. It
 * reaches the app by messages alone, which `useAppFrame` weighs.
 */
export function AppFrame({
  opened,
  at,
  pages,
  onRefused,
  onHeld,
  onRoute,
  accountsOf = opened.app.id,
  playing,
  shown,
  broken,
}: {
  opened: AppWithPage;
  at?: string;
  pages: AppPages | undefined;
  onRefused: () => void;
  onHeld: (held: Held | null) => void;
  /** Hears each route the page shows. */
  onRoute?: (route: string) => void;
  /** The app whose accounts it asks people for, by its id: a test has none of its own. */
  accountsOf?: string | undefined;
  /** Of a page opened as a test, what its host plays of it (ADR 0412 §9). */
  playing?: AppPlaying;
  /** Another look or language than the person's own. */
  shown?: { theme?: "light" | "dark" | null; language?: string | null };
  /** In place of what is said where the page left nothing to look at. `why`: its code's own words. */
  broken?: ((why: string | null, retry: () => void, route: string) => ReactNode) | undefined;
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
  const route = shownRoute(routes);
  useEffect(() => onRoute?.(route), [onRoute, route]);
  const language = shown?.language ?? i18n.language;

  const onTop = useIsFocused();
  // What a glance away doesn't stop: the connection stays through it too.
  const inFront = useAppActive(INACTIVE_GRACE_MS);
  useAppPageSeen(orgId, opened.app.id, onTop && inFront ? route : null);
  const keyboard = useKeyboardOver(onTop);
  const reader = useScreenReaderOn();
  const touchedAt = useRef(Number.NEGATIVE_INFINITY);
  /** The person is in the page: by itself, or from under another screen, it neither opens nor copies anything. */
  // A screen reader presses inside the web view, where no touch is seen from here.
  const asked = () => onTop && (reader || performance.now() - touchedAt.current < APP_PAGE_PRESS_MS);

  const { file, pick, record } = usePageFiles(opened.app, asked);
  const player = usePageSound(opened.app, asked, (sound) => frame.sound(sound));
  const files = useKitTexts(
    opened.page.kit,
    useCallback((path: string) => keptKitFile(api, path), [api]),
  );
  const frame = useAppFrame(opened, files.kit, {
    orgId,
    t: i18n.getFixedT(language),
    language,
    // Every language is whole here (ADR 0122): English is not read for a word it lacks.
    strings: { own: i18n.getResourceBundle(language, "translation") ?? {}, english: {} },
    look: { theme: shown?.theme ?? (scheme === "dark" ? "dark" : "light"), accent: org?.accent ?? null },
    route,
    // The keyboard stands where the phone's own bar was.
    inset: keyboard ? 0 : insets.bottom,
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
    connect: (account) => {
      if (asked()) router.push(appAccountHref(accountsOf, account));
    },
    review: (what) => {
      if (asked()) router.push(appLendHref(accountsOf, what));
    },
    file,
    pick,
    record,
    sound: player.sound,
    playing,
  });
  const { document, stage, hear, left, undim, retry } = frame;
  const showing = !files.failed && stage !== "failed";
  // What an earlier document of the page played ends with it: the new one shows none of it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `document` and `showing` are why it runs
  useEffect(() => player.stop, [document, showing, player.stop]);
  // Another screen over this one has a bar of its own.
  const dimmed = showing && frame.dimmed && onTop;
  const held = dimmed || (showing && routes.stack.length > 1);
  const html = useMemo(() => document && appPageDocument(document.parts), [document]);

  // Back closes what the page has open over itself, then goes back inside the app, and only then leaves it (ADR 0410 §11).
  const stepOut = () => (dimmed ? undim() : back());
  usePreventRemove(held, ({ data, repeat }) => {
    const { type, payload } = data.action as { type: string; payload?: { count?: number } };
    // Anything but one step back takes the person somewhere else: it goes through.
    if (type !== "GO_BACK" && !(type === "POP" && (payload?.count ?? 1) === 1)) return repeat();
    stepOut();
  });
  const close = useRef(undim);
  close.current = undim;
  useLayoutEffect(() => {
    if (!held) return;
    onHeld({ undim: dimmed ? () => close.current() : null });
    return () => onHeld(null);
  }, [held, dimmed, onHeld]);

  if (files.failed) return <LoadFailed size="page" onRetry={files.retry} />;
  if (stage === "failed")
    return broken ? (
      broken(frame.broke, retry, route)
    ) : (
      <EmptyState
        size="page"
        icon="info"
        title={t("workspaceApps.states.failed.title", { name: opened.app.name })}
        subtitle={t("workspaceApps.states.failed.line")}
        action={<Button variant="primary" label={t("common.retry")} onPress={retry} />}
      />
    );
  return (
    <View style={styles.fill}>
      <View
        style={[styles.fill, { paddingBottom: keyboard }]}
        onTouchStart={() => {
          touchedAt.current = performance.now();
          frame.pressed();
          setRoutes((now) => (now.touched ? now : { ...now, touched: true }));
        }}
      >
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
            // With its own handling of the keyboard on top of ours the iPhone's web view goes blank.
            removeIosKeyboardObserver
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
      </View>
      {/* Beside the page: a finger on it is no press in the page. */}
      {held && IOS ? <EdgeStrip onBack={stepOut} /> : null}
    </View>
  );
}

/**
 * How much of the screen the keyboard takes, 0 while it is down or belongs to a screen over this one. Read as it starts
 * to move, when the phone says where it is going, and again where it stopped: the page isn't laid out on its way.
 */
function useKeyboardOver(onTop: boolean) {
  const [height, setHeight] = useState(0);
  useKeyboardHandler(
    {
      onStart: (e) => {
        "worklet";
        scheduleOnRN(setHeight, e.height);
      },
      onEnd: (e) => {
        "worklet";
        scheduleOnRN(setHeight, e.height);
      },
    },
    [],
  );
  return onTop ? height : 0;
}

/**
 * The strip along the iPhone's edge that takes the system's swipe's place while a step back is the page's own. Over the
 * page, which would take the finger for itself.
 */
function EdgeStrip({ onBack }: { onBack: () => void }) {
  const pan = usePanGesture({
    // Read once, as the finger lifts.
    runOnJS: true,
    activeOffsetX: [-10, 10],
    maxPointers: 1,
    onDeactivate: (e) => {
      if (!e.canceled && stripGoesBack(e.translationX * TO_END, e.velocityX * TO_END)) onBack();
    },
  });
  return (
    <GestureDetector gesture={pan}>
      <View style={styles.strip} />
    </GestureDetector>
  );
}

/** A colour of the bar's under the scrim, whose own colour is `rgba()`: Android's bar takes no view over it. */
function under(scrim: string, color: string): string {
  const [r = 0, g = 0, b = 0, share = 0] = (scrim.match(/[\d.]+/g) ?? []).map(Number);
  return mixHex(`#${[r, g, b].map((part) => part.toString(16).padStart(2, "0")).join("")}`, color, share);
}

/** The tone of the dialog open in the page over what stands above it: a press on it closes the dialog. */
function Scrim({ onPress, label, style }: { onPress: () => void; label?: string; style: StyleProp<ViewStyle> }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={[style, { backgroundColor: colors.scrim }]}
    />
  );
}

/** That tone over the iPhone's bar: its button and the status icons with it. */
function BarScrim({ onPress, label }: { onPress: () => void; label: string }) {
  const height = useContext(HeaderHeightContext) ?? 0;
  return (
    // A screen reader still reaches the dialog in the page, which the overlay would keep it from.
    <FullWindowOverlay unstable_accessibilityContainerViewIsModal={false}>
      <Scrim onPress={onPress} label={label} style={[styles.overBar, { height }]} />
    </FullWindowOverlay>
  );
}

/** A line of the product's over the page, its press beside it where both fit. */
export function Strip({ icon, line, children }: { icon: IconName; line: string; children?: ReactNode }) {
  const c = useColors();
  return (
    <View style={[styles.line, { backgroundColor: c.plate }]} accessibilityRole="alert">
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

const styles = StyleSheet.create({
  line: {
    flexDirection: "row",
    gap: SPACE[2],
    paddingLeft: SCREEN_X,
    paddingRight: SPACE[2],
    paddingVertical: SPACE[1],
  },
  sign: { paddingTop: SPACE[2] },
  said: { flex: 1, alignItems: "center", columnGap: SPACE[2] },
  words: { paddingVertical: SPACE[2] },
  fill: { flex: 1 },
  overBar: { position: "absolute", top: 0, left: 0, right: 0 },
  strip: { position: "absolute", top: 0, bottom: 0, start: 0, width: STRIP },
});
