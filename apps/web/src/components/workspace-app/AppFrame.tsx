import { APP_PAGE_START_MS } from "@agenteschat/adapters/app-guards";
import type { WorkspaceAppPage } from "@agenteschat/client";
import { PAGE_SANDBOX } from "@agenteschat/client/lib/isolated-page";
import { useAppFrame, useKitTexts } from "@agenteschat/client/lib/workspace-app-host";
import type { AppOpenKind } from "@agenteschat/client/lib/workspace-app-page";
import { Button, EmptyState, PixelSpinner } from "@agenteschat/ui";
import { type Ref, type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { usePageUrl } from "@/components/artifacts/HtmlFrame";
import { ErrorState } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { DEFAULT_LOCALE } from "@/i18n";
import { useTheme } from "@/lib/theme";
import { useToast } from "@/lib/toast";

type Opened = WorkspaceAppPage & { page: NonNullable<WorkspaceAppPage["page"]> };

/**
 * An app's page in the sealed frame (ADR 0410 §1): a blob in a sandbox with no origin, behind a policy that cuts it off
 * from the network, as every page an agent writes (`isolated-page.ts`). It reaches this window by messages alone, which
 * `useAppFrame` weighs. Nothing it says is drawn as the product's words.
 */
export function AppFrame({
  opened,
  route,
  go,
  back,
  onOpen,
}: {
  opened: Opened;
  route: string;
  go: (route: string) => void;
  back: (fallback: string) => void;
  onOpen: (kind: AppOpenKind, id: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const { resolved: theme } = useTheme();
  const toast = useToast();
  const iframe = useRef<HTMLIFrameElement>(null);
  const strings = (code: string) => i18n.getResourceBundle(code, "translation") ?? {};
  const { name } = opened.app;

  const files = useKitTexts(opened.page.kit);
  const frame = useAppFrame(opened, files.kit, {
    orgId: org.id,
    t,
    language: i18n.language,
    strings: { own: strings(i18n.language), english: strings(DEFAULT_LOCALE) },
    look: { theme, accent: org.accent ?? null },
    route,
    inset: 0,
    // The page has no origin to name. Only the frame itself hears it: its window is the one spoken to.
    post: (text) => iframe.current?.contentWindow?.postMessage(text, "*"),
    go,
    back,
    open: onOpen,
    copy: (text) => {
      // Only out of the person's own press: a page that copies by itself would swap what they copied elsewhere.
      if (navigator.userActivation && !navigator.userActivation.isActive) return;
      navigator.clipboard?.writeText(text).then(
        () => toast.show(t("common.copied"), "success"),
        () => toast.show(t("common.unknownError"), "error"),
      );
    },
  });
  const { document: page, hear, left, pressed, stage, dimmed, undim } = frame;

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

  // A press inside a frame is seen from here only as the window losing the focus to it.
  const inside = useRef(pressed);
  inside.current = pressed;
  useEffect(() => {
    const onBlur = () => {
      if (iframe.current && document.activeElement === iframe.current) inside.current();
    };
    window.addEventListener("blur", onBlur);
    return () => window.removeEventListener("blur", onBlur);
  }, []);

  if (files.failed)
    return (
      <div className="app-page__state">
        <ErrorState onRetry={files.retry} />
      </div>
    );
  if (stage === "failed")
    return (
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
    <div className="app-page__frame" data-ready={stage === "open" || undefined}>
      {page && (
        <Sealed
          key={page.opening}
          ref={iframe}
          html={page.html}
          title={t("workspaceApps.page", { name })}
          ready={stage !== "opening"}
          onLeft={left}
        />
      )}
      {stage === "opening" && (
        <div className="app-page__wait" role="status">
          <PixelSpinner size={24} label={t("common.loadingPage")} />
        </div>
      )}
      {dimmed && <Dim around={iframe} onClear={undim} />}
    </div>
  );
}

/** The frame itself, once for each opening. */
function Sealed({
  ref,
  html,
  title,
  ready,
  onLeft,
}: {
  ref: Ref<HTMLIFrameElement>;
  html: string;
  title: string;
  ready: boolean;
  onLeft: () => void;
}) {
  const { url } = usePageUrl(html, ready, APP_PAGE_START_MS / 2);
  /** Each address loads once. A second load is a page that went somewhere else, whatever is there. */
  const loaded = useRef<string | null>(null);
  const onLoad = () => {
    if (loaded.current === url) onLeft();
    loaded.current = url;
  };
  if (!url) return null;
  return (
    <iframe
      ref={ref}
      key={url}
      src={url}
      title={title}
      sandbox={PAGE_SANDBOX}
      referrerPolicy="no-referrer"
      onLoad={onLoad}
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
      const { left, top, right, bottom } = frame.getBoundingClientRect();
      const [l, t, r, b] = [left, top, right, bottom].map((px) => `${px}px`);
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
    window.addEventListener("keydown", onKey);
    return () => {
      seen.disconnect();
      window.removeEventListener("resize", measure);
      window.removeEventListener("keydown", onKey);
    };
  }, [around]);
  return createPortal(
    <div
      className="app-page__dim"
      style={{ clipPath: hole }}
      aria-hidden="true"
      onPointerDown={() => clear.current()}
    />,
    document.body,
  );
}
