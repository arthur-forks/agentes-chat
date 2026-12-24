/**
 * The page's side of the Bridge (ADR 0410 §3): a `PageHost` over messages with the product around the frame, which is a
 * window on the web and the phone app's web view on the phone.
 */
import { type Answer, type HostEvent, type PageHost, type PageStart, reportOf } from "./host";
import { type PageErrorKind, type ToHost, type ToPage, WIRE } from "./wire";

declare global {
  interface Window {
    /** The phone's web view: how a page speaks to the app around it, and where the app speaks back. */
    ReactNativeWebView?: { postMessage(message: string): void };
    __agentesHost?: (message: string) => void;
  }
}

function send(message: ToHost, files?: File[]) {
  const whole = { agentes: 1, ...message };
  // No text holds a file. The phone's web view takes text alone, and its page none.
  if (files?.length && !window.ReactNativeWebView) return window.parent.postMessage({ ...whole, files }, "*");
  const text = JSON.stringify(whole);
  if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(text);
  else window.parent.postMessage(text, "*");
}

const report = (kind: PageErrorKind, thrown: unknown) => send({ type: "error", kind, ...reportOf(thrown) });

/** Before the page's own script, what goes wrong waits here: whether it drew anything is known only after it. */
let early: unknown[] | null = [];

/** Hears what the page's code throws, from the moment the kit is there. */
export function hearErrors() {
  const hear = (thrown: unknown) => {
    if (early) early.push(thrown);
    else report("code", thrown);
  };
  window.addEventListener("error", ({ error, message }) => hear(error ?? message));
  window.addEventListener("unhandledrejection", ({ reason }) => {
    // A page may leave a refused call to the kit, which says it.
    if (!(reason instanceof Error && reason.name === "Refusal")) hear(reason);
  });
}

/** Says why the page's script left nothing to draw. The host shows it: there is no page to. */
export function failedToLoad() {
  report("load", early?.[0] ?? new Error("page.tsx has no component as its default export."));
}

export function bridge(start: PageStart): PageHost {
  let last = 0;
  const calls = new Map<number, (answer: Answer) => void>();
  const watches = new Map<number, (answer: Answer) => void>();
  const listeners = new Set<(event: HostEvent) => void>();
  const tell = (event: HostEvent) => {
    for (const listener of [...listeners]) listener(event);
  };

  const hear = (text: unknown) => {
    const message = JSON.parse(String(text)) as { agentes?: unknown } & ToPage;
    if (message.agentes !== 1) return;
    switch (message.type) {
      case "reply":
        calls.get(message.id)?.(message);
        calls.delete(message.id);
        break;
      case "data":
        watches.get(message.id)?.(message);
        break;
      case "route":
        tell({ type: "route", route: message.path });
        break;
      case "theme":
        tell({ type: "look", look: { theme: message.theme, accent: message.accent } });
        break;
      case "inset":
        tell({ type: "inset", inset: message.bottom });
        break;
      case "standing":
        tell({ type: "standing", standing: { state: message.state, reason: message.reason } });
        break;
      case "level":
        tell({ type: "viewer", viewer: { ...start.viewer, level: message.level } });
        break;
      // As they came: the event is the message.
      case "undim":
      case "sound":
        tell(message);
    }
  };
  window.addEventListener("message", (event) => {
    if (event.source === window.parent) hear(event.data);
  });
  window.__agentesHost = hear;

  /** Asks for an answer by `id`. What has no JSON never leaves the page: the host says so in the person's words. */
  const ask = (type: "call" | "watch", tool: string, input: unknown, hear: (answer: Answer) => void) => {
    const id = ++last;
    (type === "call" ? calls : watches).set(id, hear);
    try {
      send({ type, id, tool, input });
    } catch (error) {
      report("code", error);
      send({ type, id, tool, noJson: true });
    }
    return id;
  };

  const thrown = early ?? [];
  early = null;
  for (const one of thrown) report("code", one);

  let ready = false;
  return {
    start,
    call: (tool, input) => new Promise((done) => void ask("call", tool, input, done)),
    watch: (tool, input, hear) => {
      const id = ask("watch", tool, input, hear);
      return () => {
        if (watches.delete(id)) send({ type: "unwatch", id });
      };
    },
    go: (path) => send({ type: "go", path }),
    back: (fallback) => send({ type: "back", fallback }),
    open: (kind, id) => send({ type: "open", kind, id }),
    copy: (text) => send({ type: "copy", text }),
    connect: (account) => send({ type: "connect", account }),
    file: (ref, to) => send({ type: "file", ref, to }),
    sound: (ask) => send({ type: "sound", ...ask }),
    files: (ask, dropped) =>
      new Promise((done) => {
        calls.set(++last, done);
        // `id` right after `type`, as in a call.
        const { type, ...rest } = ask;
        send({ type, id: last, ...rest } as ToHost, dropped);
      }),
    review: (what) => send({ type: "review", what }),
    dim: (on) => send({ type: "dim", on }),
    report: (error, kind = "code") => send({ type: "error", kind, ...error }),
    hear: (listener) => {
      listeners.add(listener);
      // Only now: what the host said before this was lost, and it says it again.
      if (!ready) send({ type: "ready", wire: WIRE });
      ready = true;
      return () => void listeners.delete(listener);
    },
  };
}
