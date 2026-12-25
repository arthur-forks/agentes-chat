import { type AppMessageRef, keys, useAppConversation, useThreadMessages } from "@agenteschat/client";
import type { AppMarked, PlacesSaid } from "@agenteschat/client/lib/workspace-app-bridge";
import { appCommentsOf, appPinsOf, isOnRoute, nextMark } from "@agenteschat/client/lib/workspace-app-conversation";
import type { AppMarks } from "@agenteschat/client/lib/workspace-app-host";
import { Button } from "@agenteschat/ui";
import { useRouter } from "@tanstack/react-router";
import { type ReactNode, type RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ErrorState } from "@/components/Loading";
import { LIVE_TALK_DOCKED, TalkButton, TalkPanel, useTalkLive } from "@/components/live/FileConversation";
import { COMPACT_QUERY, useMediaQuery } from "@/components/NavDrawer";
import { useOrg } from "@/components/org-context";
import { SidePanel } from "@/components/SidePanel";
import { AppPins, MarksBar } from "./AppPins";
import { type AppAsked, type AppTalk, AppTalkContext, type OpensTalk } from "./talk";

/** What an app's frame needs so that comments stand on its page. */
export interface AppMarking extends AppMarks {
  /** Brings a marked element into sight, once the frame is there. */
  handle: RefObject<((path: string) => void) | null>;
  /** Drawn over the frame, and under it. */
  pins: ReactNode;
  bar: ReactNode;
}
interface Asked {
  page: boolean;
  version: boolean;
  mark: (AppMarked & { route: string }) | null;
}
/** How long a page that has only just moved is asked again for the element of the comment that was opened. */
const REVEAL_EVERY_MS = 250;
const REVEAL_TRIES = 20;

/**
 * An app's own conversation beside its page (ADR 0412 §12), for whoever `reads` it: the buttons of the app's header, the
 * panel, and the comments on the page. `begins`: one that nobody wrote in yet can still begin. `page`: the one that is open, live or as a test, `marks` where it can be marked.
 */
export function useAppBeside({
  app,
  reads,
  begins = true,
  page,
  route,
  go,
}: {
  app: { id: string; name: string } | null;
  reads: boolean;
  begins?: boolean;
  page: { version: number; test: boolean; marks: boolean } | null;
  route: string;
  go: (route: string) => void;
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const { history } = useRouter();
  const docked = useMediaQuery(LIVE_TALK_DOCKED);
  const compact = useMediaQuery(COMPACT_QUERY);
  const id = app?.id ?? "";

  const [chosen, setOpen] = useState(false);
  const open = chosen && reads;
  const [asked, setAsked] = useState<Asked | null>(null);
  const [focused, setFocused] = useState(0);
  const [marking, setMarking] = useState(false);
  /** The message whose comment is open, and the one the conversation scrolls to: set again to scroll there again. */
  const [focus, setFocus] = useState<string | null>(null);
  const [jump, setJump] = useState<string | undefined>();
  const [showsResolved, setShowsResolved] = useState(false);
  /** Where the conversation covers the page: its comments stay on it for a while without it. */
  const [following, setFollowing] = useState(false);
  const [places, setPlaces] = useState<PlacesSaid | null>(null);
  const [revealing, setRevealing] = useState<{ path: string } | null>(null);
  const handle = useRef<((path: string) => void) | null>(null);

  const of = useRef(id);
  if (of.current !== id) {
    of.current = id;
    if (asked) setAsked(null);
    if (focus) setFocus(null);
    if (chosen) setOpen(false);
  }

  const { talk, error, retry } = useAppConversation(org.id, id, { reads: reads && Boolean(id), open });
  const at = talk?.conversation ?? null;
  useTalkLive(keys.appConversation(org.id, id), reads ? at?.channelId : null);

  const pinned = Boolean(reads && page?.marks && (marking || (docked ? open : following)));
  const messages = useThreadMessages(org.id, open || pinned ? at?.channelId : undefined, at?.rootId ?? "");
  const comments = useMemo(() => appCommentsOf(messages.data), [messages.data]);
  const pins = useMemo(
    () => (pinned ? appPinsOf(comments, { route, focus, resolved: showsResolved }) : []),
    [pinned, comments, route, focus, showsResolved],
  );

  const show = useCallback((message?: string) => {
    setOpen(true);
    setFollowing(false);
    if (!message) return;
    setFocus(message);
    setJump(undefined);
    requestAnimationFrame(() => setJump(message));
  }, []);
  const close = useCallback(() => {
    setOpen(false);
    setAsked(null);
    setFocus(null);
    setJump(undefined);
    setFollowing(false);
  }, []);
  const ask = (mark: Asked["mark"]) => {
    setAsked({ page: true, version: true, mark });
    setFocus(null);
    setOpen(true);
    setFocused((n) => n + 1);
  };
  const mark = useCallback(() => {
    setMarking(true);
    if (!docked) setOpen(false);
  }, [docked]);
  const stop = useCallback(() => {
    setMarking(false);
    if (!docked) setOpen(true);
  }, [docked]);

  // An address that opens the app with its conversation says so once: going back to it later opens the app alone.
  const opens = (history.location.state as OpensTalk).appTalk;
  useEffect(() => {
    if (!opens || !reads) return;
    const { appTalk: _, ...rest } = history.location.state as OpensTalk & object;
    history.replace(history.location.href, rest as never);
    show(opens === true ? undefined : opens);
  }, [opens, reads, history, show]);

  useEffect(() => {
    if (!marking) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      stop();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [marking, stop]);

  useEffect(() => {
    if (!revealing) return;
    let tries = 0;
    const scroll = () => {
      handle.current?.(revealing.path);
      if (++tries >= REVEAL_TRIES) setRevealing(null);
    };
    scroll();
    const every = setInterval(scroll, REVEAL_EVERY_MS);
    return () => clearInterval(every);
  }, [revealing]);
  useEffect(() => {
    if (revealing && places?.places[revealing.path]) setRevealing(null);
  }, [revealing, places]);

  const reveal = useCallback(
    (ref: AppMessageRef, message: string) => {
      if (!page) return;
      setFocus(message);
      if (!isOnRoute(ref, route)) {
        setPlaces(null);
        go(ref.route ?? "/");
      }
      if (ref.mark) setRevealing({ path: ref.mark.path });
      if (docked) return;
      setOpen(false);
      setFollowing(true);
    },
    [page, route, go, docked],
  );

  const marked = asked?.mark;
  const about = useMemo((): AppMessageRef | null => {
    if (!asked || !page || !app) return null;
    const its = {
      route: asked.mark?.route ?? (asked.page ? route : null),
      version: asked.version ? page.version : null,
      mark: asked.mark && { path: asked.mark.path, words: asked.mark.words, number: nextMark(comments) },
    };
    return its.route || its.version || its.mark ? { appId: app.id, name: app.name, test: page.test, ...its } : null;
  }, [asked, page, app, route, comments]);
  const drop = useCallback(
    (what: AppAsked) => setAsked((now) => now && { ...now, ...(what === "mark" ? { mark: null } : { [what]: false }) }),
    [],
  );
  const sent = useCallback(() => setAsked(null), []);
  const beside = useMemo(
    (): AppTalk | null =>
      talk && {
        appId: id,
        said: talk,
        rootId: talk.conversation?.rootId ?? null,
        about,
        drop,
        sent,
        mark: !docked && page?.marks ? mark : null,
        focused,
        reveal,
      },
    [talk, id, about, drop, sent, docked, page?.marks, mark, focused, reveal],
  );

  const draft = marked && isOnRoute(marked, route) ? (about?.mark ?? null) : null;
  const path = draft?.path;
  const track = useMemo(
    () => (pinned || path ? [...new Set([...(path ? [path] : []), ...pins.map((pin) => pin.path)])] : []),
    [pinned, path, pins],
  );
  const title = t("workspaceApps.talk.title");
  const marks: AppMarking | undefined =
    reads && page?.marks
      ? {
          on: marking,
          track,
          handle,
          onRects: setPlaces,
          onMarked: (one) => {
            if (!one) return stop();
            setMarking(false);
            ask({ ...one, route });
          },
          pins: (pinned || draft) && places && (
            <AppPins pins={pins} places={places} focus={focus} draft={draft} onOpen={show} />
          ),
          bar: pinned && (
            <MarksBar
              marking={marking}
              onMark={mark}
              onStop={stop}
              outOfSight={
                places ? pins.reduce((n, pin) => (places.places[pin.path] ? n : n + pin.comments.length), 0) : 0
              }
              resolved={comments.filter((one) => one.resolved && isOnRoute(one.ref, route)).length}
              showsResolved={showsResolved}
              onResolved={() => setShowsResolved((now) => !now)}
              onClose={docked ? null : close}
            />
          ),
        }
      : undefined;

  return {
    /** Beside the page, which keeps clear of it: `data-talk` on the page's own box. */
    docked: open && docked,
    open,
    show,
    marks,
    /** In the app's header. "Ask for a change" is about the page that is open. */
    buttons: reads && (begins || at) && (
      <>
        {page && (
          // Narrow, its words alone: the button beside it stays on its row.
          <Button size="sm" icon={compact ? undefined : "edit"} onClick={() => ask(null)}>
            {t("workspaceApps.talk.ask")}
          </Button>
        )}
        <TalkButton
          count={talk?.count ?? 0}
          unread={talk?.unread ?? 0}
          mentions={talk?.mentions ?? 0}
          open={open}
          // Beside the page there is little room left for the app's name.
          compact={compact || (open && docked)}
          onToggle={() => (open ? close() : show())}
        />
      </>
    ),
    panel: open && (
      <AppTalkContext.Provider value={beside}>
        {error && !at ? (
          <SidePanel label={title} onClose={close}>
            <ErrorState error={error} onRetry={() => void retry()} />
          </SidePanel>
        ) : (
          <TalkPanel label={title} rootId={at?.rootId ?? null} docked={docked} focusMessageId={jump} onClose={close} />
        )}
      </AppTalkContext.Provider>
    ),
  };
}
