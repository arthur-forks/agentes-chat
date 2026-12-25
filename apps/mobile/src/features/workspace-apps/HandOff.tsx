import {
  type BrowserFrame,
  type WorkspaceAppHandOffPage as Handed,
  type HandOffAct,
  useApi,
  useAppHandOff,
  useHandOffActs,
  useWorkspaceAppExecution,
  type WorkspaceAppBrowserLook,
} from "@agenteschat/client";
import { errorText, isGone } from "@agenteschat/client/lib/errors";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import {
  type BrowserSight,
  heldLine,
  useBrowserPresses,
  useBrowserSight,
} from "@agenteschat/client/lib/workspace-app-hand-offs";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Button, EmptyState, SkeletonList, Text, useToast } from "@/ui";
import { SCREEN_X, SPACE } from "@/ui/rhythm";
import { browserTyping, FrameView, TypeBar } from "../browser/parts";
import { ZoomScreen } from "../calls/ZoomScreen";
import { SettingsPage } from "../settings/parts";
import { LoadFailed } from "../shared/FirstUse";
import { useColors, useOrgId } from "../shared/hooks";
import { PushedHeader } from "../shared/parts";
import { useHandOffWords } from "./HandOffCard";

const nothing = () => {};
const PICTURE_RADIUS = 14;

/**
 * A page of an app's browser that waits for a person (ADR 0411 §10), as the web's: what is to be done there, on which
 * computer and until when, the way to take control, and then the page itself until they say how it went.
 */
export function AppHandOffScreen({ id }: { id: string }) {
  const { t } = useTranslation();
  const { data, error, refetch } = useAppHandOff(useOrgId(), id);
  if (data) return <HandOff handOff={data} />;
  return (
    <SettingsPage title={t("browser.title")}>
      {isGone(error) ? (
        <EmptyState size="inline" title={t("common.gone")} />
      ) : error ? (
        <LoadFailed onRetry={() => void refetch()} />
      ) : (
        <SkeletonList rows={3} />
      )}
    </SettingsPage>
  );
}

function HandOff({ handOff }: { handOff: Handed }) {
  const { t } = useTranslation();
  const toast = useToast();
  const { mutate, isPending, variables } = useHandOffActs(useOrgId(), handOff.id);
  const { title, where, now, waits } = useHandOffWords(handOff);
  const button = (what: HandOffAct, label: string, variant: "primary" | "secondary") => (
    <Button
      variant={variant}
      wide
      label={label}
      disabled={isPending}
      loading={isPending && variables === what}
      onPress={() => mutate(what, { onError: (error) => toast({ title: errorText(t, error), icon: "x" }) })}
    />
  );
  const bottom = waits ? (
    button("take", t("desktop.takeover"), "primary")
  ) : handOff.mine ? (
    <View style={styles.ends}>
      <View style={styles.pair}>
        <View style={styles.half}>{button("leave", t("call.leave"), "secondary")}</View>
        <View style={styles.half}>{button("given_up", t("browser.inCard.giveUp"), "secondary")}</View>
      </View>
      {button("done", t("browser.inCard.done"), "primary")}
    </View>
  ) : undefined;
  return (
    <SettingsPage title={t("browser.title")} locked={isPending} bottom={bottom}>
      <View style={styles.page}>
        <View style={styles.said}>
          <Text variant="cardTitle">{title}</Text>
          <Text variant="body">{handOff.doing}</Text>
          {[where, now].map((line) =>
            line ? (
              <Text key={line} variant="footnote" tone="muted">
                {line}
              </Text>
            ) : null,
          )}
        </View>
        {handOff.mine ? <InHand id={handOff.id} app={handOff.app.name} /> : null}
      </View>
    </SettingsPage>
  );
}

/** The page while I have control of it. */
function InHand({ id, app }: { id: string; app: string }) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const api = useApi();
  const toast = useToast();
  const { refetch } = useAppHandOff(orgId, id);
  const sight = useBrowserSight(id, (not) => api.workspaceApps.lookAtHandOff(orgId, id, not));
  const over = sight.over !== null;
  // Somebody has it by now, or it is over: the screen says which.
  useEffect(() => {
    if (over) void refetch();
  }, [over, refetch]);
  const press = useBrowserPresses((does) => api.workspaceApps.pressOnHandOff(orgId, id, does), {
    kept: () => toast({ title: t("workspaceApps.handOff.typed"), icon: "lock" }),
    failed: (error) => {
      toast({ title: errorText(t, error), icon: "x" });
      void refetch();
    },
  });
  if (over) return null;
  const typing = browserTyping(
    (events) => void press({ events }),
    () => toast({ title: t("desktop.clipboard.tooLong", agentGrammar(app)), icon: "x" }),
  );
  return (
    <>
      <Sight sight={sight} app={app}>
        {(look) => (
          <Page look={look} send={sight.away ? undefined : (events) => void press({ events })} edge={PICTURE_RADIUS} />
        )}
      </Sight>
      {sight.look ? (
        <>
          <View style={styles.start}>
            <Button
              variant="secondary"
              size="sm"
              label={t("browser.inCard.navBack")}
              onPress={() => void press({ events: [], back: true })}
            />
          </View>
          <TypeBar {...typing} />
          <Text variant="footnote" tone="muted">
            {t("workspaceApps.handOff.typed")}
          </Text>
        </>
      ) : null}
    </>
  );
}

/** One of an app's browsers, watched (ADR 0411 §10): over the whole screen, view only, and a pinch goes closer. */
export function AppWatchScreen({ app, execution, visit }: { app: string; execution: string; visit: string }) {
  const { t, i18n } = useTranslation();
  const orgId = useOrgId();
  const api = useApi();
  const c = useColors();
  const insets = useSafeAreaInsets();
  const [size, setSize] = useState({ width: 0, height: 0 });
  const sight = useBrowserSight(visit, (not) => api.workspaceApps.lookAtVisit(orgId, app, visit, not));
  const its = useWorkspaceAppExecution(orgId, app, execution).data;
  const name = its?.app.name ?? app;
  const one = its?.browsers?.find(({ id }) => id === visit);
  const held = one && heldLine(t, i18n.language, one);
  return (
    <View style={[styles.fill, { backgroundColor: c.bg }]}>
      <PushedHeader title={t("browser.live.watching", { name })} />
      <View style={[styles.watch, { paddingBottom: insets.bottom + SPACE[2] }]}>
        {held ? (
          <Text variant="footnote" tone="muted">
            {held}
          </Text>
        ) : null}
        {sight.over ? (
          <EmptyState title={t("browser.live.ended", { name })} />
        ) : (
          <Sight sight={sight} app={name} fill>
            {(look) => (
              <View
                style={styles.stage}
                onLayout={(e) => setSize({ width: e.nativeEvent.layout.width, height: e.nativeEvent.layout.height })}
              >
                <ZoomScreen size={size} shape={look.width / look.height} label={look.title || look.host}>
                  <Page look={look} fill />
                </ZoomScreen>
              </View>
            )}
          </Sight>
        )}
      </View>
    </View>
  );
}

/** Which site a browser is on, over what it shows, and why it shows nothing. */
function Sight({
  sight: { look, hidden, away },
  app,
  fill = false,
  children,
}: {
  sight: BrowserSight;
  app: string;
  fill?: boolean;
  children: (look: WorkspaceAppBrowserLook) => ReactNode;
}) {
  const { t } = useTranslation();
  if (hidden) return <EmptyState icon="eyeoff" title={t("browser.inCard.hiddenHelp", agentGrammar(app))} />;
  if (!look) return <SkeletonList rows={3} />;
  return (
    <View style={[styles.sight, fill && styles.fill]}>
      <Text variant="footnote" tone="muted">
        <Text variant="footnote" style={styles.host}>
          {look.host}
        </Text>
        {look.title ? ` ${look.title}` : ""}
      </Text>
      {children(look)}
      {away ? (
        <Text variant="footnote" tone="muted" accessibilityLiveRegion="polite">
          {t("browser.live.reconnecting")}
        </Text>
      ) : null}
    </View>
  );
}

type Send = Parameters<typeof FrameView>[0]["onInput"];
/** One picture of the page. `send`: whoever looks has control. `fill`: as large as where it stands, not as itself. */
function Page({
  look,
  send,
  edge,
  fill = false,
}: {
  look: WorkspaceAppBrowserLook;
  send?: Send | undefined;
  edge?: number;
  fill?: boolean;
}) {
  const { width, height, data, title } = look;
  const frame = useMemo(
    (): BrowserFrame => ({
      ...{ agentId: "", seq: 0, data },
      metadata: { deviceWidth: width, deviceHeight: height, title },
    }),
    [data, width, height, title],
  );
  return (
    <View style={fill ? styles.fill : [styles.picture, { aspectRatio: width / height }]}>
      <FrameView
        frame={frame}
        enabled={send !== undefined}
        onInput={send ?? nothing}
        {...(edge === undefined ? {} : { edge })}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  page: { gap: SPACE[4] },
  said: { gap: SPACE[1] },
  sight: { gap: SPACE[2] },
  picture: { width: "100%", borderRadius: PICTURE_RADIUS, overflow: "hidden" },
  host: { fontWeight: "600" },
  start: { alignItems: "flex-start" },
  watch: { flex: 1, gap: SPACE[2], paddingHorizontal: SCREEN_X, paddingTop: SPACE[2] },
  stage: { flex: 1, overflow: "hidden" },
  ends: { gap: SPACE[2] },
  pair: { flexDirection: "row", gap: SPACE[2] },
  half: { flex: 1 },
});
