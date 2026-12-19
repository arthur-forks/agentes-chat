// PROTOTYPE, throwaway: never merged. The sealed frame of the App kit prototype, written inside the product's real
// shell: the same sandbox attribute, prefix, bridge, core and pages (`frame.gen.json`, written by
// `apps/web/prototypes/app-kit/build.ts`), with the host's side of the bridge and a faked app's tools and data here.
// The page is told nothing of a test: the switches only change what the host answers.
import { useEffect, useRef } from "react";
import build from "./frame.gen.json";
import type { Lang, Net, PageTheme } from "./store";
import { WORDS } from "./words";

export type FramePage = "inbox" | "pairing" | "crash";
export type Box = { x: number; y: number; w: number; h: number };
export type Placed = Box & { id: string; gone?: boolean };
export type Marked = Box & { sel: string; text: string };
export type PageError = { message: string; stack: string };
export type Pairing = "starting" | "code" | "linked";

export const LONG = "Associação dos Moradores e Amigos do Conjunto Habitacional Presidente Juscelino de Oliveira";
export const PEOPLE = [
  { id: "u_walter", name: "Walter", handle: "walter", level: "edit" },
  { id: "u_bruno", name: "Bruno Lima", handle: "bruno", level: "edit" },
  { id: "u_carla", name: "Carla Mendes", handle: "carla", level: "use" },
] as const;
const THINGS: Record<string, string> = { "channel:ch_support": "support", "file:f_prices": "Price list 2026.pdf" };

type Msg = { id: string; from: "us" | "them"; by?: string; text: string; at: number };
type Conv = {
  id: string;
  name: string;
  phone: string;
  status: "open" | "closed";
  unread: number;
  windowOpen: boolean;
  owner?: string;
  channel?: string;
  messages: Msg[];
};

function seed(worst: boolean): Conv[] {
  const now = Date.now();
  const m = 60e3;
  const h = 60 * m;
  const conv = (
    id: string,
    name: string,
    phone: string,
    status: Conv["status"],
    unread: number,
    windowOpen: boolean,
    owner: string | undefined,
    channel: string | undefined,
    msgs: [Msg["from"], string, number][],
  ): Conv => ({
    id,
    name,
    phone,
    status,
    unread,
    windowOpen,
    owner,
    channel,
    messages: msgs.map((x, i) => ({
      id: `${id}m${i}`,
      from: x[0],
      by: x[0] === "us" ? "Walter" : undefined,
      text: x[1],
      at: now - x[2],
    })),
  });
  const base = [
    conv("c1", "Marta Oliveira", "+55 11 5550-0101", "open", 2, true, "u_walter", "ch_support", [
      ["them", "Good morning! Are you open on Saturday?", 42 * m],
      ["them", "I need to pick up an order.", 41 * m],
    ]),
    conv("c2", "Cida Ferreira", "+55 11 5550-0102", "open", 0, true, "u_bruno", "ch_support", [
      ["them", "Hi, March's invoice never arrived.", 3 * h],
      ["us", "Hi Cida. Sending it again now.", 2 * h + 50 * m],
      ["them", "Thank you, dear.", 2 * h + 48 * m],
    ]),
    conv("c3", "Tito's Garage", "+55 11 5550-0103", "open", 1, false, undefined, undefined, [
      ["them", "Can you send me February's receipt?", 48 * h],
    ]),
    conv("c4", "Star Bakery", "+55 11 5550-0104", "closed", 0, false, undefined, undefined, [
      ["them", "Got it, thanks!", 120 * h],
      ["us", "You're welcome.", 120 * h - m],
    ]),
  ];
  if (!worst) return base;
  return [
    conv("w1", LONG, "+55 11 5550-0111", "open", 12345, true, "u_walter", "ch_support", [
      ["them", new Array(30).join("nospaceatall"), 2 * m],
      ["us", `${LONG}. ${LONG}.`, m],
    ]),
    conv("w2", "Q", "+55 11 5550-0112", "open", 0, true, undefined, undefined, [["them", "k", 5 * m]]),
    ...base,
  ];
}

type Fault = Error & { code: string; what?: string; reason?: string };
const oops = (code: string, message: string, more: { what?: string; reason?: string } = {}) =>
  Object.assign(new Error(message), { code }, more) as Fault;
const str = (v: unknown): v is string => typeof v === "string" && v.length > 0;

export type FrameProps = {
  page: FramePage;
  /** Read aloud for the frame. */
  title: string;
  appName: string;
  route?: string;
  viewer: (typeof PEOPLE)[number];
  theme: PageTheme;
  lang: Lang;
  paused?: boolean;
  lent?: boolean;
  net?: Net;
  failWrite?: boolean;
  worst?: boolean;
  pairing?: Pairing;
  /** The elements the host follows, and whether a press in the page picks one. */
  track?: { id: string; sel: string }[];
  picking?: boolean;
  onPlaces?: (placed: Placed[]) => void;
  onHover?: (box: Box | null) => void;
  onMarked?: (m: Marked) => void;
  onError?: (e: PageError) => void;
  onRoute?: (path: string) => void;
  onReview?: () => void;
  onReady?: () => void;
};

type Ask = { id: string; tool: string; input?: unknown };

export function AppFrame(props: FrameProps) {
  const el = useRef<HTMLIFrameElement>(null);
  const now = useRef(props);
  now.current = props;
  const send = useRef<(m: object) => void>(() => {});
  const again = useRef<() => void>(() => {});
  const { page, lang, worst, appName } = props;
  const viewerId = props.viewer.id;

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new document only for what a page cannot be told later
  useEffect(() => {
    const frame = el.current;
    if (!frame) return;
    const p = () => now.current;
    const convs = seed(Boolean(worst));
    let n = 0;
    let failNext = Boolean(p().failWrite);
    const stack = [p().route ?? "/"];
    const watches = new Map<string, Ask & { last?: string }>();
    const find = (id: unknown) =>
      convs.find((c) => c.id === id) ??
      (() => {
        throw oops("app_error", "No such conversation");
      })();
    const last = (c: Conv) => c.messages[c.messages.length - 1] as Msg;
    const tools: Record<string, { read?: boolean; lent?: string; run: (i: Record<string, unknown>) => unknown }> = {
      listConversations: {
        read: true,
        run: (i) =>
          convs
            .filter((c) => !i.status || c.status === i.status)
            .sort((a, b) => last(b).at - last(a).at)
            .map((c) => ({
              id: c.id,
              name: c.name,
              last: last(c).text.slice(0, 200),
              lastAt: last(c).at,
              unread: c.unread,
              status: c.status,
            })),
      },
      getConversation: { read: true, run: (i) => structuredClone(find(i.id)) },
      channelPosts: { read: true, lent: "channels", run: () => [{ id: "p1", text: "Order 1042 is out for delivery" }] },
      reply: {
        run: (i) => {
          if (!str(i.text)) throw oops("invalid_input", "A text is required");
          find(i.id).messages.push({
            id: `n${++n}`,
            from: "us",
            by: p().viewer.name,
            text: i.text.trim(),
            at: Date.now(),
          });
          return { sent: true };
        },
      },
      setStatus: {
        run: (i) => {
          find(i.id).status = i.status === "closed" ? "closed" : "open";
          return { ok: true };
        },
      },
      markRead: {
        run: (i) => {
          find(i.id).unread = 0;
          return { ok: true };
        },
      },
      assign: {
        run: (i) => {
          find(i.id).owner = String(i.owner);
          return { ok: true };
        },
      },
      pairing: {
        read: true,
        run: () =>
          p().pairing === "linked"
            ? { state: "linked", number: "+55 11 5550-0199", since: "Linked 2 minutes ago" }
            : p().pairing === "starting"
              ? { state: "starting" }
              : { state: "code", code: "K7QM-2XPD", seconds: 48 },
      },
      newCode: { run: () => ({ ok: true }) },
      unlink: { run: () => ({ ok: true }) },
    };
    const reads = Object.keys(tools).filter((k) => tools[k]?.read);
    const post = (m: object) => frame.contentWindow?.postMessage(m, "*");
    send.current = post;
    const wait = () => new Promise((r) => setTimeout(r, p().net === "slow" ? 600_000 : 120));
    async function attempt(msg: Ask, reading: boolean) {
      const tool = Object.hasOwn(tools, msg.tool) ? tools[msg.tool] : undefined;
      if (!tool) throw oops("unknown_tool", "This app has no such tool");
      if (reading && !tool.read) throw oops("not_a_read", "Only a read can be kept fresh");
      if (!tool.read && p().paused)
        throw oops("paused", "This app is paused. Nothing can be changed until it is resumed.", {
          reason: "by_person",
        });
      if (tool.lent && !p().lent)
        throw oops("not_lent", "The person lent this app no view of the workspace", { what: tool.lent });
      // A slow read never answers while the switch is on: the page shows what it shows after two seconds.
      if (tool.read) await wait();
      else await new Promise((r) => setTimeout(r, 120));
      if (tool.read && p().net === "failing")
        throw oops("failed", "The app's code failed: the conversations table could not be read.");
      if (!tool.read && failNext) {
        failNext = false;
        throw oops("failed", "The app's code failed while saving.");
      }
      const input =
        msg.input && typeof msg.input === "object" && !Array.isArray(msg.input)
          ? (msg.input as Record<string, unknown>)
          : {};
      return tool.run(input);
    }
    const answer = (key: "reply" | "data", id: string, run: Promise<unknown>, keep?: Ask & { last?: string }) =>
      run.then(
        (value) => {
          const text = JSON.stringify(value);
          if (keep) {
            if (keep.last === text) return;
            keep.last = text;
          }
          post({ [key]: id, ok: true, value: JSON.parse(text) });
        },
        (e: Fault) => {
          if (keep) keep.last = undefined;
          post({
            [key]: id,
            ok: false,
            error: { code: e.code ?? "failed", message: e.message, what: e.what, reason: e.reason },
          });
        },
      );
    const bump = () => {
      for (const w of watches.values()) answer("data", w.id, attempt(w, true), w);
    };
    again.current = () => {
      failNext = Boolean(p().failWrite);
      bump();
    };
    const moved = () => {
      const top = stack[stack.length - 1] ?? "/";
      post({ route: top });
      p().onRoute?.(top);
    };
    const hear = (e: MessageEvent) => {
      if (e.source !== frame.contentWindow) return;
      const msg = e.data as {
        agentes?: number;
        type?: string;
        id?: string;
        tool?: string;
        input?: unknown;
        path?: string;
        fallback?: string;
        things?: { kind: string; id: string }[];
        people?: string;
        rects?: Placed[];
        hover?: Box | null;
        message?: string;
        stack?: string;
      } & Partial<Marked>;
      if (!msg || typeof msg !== "object" || msg.agentes !== 1) return;
      if (msg.type === "ready") {
        if (p().theme !== booted.theme) post({ theme: p().theme });
        post({ mark: { track: p().track ?? [], mode: p().picking ? "pick" : "off" } });
        return void p().onReady?.();
      }
      if (msg.type === "error")
        return void p().onError?.({ message: String(msg.message ?? ""), stack: String(msg.stack ?? "") });
      if (msg.type === "rects") {
        if (msg.rects) p().onPlaces?.(msg.rects);
        if ("hover" in msg) p().onHover?.(msg.hover ?? null);
        return;
      }
      if (msg.type === "marked" && str(msg.sel))
        return void p().onMarked?.({
          sel: msg.sel,
          text: String(msg.text ?? ""),
          x: Number(msg.x),
          y: Number(msg.y),
          w: Number(msg.w),
          h: Number(msg.h),
        });
      if (msg.type === "go" && str(msg.path) && /^\/[\w\-./~%]*$/.test(msg.path)) {
        if (stack[stack.length - 1] !== msg.path) stack.push(msg.path);
        return moved();
      }
      if (msg.type === "back") {
        if (stack.length > 1) stack.pop();
        else stack[0] = str(msg.fallback) ? msg.fallback : "/";
        return moved();
      }
      if (msg.type === "review") return void p().onReview?.();
      if (msg.type === "unwatch" && str(msg.id)) return void watches.delete(msg.id);
      if (msg.type === "lookup" && str(msg.id)) {
        if (typeof msg.people === "string")
          return post({
            reply: msg.id,
            ok: true,
            value: PEOPLE.map((x) => ({ kind: "person", id: x.id, name: x.name, handle: x.handle })),
          });
        const value = (Array.isArray(msg.things) ? msg.things.slice(0, 100) : []).map((t) => {
          const person = t.kind === "person" ? PEOPLE.find((x) => x.id === t.id) : undefined;
          const name = THINGS[`${t.kind}:${t.id}`];
          return person
            ? { kind: "person", id: person.id, name: person.name, handle: person.handle }
            : name
              ? { kind: t.kind, id: t.id, name }
              : { kind: t.kind, id: t.id, hidden: true };
        });
        return post({ reply: msg.id, ok: true, value });
      }
      if (!str(msg.id) || !str(msg.tool)) return;
      const ask: Ask = { id: msg.id, tool: msg.tool, input: msg.input };
      if (msg.type === "call") return void answer("reply", ask.id, attempt(ask, false)).then(bump);
      if (msg.type === "watch") {
        watches.set(ask.id, ask);
        return void answer("data", ask.id, attempt(ask, true), watches.get(ask.id));
      }
    };
    window.addEventListener("message", hear);

    const v = p().viewer;
    const booted = { theme: p().theme };
    const boot = {
      theme: p().theme,
      locale: lang,
      dir: lang === "ar" ? "rtl" : "ltr",
      route: stack[0],
      caller: { id: v.id, name: v.name, level: v.level },
      words: WORDS[lang],
      inset: { bottom: 0 },
      standing: p().paused ? { state: "paused", by: "Walter" } : { state: "live" },
      reads,
      appName,
      proto: { held: "1", review: "ask", back: "message" },
    };
    const script = (js: string) => `<script>${js.replace(/<\/script/gi, "<\\/script")}</script>`;
    const head = `<meta name="viewport" content="width=device-width,initial-scale=1"><style>${build.styles}</style>${script(`window.__app=${JSON.stringify(boot).replace(/</g, "\\u003c")}`)}${script(build.bridgeJs)}`;
    const doc = `${build.prefix}${head}<body>${script(build.coreJs)}${script(build.pages[page])}`;
    const url = URL.createObjectURL(new Blob([doc], { type: "text/html" }));
    frame.src = url;
    return () => {
      window.removeEventListener("message", hear);
      URL.revokeObjectURL(url);
      send.current = () => {};
      again.current = () => {};
    };
  }, [page, viewerId, lang, worst, appName]);

  useEffect(() => send.current({ theme: props.theme }), [props.theme]);
  useEffect(
    () => send.current({ standing: props.paused ? { state: "paused", by: "Walter" } : { state: "live" } }),
    [props.paused],
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: every open read is asked again when what the host answers changes
  useEffect(() => again.current(), [props.lent, props.net, props.pairing, props.failWrite]);
  const tracked = JSON.stringify(props.track ?? []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: by content, not identity
  useEffect(
    () => send.current({ mark: { track: props.track ?? [], mode: props.picking ? "pick" : "off" } }),
    [tracked, props.picking],
  );

  return (
    <iframe ref={el} className="pt-frame" sandbox={build.sandbox} referrerPolicy="no-referrer" title={props.title} />
  );
}
