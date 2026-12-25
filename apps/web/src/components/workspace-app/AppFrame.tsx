import { PAGE_SANDBOX } from "@agenteschat/client/lib/isolated-page";
import { type AppPages, type AppPlaying, useAppFrame, useKitTexts } from "@agenteschat/client/lib/workspace-app-host";
import type { AppOpenKind, AppPageParts, AppWithPage } from "@agenteschat/client/lib/workspace-app-page";
import { Button, EmptyState } from "@agenteschat/ui";
import { type ReactNode, type Ref, type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { ErrorState, LoadingPage } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { useFrameFocus } from "@/hooks/useFrameFocus";
import { usePageVisible } from "@/hooks/useWindowActive";
import { DEFAULT_LOCALE } from "@/i18n";
import { useTheme } from "@/lib/theme";
import { useToast } from "@/lib/toast";
import type { AppMarking } from "./conversation/useAppBeside";
import { usePageFiles } from "./page-files";
import { usePageSound } from "./page-sound";

/**
 * An app's page in the sealed frame (ADR 0410 §1): a sandbox with no origin, whose document the server answers cut off
 * from the network. It reaches this window by messages alone, which `useAppFrame` weighs. Nothing it says is drawn as the
 * product's words.
 */
export function AppFrame({
  opened,
  pages,
  onRefused,
  route,
  go,
  back,
  onOpen,
  onConnect,
  onReview,
  playing,
  shown,
  broken,
  marks,
}: {
  opened: AppWithPage;
  pages: AppPages | undefined;
  onRefused: () => void;
  route: string;
  go: (route: string) => void;
  back: (fallback: string) => void;
  onOpen: (kind: AppOpenKind, id: string) => void;
  onConnect: (account: string) => void;
  onReview: (what: string | undefined) => void;
  /** Of a page opened as a test, what its host plays of it (ADR 0412 §9). */
  playing?: AppPlaying;
  /** Another look or language than the person's own. A language has its strings by then, and its document is a new one. */
  shown?: { theme?: "light" | "dark" | null; language?: string | null };
  /** In place of what is said where the page left nothing to look at. `why`: its code's own words. */
  broken?: (why: string | null, retry: () => void) => ReactNode;
  /** The comments on the page (ADR 0412 §12), for whoever may have the app changed. */
  marks?: AppMarking;
}) {
  const { t, i18n } = useTranslation();
  const language = shown?.language ?? i18n.language;
  const { org } = useOrg();
  const { resolved } = useTheme();
  const theme = shown?.theme ?? resolved;
  const toast = useToast();
  const iframe = useRef<HTMLIFrameElement>(null);
  const strings = (code: string) => i18n.getResourceBundle(code, "translation") ?? {};
  const { name } = opened.app;

  const files = useKitTexts(opened.page.kit);
  const added = usePageFiles(opened.app, () => pressedInside());
  const player = usePageSound(
    opened.app,
    () => pressedInside(),
    (sound) => frame.sound(sound),
  );
  const frame = useAppFrame(opened, files.kit, {
    orgId: org.id,
    t: i18n.getFixedT(language),
    language,
    strings: { own: strings(language), english: strings(DEFAULT_LOCALE) },
    look: { theme, accent: org.accent ?? null },
    route,
    inset: 0,
    pages,
    visible: usePageVisible(),
    refused: onRefused,
    // The page has no origin to name. Only the frame itself hears it: its window is the one spoken to.
    post: (text) => iframe.current?.contentWindow?.postMessage(text, "*"),
    go,
    back,
    open: (kind, id) => pressedInside() && onOpen(kind, id),
    connect: (account) => pressedInside() && onConnect(account),
    review: (what) => pressedInside() && onReview(what),
    playing,
    marks: marks && {
      on: marks.on,
      track: marks.track,
      onRects: marks.onRects,
      // A page can't mark by itself: the person's own press is what does.
      onMarked: (mark) => (mark === null || pressedInside()) && marks.onMarked(mark),
    },
    file: added.file,
    pick: added.pick,
    record: added.record,
    sound: player.sound,
    copy: (text) => {
      // A page that copies by itself would swap what the person copied elsewhere.
      if (!pressedInside()) return;
      navigator.clipboard?.writeText(text).then(
        () => toast.show(t("common.copied"), "success"),
        () => toast.show(t("common.unknownError"), "error"),
      );
    },
  });
  const { document: page, hear, left, pressed, stage, dimmed, undim } = frame;

  // What an earlier document of the page played ends with it: the new one shows none of it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `page` and `stage` are why it runs
  useEffect(() => player.stop, [page, stage === "failed", player.stop]);

  // Before the page's first message: a frame speaks as soon as it is in the document.
  const heard = useRef(hear);
  heard.current = hear;
  useLayoutEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (iframe.current && event.source === iframe.current.contentWindow) heard.current(event.data);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  const { reveal } = frame;
  const handle = marks?.handle;
  useEffect(() => {
    if (!handle) return;
    handle.current = reveal;
    return () => {
      handle.current = null;
    };
  });

  const pressedInside = useFrameFocus(iframe, { press: pressed, steal: frame.stole });

  if (files.failed)
    return (
      <div className="app-page__state">
        <ErrorState onRetry={files.retry} />
      </div>
    );
  if (stage === "failed")
    return broken ? (
      broken(frame.broke, frame.retry)
    ) : (
      <div className="app-page__state">
        <EmptyState
          size="page"
          icon="alert"
          title={t("workspaceApps.states.failed.title", { name })}
          actions={<Button onClick={frame.retry}>{t("common.retry")}</Button>}
        >
          {t("workspaceApps.states.failed.line")}
        </EmptyState>
      </div>
    );
  return (
    <>
      <div className="app-page__frame" data-ready={stage === "open" || undefined}>
        {page && (
          <Sealed
            key={page.opening}
            ref={iframe}
            src={opened.page.kit.frame}
            parts={page.parts}
            title={t("workspaceApps.page", { name })}
            onLeft={left}
          />
        )}
        {stage === "opening" && (
          <div className="app-page__wait">
            <LoadingPage />
          </div>
        )}
        {stage === "open" && marks?.pins}
        {dimmed && <Dim around={iframe} onClear={undim} />}
        {added.dialogs}
      </div>
      {stage === "open" && marks?.bar}
    </>
  );
}

/** The frame itself, once for each opening: it loads empty, and is handed the page to draw. */
function Sealed({
  ref,
  src,
  parts,
  title,
  onLeft,
}: {
  ref: Ref<HTMLIFrameElement>;
  src: string;
  parts: AppPageParts;
  title: string;
  onLeft: () => void;
}) {
  const loaded = useRef(false);
  return (
    <iframe
      ref={ref}
      src={src}
      title={title}
      sandbox={PAGE_SANDBOX}
      referrerPolicy="no-referrer"
      onLoad={({ currentTarget }) => {
        // None of the app's code ran before the first load. A second is a page that went somewhere else, whatever is there.
        if (loaded.current) return onLeft();
        loaded.current = true;
        currentTarget.contentWindow?.postMessage(parts, "*");
      }}
    />
  );
}

/**
 * The rest of the window under the tone of the dialog that is open in the page (ADR 0410 §8), with the frame's own box
 * left out. A press on it or Esc closes that dialog, so a page never holds the window.
 */
function Dim({ around, onClear }: { around: RefObject<HTMLIFrameElement | null>; onClear: () => void }) {
  const [hole, setHole] = useState("");
  const clear = useRef(onClear);
  clear.current = onClear;
  useLayoutEffect(() => {
    const frame = around.current;
    if (!frame) return;
    const measure = () => {
      const its = frame.getBoundingClientRect();
      // Wider than the room there is for it, only what shows of it is left out.
      const room = (frame.parentElement?.parentElement ?? frame).getBoundingClientRect();
      const [left, right] = [Math.max(its.left, room.left), Math.min(its.right, room.right)];
      const [l, t, r, b] = [left, its.top, right, its.bottom].map((px) => `${px}px`);
      setHole(
        `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${l} ${t}, ${r} ${t}, ${r} ${b}, ${l} ${b}, ${l} ${t})`,
      );
    };
    measure();
    const seen = new ResizeObserver(measure);
    seen.observe(frame);
    window.addEventListener("resize", measure);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") clear.current();
    };
    const onPress = () => clear.current();
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onPress);
    return () => {
      seen.disconnect();
      window.removeEventListener("resize", measure);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onPress);
    };
  }, [around]);
  return createPortal(<div className="app-page__scrim" style={{ clipPath: hole }} aria-hidden="true" />, document.body);
}
