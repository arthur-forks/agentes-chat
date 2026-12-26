import {
  keys,
  type Message,
  useApi,
  useAppConversation,
  useAskBuilderToFix,
  type WorkspaceAppFixAsk,
} from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { useQueryClient } from "@tanstack/react-query";
import { useIsFocused } from "expo-router";
import { useCallback, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { ScrollView, StyleSheet, View } from "react-native";
import { Button, EmptyState, type HeaderAction, SCREEN_X, useToast } from "@/ui";
import { router } from "@/ui/navigation";
import { SPACE } from "@/ui/rhythm";
import { chatHref } from "../../links/logic";
import { useConnection, useOrgId } from "../../shared/hooks";
import { AppText } from "../ActivityParts";
import { useBackOnTop } from "../AppFrame";
import { setAppAbout } from "./store";

/*
 * An app's own conversation from its screens on the phone (ADR 0412 §12): the phone's conversation, pushed over the app.
 * An element of the page is marked on the web alone.
 */

const TALK_EVENTS: ReadonlySet<string> = new Set(["message.created", "agent.thinking", "agent.run", "run.finished"]);
/** A burst of them (an agent's steps) reads how many there are once. */
const REFRESH_MS = 1000;

/** Where the message that "Ask the builder to fix it" posted is. */
export const openAppMessage = ({ channelId, threadId, id }: Message) => router.push(chatHref(channelId, threadId, id));

/**
 * The conversation of an app that is open, for whoever `reads` it. `page`: the one that is open, which the conversation
 * opens about. `begins`: one that nobody wrote in yet can still begin. `at`: a message an address names, or "open": it is pushed over the app once, as the app opens.
 */
export function useAppTalk(
  app: { id: string; name: string } | undefined,
  {
    reads,
    begins = true,
    page,
    at,
  }: {
    reads: boolean;
    begins?: boolean;
    page: { version: number; test: boolean } | null;
    at?: string | undefined;
  },
): { action: HeaderAction | null; onRoute: (route: string) => void } {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const id = app?.id ?? "";
  const { talk, error } = useAppConversation(orgId, id, { reads, open: false });
  const route = useRef("/");
  const onRoute = useCallback((now: string) => {
    route.current = now;
  }, []);

  const again = useCallback(() => {
    if (reads) void qc.invalidateQueries({ queryKey: keys.appConversation(orgId, id) });
  }, [reads, qc, orgId, id]);
  useBackOnTop(again);
  const connection = useConnection();
  const inView = useIsFocused();
  const channelId = (reads && inView && talk?.conversation?.channelId) || null;
  useEffect(() => {
    if (!channelId) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const off = connection?.subscribe(channelId, ({ type }) => {
      if (!TALK_EVENTS.has(type) || timer) return;
      timer = setTimeout(() => {
        timer = null;
        again();
      }, REFRESH_MS);
    });
    return () => {
      off?.();
      if (timer) clearTimeout(timer);
    };
  }, [channelId, connection, again]);

  // A second press while the first is still making it would push it twice.
  const opening = useRef(false);
  const open = async (messageId?: string) => {
    if (!app || opening.current) return;
    opening.current = true;
    try {
      const where = talk?.conversation ?? (await api.workspaceApps.openConversation(orgId, id)).conversation;
      if (!where) return;
      setAppAbout(
        where.channelId,
        page && !messageId
          ? { appId: id, name: app.name, route: route.current, version: page.version, test: page.test, mark: null }
          : null,
      );
      router.push(chatHref(where.channelId, where.rootId, messageId));
    } catch (error) {
      toast({ title: errorText(t, error), icon: "x" });
    } finally {
      opening.current = false;
    }
  };
  const opens = useRef(at);
  const latest = useRef(open);
  latest.current = open;
  const known = reads && talk !== null;
  useEffect(() => {
    if (!known || !opens.current) return;
    const message = opens.current;
    opens.current = undefined;
    void latest.current(message === "open" ? undefined : message);
  }, [known]);
  // Asked for by an address, it doesn't stay unsaid that it can't be read. Its button in the bar reads it again.
  const failed = reads && talk === null && error !== null;
  const says = useRef(() => {});
  says.current = () => toast({ title: errorText(t, error), icon: "x" });
  useEffect(() => {
    if (failed && opens.current) says.current();
  }, [failed]);

  if (!reads || !(begins || talk?.conversation)) return { action: null, onRoute };
  const title = t("workspaceApps.talk.title");
  const unread = talk?.unread ?? 0;
  const mentions = talk?.mentions ?? 0;
  return {
    onRoute,
    action: {
      icon: "chat",
      sf: "bubble.left",
      label: title,
      onPress: () => void open(),
      ...(unread > 0
        ? {
            badge: { count: unread, ...(mentions > 0 ? { tone: "amber" as const } : {}) },
            accessibilityLabel: `${title}, ${t("shell.unread", { count: unread })}`,
          }
        : {}),
    },
  };
}

/** The app's own conversation as its screens here read it. `app`: null, and nothing is asked. */
const useTalkOf = (app: string | null) =>
  useAppConversation(useOrgId(), app ?? "", { reads: app !== null, open: false }).talk;
/** The agent that builds an app now, for whoever reads the app's own conversation, and while the app may change. */
export function useAppBuilder(app: string | null) {
  const talk = useTalkOf(app);
  return talk && !talk.isArchived ? talk.builder : null;
}
/** Whether a conversation is of an app that is archived: nothing more is written in it. */
export const useAppClosed = (app: string | null) => useTalkOf(app)?.isArchived === true;

/** "Ask Iris to fix it" (ADR 0412 §13): a press posts in the app's own conversation, as the person, with what failed. */
export function AskBuilder({ app, ask }: { app: string; ask: WorkspaceAppFixAsk }) {
  const { t } = useTranslation();
  const toast = useToast();
  const builder = useAppBuilder(app);
  const fix = useAskBuilderToFix(useOrgId(), app);
  if (!builder) return null;
  return (
    <Button
      variant="primary"
      wrap
      loading={fix.isPending}
      // Once is enough for one failure: the builder has it by then.
      disabled={fix.isSuccess}
      label={t("workspaceApps.test.askBuilder", { name: builder.name })}
      onPress={() =>
        fix.mutate(ask, {
          onSuccess: openAppMessage,
          onError: (error) => toast({ title: errorText(t, error), icon: "x" }),
        })
      }
    />
  );
}

/** An app's page that broke before it drew anything, for whoever may have it changed: how it broke, and the way to ask. */
export function BrokenPage({
  app: { id, name },
  page,
  why,
  onRetry,
}: {
  app: { id: string; name: string };
  page: { route: string; version: number; test: boolean };
  why: string | null;
  onRetry: () => void;
}) {
  const { t } = useTranslation();
  return (
    <ScrollView contentContainerStyle={styles.broken}>
      <EmptyState
        size="panel"
        icon="info"
        title={t("workspaceApps.states.failed.title", { name })}
        subtitle={why ? undefined : t("workspaceApps.states.failed.line")}
        action={
          <View style={styles.acts}>
            <AskBuilder app={id} ask={{ page }} />
            <Button variant="secondary" label={t("common.retry")} onPress={onRetry} />
          </View>
        }
      />
      {why ? <AppText text={why} /> : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  broken: { paddingHorizontal: SCREEN_X, paddingBottom: SPACE[6] },
  acts: { gap: SPACE[2], alignItems: "center" },
});
