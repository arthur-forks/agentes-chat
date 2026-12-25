import {
  type BrowserInputEvent,
  createTouchInput,
  dragEvent,
  keyboardEvents,
  modifiersOf,
  pagePoint,
  pasteEvents,
  pressEvents,
  releaseEvent,
  type WorkspaceAppBrowserLook,
  wheelEvent,
} from "@agenteschat/client";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import type { BrowserSight } from "@agenteschat/client/lib/workspace-app-hand-offs";
import { Button, Icon, Input, isApple } from "@agenteschat/ui";
import { type CSSProperties, type KeyboardEvent, type PointerEvent, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { PasteField } from "@/components/browser/PasteField";
import { LoadingPage } from "@/components/Loading";
import { TOUCH, useMatchMedia } from "@/hooks/useMatchMedia";
import { pastes } from "@/lib/keys";
import { softBreaks } from "@/lib/soft-breaks";
import "./hand-offs.css";

type Send = (events: BrowserInputEvent[]) => void;

/**
 * What an app's browser shows (ADR 0411 §10), picture after picture. `send`: whoever looks has control, and their presses,
 * keys and pastes go to the page. Without it nothing they do does.
 */
export function BrowserStage({ sight, app, send }: { sight: BrowserSight; app: string; send?: Send }) {
  const { t } = useTranslation();
  const { look, away, hidden } = sight;
  if (hidden)
    return (
      <p className="wa-stage__dark ac-iconline">
        <Icon name="eyeOff" size={16} />
        <span>{t("browser.inCard.hiddenHelp", agentGrammar(app))}</span>
      </p>
    );
  if (!look) return <LoadingPage />;
  return (
    <div className="wa-stage">
      <p className="wa-stage__site ac-iconline">
        <Icon name="globe" size={16} />
        <span>
          <b>{softBreaks(look.host, ".")}</b> {look.title}
        </span>
      </p>
      <Page
        look={look}
        label={t("browser.live.page", agentGrammar(app))}
        send={away ? undefined : send}
        held={Boolean(send)}
      />
      {away && <p role="status">{t("browser.live.reconnecting")}</p>}
    </div>
  );
}

function Page({
  look,
  label,
  send,
  held,
}: {
  look: WorkspaceAppBrowserLook;
  label: string;
  send: Send | undefined;
  held: boolean;
}) {
  const image = useRef<HTMLImageElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const pasted = useRef<HTMLTextAreaElement>(null);
  const touch = useMatchMedia(TOUCH);
  const toPage = (p: { x: number; y: number }, clamp = false) => {
    const box = image.current?.getBoundingClientRect();
    return box ? pagePoint(p, box, { deviceWidth: look.width, deviceHeight: look.height }, "fill", clamp) : null;
  };
  const latest = useRef({ toPage, send });
  latest.current = { toPage, send };
  const does: Send = (events) => events.length > 0 && latest.current.send?.(events);
  const press = useRef<{ id: number; at: { x: number; y: number } } | null>(null);
  const [fingers] = useState(() => createTouchInput((p, clamp) => latest.current.toPage(p, clamp)));

  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    // The page takes the wheel only once it was pressed: scrolling past it scrolls the screen it is on.
    const onWheel = (e: WheelEvent) => {
      const at =
        latest.current.send && document.activeElement === el && latest.current.toPage({ x: e.clientX, y: e.clientY });
      if (!at) return;
      e.preventDefault();
      latest.current.send?.([wheelEvent(at, e.deltaX, e.deltaY)]);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    const p = { x: e.clientX, y: e.clientY };
    if (e.pointerType === "touch")
      return does([...(e.isPrimary ? fingers.cancel() : []), ...fingers.down(e.pointerId, p)]);
    const at = e.button === 0 && toPage(p);
    if (!at) return;
    // A drag past the page's edge stays at the edge.
    e.currentTarget.setPointerCapture?.(e.pointerId);
    press.current = { id: e.pointerId, at };
    does(pressEvents(at, modifiersOf(e, false)));
  };
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const p = { x: e.clientX, y: e.clientY };
    if (e.pointerType === "touch") return does(fingers.move(e.pointerId, p));
    const from = press.current;
    const at = from?.id === e.pointerId ? toPage(p, true) : null;
    if (!from || !at || (at.x === from.at.x && at.y === from.at.y)) return;
    from.at = at;
    does([dragEvent(at, modifiersOf(e, false))]);
  };
  const onUp = (e: PointerEvent<HTMLDivElement>) => {
    const p = { x: e.clientX, y: e.clientY };
    if (e.pointerType === "touch") return does(fingers.up(e.pointerId, p));
    const from = press.current;
    if (from?.id !== e.pointerId) return;
    press.current = null;
    does([releaseEvent(toPage(p, true) ?? from.at, modifiersOf(e, false))]);
  };
  const onCancel = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "touch") return does(fingers.cancel());
    const from = press.current;
    press.current = null;
    if (from) does([releaseEvent(from.at)]);
  };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    // The browser's own paste, into a field nobody sees: what is pasted comes with its event.
    if (pastes(e.nativeEvent, isApple())) return pasted.current?.focus({ preventScroll: true });
    const events = keyboardEvents(e, false, isApple());
    if (!events) return;
    e.preventDefault();
    does(events);
  };
  return (
    <>
      <div
        ref={stage}
        className="wa-stage__page"
        data-held={held || undefined}
        style={{ "--page-ratio": look.width / look.height } as CSSProperties}
        {...(held
          ? {
              tabIndex: 0,
              onKeyDown: onKey,
              onPointerDown: onDown,
              onPointerMove: onMove,
              onPointerUp: onUp,
              onPointerCancel: onCancel,
              onPaste: (e) => {
                e.preventDefault();
                does(pasteEvents(e.clipboardData.getData("text/plain")));
                stage.current?.focus({ preventScroll: true });
              },
            }
          : {})}
      >
        {held && <PasteField ref={pasted} />}
        <img ref={image} src={`data:image/jpeg;base64,${look.data}`} alt={label} draggable={false} />
      </div>
      {held && touch && <TypeHere send={does} />}
    </>
  );
}

/** Where a phone's keyboard types: what is written goes to the field that was pressed on the page. */
function TypeHere({ send }: { send: Send }) {
  const { t } = useTranslation();
  const [text, setText] = useState("");
  return (
    <form
      className="wa-stage__type"
      onSubmit={(e) => {
        e.preventDefault();
        send(pasteEvents(text));
        setText("");
      }}
    >
      <Input
        value={text}
        aria-label={t("browser.live.typeLabel")}
        placeholder={t("browser.inCard.typePlaceholderTouch")}
        autoComplete="off"
        onChange={(e) => setText(e.target.value)}
      />
      <Button type="submit" iconOnly icon="send" aria-label={t("browser.live.send")} disabled={!text} />
    </form>
  );
}
