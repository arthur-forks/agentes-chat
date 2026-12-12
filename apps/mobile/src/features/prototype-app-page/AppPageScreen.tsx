// PROTOTYPE, throwaway. An app's page in the phone app's WebView: the bridge prototype's inbox under the sealed
// frame's policy (`isolatedPage`, `ISOLATED_WEB_VIEW`), with the host's side of the bridge here. Opened in a measuring
// build with `agenteschat://preview/app-page?kit=real&kb=avoid&inset=tell&back=host`. Every fact goes to the device
// log as one `[apppage]` line.
import { isolatedPage } from "@agenteschat/client/lib/isolated-page";
import { Stack, useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { BackHandler, View } from "react-native";
import { KeyboardEvents, useReanimatedKeyboardAnimation } from "react-native-keyboard-controller";
import Animated, { useAnimatedStyle } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { WebView } from "react-native-webview";
import { hostScript, ISOLATED_WEB_VIEW, STORAGE_STANDINS } from "@/features/blocks/logic";
import { usePushedOptions } from "@/ui/navigation";
import { useTheme } from "@/ui/theme";
import { BUILD } from "./build.gen";

type Msg = { id: string; from: string; by?: string; text: string; at: number };
type Conv = { id: string; name: string; phone: string; status: string; unread: number; windowOpen: boolean; messages: Msg[] };
type Input = Record<string, unknown>;

const say = (what: string, value?: unknown) => console.log(`[apppage] ${what} ${value === undefined ? "" : JSON.stringify(value)}`);
const inline = (js: string) => `<script>${js.replace(/<\/script/gi, "<\\/script")}</script>`;

function seed(): Conv[] {
  const now = Date.now();
  const m = 60e3;
  let n = 0;
  const c = (id: string, name: string, status: string, unread: number, windowOpen: boolean, msgs: [string, string, number][]): Conv => ({
    id,
    name,
    phone: `+55 11 5550-01${id.slice(1).padStart(2, "0")}`,
    status,
    unread,
    windowOpen,
    messages: msgs.map(([from, text, ago]) => ({ id: `s${++n}`, from, text, at: now - ago, by: from === "us" ? "Ana Prado" : undefined })),
  });
  const rows = [
    c("c1", "Marta Oliveira", "open", 2, true, [
      ["them", "Bom dia! Vocês abrem no sábado?", 42 * m],
      ["them", "Preciso retirar um pedido.", 41 * m],
    ]),
    c("c2", "Dona Cida", "open", 0, true, [
      ["them", "Oi, o boleto de março não chegou.", 180 * m],
      ["us", "Oi, Dona Cida. Envio de novo agora.", 170 * m],
    ]),
    c("c3", "Oficina do Tito", "open", 1, false, [["them", "Consegue me mandar a nota de fevereiro?", 2880 * m]]),
  ];
  for (let i = 0; i < 40; i++) rows.push(c(`c${i + 4}`, `Cliente ${i + 1}`, "open", 0, true, [["them", `Mensagem de teste número ${i + 1}`, (300 + i) * m]]));
  return rows;
}

const oops = (code: string, message: string) => Object.assign(new Error(message), { code });

type Asked = { kit?: string; kb?: string; inset?: string; back?: string; start?: string; n?: string };

/** A link opened again with another `n` starts the page afresh while the app is already running. */
export function AppPageScreen() {
  const q = useLocalSearchParams<Asked>();
  return <AppPage key={JSON.stringify(q)} q={q} />;
}

function AppPage({ q }: { q: Asked }) {
  const kit = q.kit === "real" ? "real" : "small";
  const avoid = q.kb === "avoid";
  const tell = q.inset === "tell";
  const hostBack = q.back !== "none";
  const keyboard = useReanimatedKeyboardAnimation();
  // The room the keyboard takes, given up under the page: the page gets shorter and its bottom bar stays in sight.
  const room = useAnimatedStyle(() => ({ flex: 1, paddingBottom: avoid ? -keyboard.height.value : 0 }));
  const { scheme, colors } = useTheme();
  const insets = useSafeAreaInsets();
  const pushed = usePushedOptions();
  const web = useRef<WebView<object>>(null);
  const store = useRef<Conv[]>(seed());
  const seq = useRef(0);
  const watches = useRef(new Map<string, { tool: string; input: Input; last: string }>());
  const routes = useRef<string[]>(q.start && q.start !== "/" ? ["/", q.start] : ["/"]);
  const mountAt = useRef(Date.now());
  const [dim, setDim] = useState(false);
  const theme = scheme === "dark" ? "dark" : "light";

  const send = (m: object) => web.current?.injectJavaScript(hostScript(m));
  const top = () => routes.current[routes.current.length - 1] ?? "/";

  const tools: Record<string, { kind: "read" | "change"; run: (i: Input) => unknown }> = {
    listConversations: {
      kind: "read",
      run: (i) =>
        store.current
          .filter((c) => !i.status || c.status === i.status)
          .map((c) => {
            const last = c.messages[c.messages.length - 1];
            return { id: c.id, name: c.name, last: last?.text ?? "", lastAt: last?.at ?? 0, unread: c.unread };
          })
          .sort((a, b) => b.lastAt - a.lastAt),
    },
    getConversation: {
      kind: "read",
      run: (i) => {
        const c = store.current.find((x) => x.id === i.id);
        if (!c) throw oops("not_found", "No such conversation");
        return JSON.parse(JSON.stringify(c));
      },
    },
    reply: {
      kind: "change",
      run: (i) => {
        const c = store.current.find((x) => x.id === i.id);
        if (!c) throw oops("not_found", "No such conversation");
        c.messages.push({ id: `m${++seq.current}`, from: "us", by: "Ana Prado", text: String(i.text), at: Date.now() });
        return { ok: true };
      },
    },
    setStatus: {
      kind: "change",
      run: (i) => {
        const c = store.current.find((x) => x.id === i.id);
        if (c) c.status = String(i.status);
        return { ok: true };
      },
    },
    markRead: {
      kind: "change",
      run: (i) => {
        const c = store.current.find((x) => x.id === i.id);
        if (c) c.unread = 0;
        return { ok: true };
      },
    },
  };

  const bump = () => {
    for (const [id, w] of watches.current) {
      let now: string;
      try {
        now = JSON.stringify(tools[w.tool]?.run(w.input));
      } catch {
        continue;
      }
      if (now === w.last) continue;
      w.last = now;
      send({ data: id, value: JSON.parse(now) });
    }
  };

  // The address is the host's: a route asked for is pushed, and the one just under the top is a step back.
  const go = (path: string) => {
    const r = routes.current;
    if (path === top()) return;
    if (r.length > 1 && r[r.length - 2] === path) r.pop();
    else r.push(path);
    say("route", { stack: r });
    send({ route: path });
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: the stack is a ref
  useEffect(() => {
    if (!hostBack) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      const r = routes.current;
      if (r.length < 2) {
        say("back", { handled: false, stack: r });
        return false;
      }
      r.pop();
      say("back", { handled: true, stack: r });
      send({ route: top() });
      return true;
    });
    return () => sub.remove();
  }, [hostBack]);

  // With the keyboard up nothing of the system's is under the page: the inset told goes to none, and back after.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the inset of this screen
  useEffect(() => {
    if (!tell) return;
    const up = KeyboardEvents.addListener("keyboardDidShow", (e) => {
      say("keyboard", { shown: true, height: e.height });
      if (avoid) send({ inset: { bottom: 0 } });
    });
    const down = KeyboardEvents.addListener("keyboardDidHide", () => {
      say("keyboard", { shown: false });
      send({ inset: { bottom: insets.bottom } });
    });
    return () => {
      up.remove();
      down.remove();
    };
  }, [tell, avoid]);

  useEffect(() => {
    send({ theme });
    // biome-ignore lint/correctness/useExhaustiveDependencies: only the theme
  }, [theme]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: built once, as a block's page is
  const page = useMemo(() => {
    const boot = JSON.stringify({
      theme,
      locale: "en",
      route: top(),
      caller: { id: "u_ana", name: "Ana Prado", level: "edit" },
      inset: tell ? { bottom: insets.bottom } : undefined,
    }).replace(/</g, "\\u003c");
    const head =
      STORAGE_STANDINS +
      '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">' +
      "<script>window.__t={h:performance.now(),o:performance.timeOrigin}</script>" +
      `<style>${BUILD.css}${kit === "real" ? BUILD.cssReal : ""}</style>` +
      `<script>window.__app=${boot}</script>` +
      inline(BUILD.appKit) +
      "<script>__t.k0=performance.now()</script>" +
      inline(kit === "real" ? BUILD.kitReal : BUILD.kitSmall) +
      "<script>__t.k1=performance.now()</script>";
    const doc = isolatedPage(`<body>${inline(BUILD.page)}${inline(BUILD.probe)}`, head);
    say("document", { kit, bytes: doc.length, avoid, tell, hostBack, insets });
    return doc;
  }, []);

  const onMessage = (raw: string) => {
    let m: { agentes?: number; type?: string; id?: string; tool?: string; input?: Input; path?: string } & Record<string, unknown>;
    try {
      m = JSON.parse(raw);
    } catch {
      return;
    }
    if (!m || m.agentes !== 1) return;
    const since = Date.now() - mountAt.current;
    if (m.type === "ready") return say("ready", { since });
    if (m.type === "error") return say("page-error", m);
    if (m.type === "probe") {
      if (m.why === "painted") {
        const t = m.t as Record<string, number>;
        const at = (k: string) => Math.round(t.o + t[k] - mountAt.current);
        return say("painted", {
          kit,
          sinceMount: { head: at("h"), kitStart: at("k0"), kitEnd: at("k1"), pageEnd: at("p1"), paint: at("paint") },
          kitMs: Math.round(t.k1 - t.k0),
          pageMs: Math.round(t.p1 - t.k1),
          headToPaintMs: Math.round(t.paint - t.h),
        });
      }
      if (m.why === "rows") return say("rows", { kit, sinceMount: Math.round((m.o as number) + (m.at as number) - mountAt.current) });
      return say("size", m);
    }
    if (m.type === "dim") {
      setDim(m.on === true);
      return say("dim", { on: m.on });
    }
    if (m.type === "go") {
      if (typeof m.path !== "string" || !/^\/[\w\-./~%]*$/.test(m.path)) return say("refused-go", m.path);
      return go(m.path);
    }
    if (m.type === "unwatch") {
      if (typeof m.id === "string") watches.current.delete(m.id);
      return;
    }
    const tool = typeof m.tool === "string" ? tools[m.tool] : undefined;
    const input = m.input && typeof m.input === "object" ? m.input : {};
    if (m.type === "call") {
      try {
        if (!tool) throw oops("unknown_tool", "This app has no such tool");
        const value = tool.run(input);
        send({ reply: m.id, ok: true, value });
        if (tool.kind === "change") bump();
      } catch (e) {
        send({ reply: m.id, ok: false, error: { code: (e as { code?: string }).code ?? "failed", message: (e as Error).message } });
      }
      return;
    }
    if (m.type === "watch" && typeof m.id === "string") {
      try {
        if (!tool || tool.kind !== "read") throw oops("not_a_read", "Only a read can be kept fresh");
        const value = tool.run(input);
        watches.current.set(m.id, { tool: m.tool as string, input, last: JSON.stringify(value) });
        send({ data: m.id, value });
      } catch (e) {
        send({ data: m.id, error: { code: (e as { code?: string }).code ?? "failed", message: (e as Error).message } });
      }
    }
  };

  const body = (
    <WebView
      ref={web}
      source={{ html: page }}
      {...ISOLATED_WEB_VIEW}
      overScrollMode="never"
      bounces={false}
      style={{ flex: 1, backgroundColor: colors.bg }}
      onLoadStart={() => say("load-start", { since: Date.now() - mountAt.current })}
      onLoadEnd={() => say("load-end", { since: Date.now() - mountAt.current })}
      onMessage={(e) => onMessage(e.nativeEvent.data)}
      onRenderProcessGone={() => say("render-process-gone")}
    />
  );
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <Stack.Screen
        options={{
          ...pushed,
          title: "WhatsApp inbox",
          // A page's dialog asked for it: the bar takes the scrim's tone.
          headerStyle: { backgroundColor: dim ? (theme === "dark" ? "#0b0b0b" : "#99999a") : colors.bg },
        }}
      />
      <Animated.View style={room}>{body}</Animated.View>
    </View>
  );
}
