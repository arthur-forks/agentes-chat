// PROTOTYPE, throwaway. An app's page in the phone app's WebView: the bridge prototype's inbox under the sealed
// frame's policy (`isolatedPage`, `ISOLATED_WEB_VIEW`), with the host's side of the bridge here. Opened in a measuring
// build with `agenteschat://preview/app-page?kit=real&kb=avoid&inset=tell&back=host`. Every fact goes to the device
// log as one `[apppage]` line, and to `Documents/apppage.txt` with the time it was said.
import { isolatedPage } from "@agenteschat/client/lib/isolated-page";
import { AudioModule, RecordingPresets, requestRecordingPermissionsAsync } from "expo-audio";
import * as Clipboard from "expo-clipboard";
import * as DocumentPicker from "expo-document-picker";
import { File, Paths } from "expo-file-system";
import * as ImagePicker from "expo-image-picker";
import { Stack, useLocalSearchParams, usePreventRemove } from "expo-router";
import { type ComponentRef, useEffect, useMemo, useRef, useState } from "react";
import { BackHandler, Platform, Pressable, View } from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import { KeyboardEvents, useReanimatedKeyboardAnimation } from "react-native-keyboard-controller";
import Animated, { useAnimatedStyle } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { FullWindowOverlay } from "react-native-screens";
import { WebView } from "react-native-webview";
import { scheduleOnRN } from "react-native-worklets";
import { hostScript, ISOLATED_WEB_VIEW, STORAGE_STANDINS } from "@/features/blocks/logic";
import { openFile } from "@/features/files/open";
import { rememberLocalCopy } from "@/features/files/source";
import { startPlayback, stopPlayback } from "@/features/voice/playback";
import { appAudio, voiceAudio } from "@/lib/audio-mode";
import { usePushedOptions, useScrollUnderPushedOptions } from "@/ui/navigation";
import { useTheme } from "@/ui/theme";
import { BUILD } from "./build.gen";

type Msg = { id: string; from: string; by?: string; text: string; at: number };
type Conv = { id: string; name: string; phone: string; status: string; unread: number; windowOpen: boolean; messages: Msg[] };
type Input = Record<string, unknown>;

const log = new File(Paths.document, "apppage.txt");
// The clock of the moments: a picture build stops `Date`, so it counts from the first line there.
const clock = () => Date.now();
const say = (what: string, value?: unknown) => {
  const line = `[apppage] ${what} ${value === undefined ? "" : JSON.stringify(value)}`;
  console.log(line);
  try {
    if (!log.exists) log.create();
    log.writeSync(`${clock()} ${line}\n`, { append: true });
  } catch {
    // The device log still has it.
  }
};
const words = (e: unknown) => (e instanceof Error ? `${e.name}: ${e.message}` : String(e));
/** One of the run's own samples as a file of the app's cache. */
function sampleFile(name: string, base64: string) {
  const file = new File(Paths.cache, name);
  if (file.exists) file.delete();
  file.create();
  file.writeSync(base64, { encoding: "base64" });
  return file;
}
const SAMPLES = {
  ogg: ["note.ogg", BUILD.noteOgg],
  opus: ["note.opus", BUILD.noteOgg],
  m4a: ["note.m4a", BUILD.noteM4a],
} as const;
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

type Asked = {
  kit?: string;
  kb?: string;
  inset?: string;
  /** none, host (Android's back press), prevent (the stack's removal refused), edge (a strip of ours), web (the web view's own history). */
  back?: string;
  start?: string;
  n?: string;
  /** Opened straight on `start`, with no route under it. */
  own?: string;
  /** The system's swipe from the edge only, not from anywhere in the page. */
  swipe?: string;
  /** What dims the bar: its own color, or a scrim over it. */
  dim?: string;
  /** The system's own bar, with no color of ours. */
  bar?: string;
  lab?: string;
  /** Against iOS's zoom on a field: `max` a scale limit in the viewport, `16` a field of 16px. */
  fit?: string;
  /** `off`: the web view stops minding the keyboard by itself (iOS). */
  obs?: string;
  /** The page keeps to the part of itself in sight, with the host doing nothing. */
  vv?: string;
  /** How many times the page is shown one after another, to time it. */
  runs?: string;
};

/** A link opened again with another `n` starts the page afresh while the app is already running. */
export function AppPageScreen() {
  const q = useLocalSearchParams<Asked>();
  const [run, setRun] = useState(1);
  const again = () => {
    if (run < Number(q.runs ?? 1)) setTimeout(() => setRun(run + 1), 1200);
    else if (q.runs) say("runs-done", { kit: q.kit, runs: run });
  };
  return <AppPage key={`${JSON.stringify(q)}${run}`} q={q} run={run} onRows={again} />;
}

function AppPage({ q, run, onRows }: { q: Asked; run: number; onRows: () => void }) {
  const kit = q.kit === "real" ? "real" : "small";
  const avoid = q.kb === "avoid";
  const tell = q.inset === "tell";
  const hostBack = q.back === undefined || q.back === "host";
  const webBack = q.back === "web";
  const keyboard = useReanimatedKeyboardAnimation();
  // The room the keyboard takes, given up under the page: the page gets shorter and its bottom bar stays in sight.
  const room = useAnimatedStyle(() => ({ flex: 1, paddingBottom: avoid ? -keyboard.height.value : 0 }));
  const { scheme, colors } = useTheme();
  const insets = useSafeAreaInsets();
  const pushed = usePushedOptions();
  const glass = useScrollUnderPushedOptions();
  const web = useRef<WebView<object>>(null);
  const store = useRef<Conv[]>(seed());
  const seq = useRef(0);
  const watches = useRef(new Map<string, { tool: string; input: Input; last: string }>());
  const routes = useRef<string[]>(q.start && q.start !== "/" ? (q.own ? [q.start] : ["/", q.start]) : ["/"]);
  // How many routes the host keeps, in state: what the swipe does follows it.
  const [depth, setDepth] = useState(routes.current.length);
  const [barFoot, setBarFoot] = useState(0);
  const frame = useRef<ComponentRef<typeof View>>(null);
  const picked = useRef<{ id: string; uri: string; name: string } | null>(null);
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

  // The address is the host's: a route asked for is pushed, always. A step back is a message of its own (`back`).
  const go = (path: string) => {
    const r = routes.current;
    if (path === top()) return;
    r.push(path);
    setDepth(r.length);
    say("route", { stack: r });
    send({ route: path, forward: true });
  };
  /** One route back inside the app, or the fallback when the page was opened straight here. */
  const back = (by: string, fallback = "/") => {
    const r = routes.current;
    if (r.length > 1) r.pop();
    else if (r[0] !== fallback) r[0] = fallback;
    setDepth(r.length);
    say("back", { by, stack: r });
    send({ route: top() });
  };
  // The stack's own way: a removal of this screen (the swipe, the bar's button) is refused while a route is under.
  usePreventRemove((q.back === "prevent" || q.back === "edge" || webBack) && depth > 1, ({ data }) =>
    back(`removal refused: ${data.action.type}`),
  );
  // A strip of ours over the page's left edge, with the system's swipe off while a route is under.
  const strip = usePanGesture({
    enabled: q.back === "edge" && depth > 1,
    activeOffsetX: [-1e6, 12],
    failOffsetY: [-24, 24],
    maxPointers: 1,
    onDeactivate: (e) => {
      "worklet";
      if (e.canceled || (e.translationX < 90 && e.velocityX < 500)) return;
      scheduleOnRN(back, "our edge strip");
    },
  });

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
    say("screen", { mounted: true, back: q.back, run });
    return () => {
      stopPlayback();
      say("screen", { mounted: false, stack: routes.current });
    };
  }, []);

  useEffect(() => {
    say("theme", theme);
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
      lab: q.lab === "1",
      webBack,
    }).replace(/</g, "\\u003c");
    const head =
      STORAGE_STANDINS +
      `<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover${q.fit === "max" ? ",maximum-scale=1" : ""}">` +
      // Under the system's own bar the page starts at the screen's top, so its content is moved below the bar.
      (q.bar === "system" ? `<style>body{padding-top:${insets.top + 54}px!important}.ap{height:calc(100vh - ${insets.top + 54}px)}[data-dialog]{top:${insets.top + 56}px!important}</style>` : "") +
      (q.vv ? "<style>.ap{height:var(--seen,100vh)}</style><script>visualViewport.addEventListener('resize',function(){document.documentElement.style.setProperty('--seen',visualViewport.height*visualViewport.scale+'px');scrollTo(0,0)})</script>" : "") +
      (q.fit === "16" ? "<style>textarea,input{font-size:16px!important}</style>" : "") +
      "<script>window.__t={h:performance.now(),o:performance.timeOrigin}</script>" +
      `<style>${BUILD.css}${kit === "real" ? BUILD.cssReal : ""}</style>` +
      `<script>window.__app=${boot}</script>` +
      inline(BUILD.appKit) +
      "<script>__t.k0=performance.now()</script>" +
      inline(kit === "real" ? BUILD.kitReal : BUILD.kitSmall) +
      "<script>__t.k1=performance.now()</script>";
    const doc = isolatedPage(`<body>${inline(BUILD.page)}${inline(BUILD.probe)}${inline(BUILD.lab)}`, head);
    say("document", { kit, bytes: doc.length, avoid, tell, hostBack, insets });
    return doc;
  }, []);

  /** Plays one of the samples as the product plays a voice message, and says where it got. */
  const play = (what: "ogg" | "opus" | "m4a") => {
    const [name, base64] = SAMPLES[what];
    const file = sampleFile(name, base64);
    const from = Date.now();
    let furthest = 0;
    let over = false;
    const done = (value: object) => {
      if (over) return;
      over = true;
      say("sound", { name, ms: Date.now() - from, furthest: Math.round(furthest * 100) / 100, ...value });
      send({ told: `sound ${name}`, value });
    };
    setTimeout(() => done({ result: "nothing after 8 s" }), 8000);
    startPlayback({
      id: `proto-${what}`,
      source: { uri: file.uri },
      // Unknown on purpose: the player's own reading of the length is part of the answer.
      durationMs: 0,
      from: 0,
      speed: 1,
      onProgress: (at) => {
        furthest = Math.max(furthest, at);
      },
      onEnd: () => done({ result: "played to its end" }),
      onError: (reason) => done({ result: "failed", reason }),
    }).catch((e) => done({ result: "threw", reason: words(e) }));
  };

  /** Two seconds of the phone's microphone with the voice message's own settings (`useVoiceTake`). */
  const record = async () => {
    const asked = await requestRecordingPermissionsAsync();
    say("microphone", { granted: asked.granted, status: asked.status });
    if (!asked.granted) return;
    const preset = { ...RecordingPresets.HIGH_QUALITY, sampleRate: 22_050, numberOfChannels: 1, bitRate: 48_000, isMeteringEnabled: true };
    const native = {
      extension: preset.extension,
      sampleRate: preset.sampleRate,
      numberOfChannels: preset.numberOfChannels,
      bitRate: preset.bitRate,
      isMeteringEnabled: true,
      ...(Platform.OS === "ios" ? preset.ios : preset.android),
    };
    say("recorder-options", native);
    try {
      await voiceAudio(true);
      const recorder = new AudioModule.AudioRecorder(native as never);
      await recorder.prepareToRecordAsync();
      recorder.record();
      await new Promise((ok) => setTimeout(ok, 2000));
      const status = recorder.getStatus();
      await recorder.stop();
      const uri = recorder.uri;
      const file = uri ? new File(uri) : null;
      const kept = new File(Paths.document, `recording${preset.extension}`);
      if (kept.exists) kept.delete();
      file?.copySync(kept);
      const head = file ? Array.from(file.bytesSync().slice(0, 48), (b) => (b > 31 && b < 127 ? String.fromCharCode(b) : ".")).join("") : null;
      say("recorded", { name: uri?.split("/").pop(), size: file?.size, status, head });
      send({ told: "recorded", value: { name: uri?.split("/").pop(), size: file?.size } });
    } catch (e) {
      say("recorder-failed", words(e));
      send({ told: "recorder", value: words(e) });
    } finally {
      void appAudio();
    }
  };

  /** The host's own picker: the page hears names and sizes, never the bytes. */
  const pick = async (from: unknown) => {
    try {
      const at = Date.now();
      const res =
        from === "photos"
          ? await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 1 })
          : await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true, multiple: true });
      const files = res.canceled
        ? []
        : res.assets.map((a) => ({
            name: ("name" in a ? a.name : a.fileName) ?? "picture",
            size: (a as { size?: number; fileSize?: number }).size ?? (a as { fileSize?: number }).fileSize,
            type: a.mimeType,
          }));
      say("picked", { from, canceled: res.canceled, files, openMs: Date.now() - at });
      send({ told: "picked", value: files });
      send({ ask: "alive" });
    } catch (e) {
      say("picker-failed", words(e));
    }
  };

  /** The product's own viewer over the page, on a file this phone holds. */
  const view = () => {
    if (!picked.current) {
      const file = sampleFile("Shop front.jpg", BUILD.pictureJpg);
      picked.current = { id: "proto-picture", uri: file.uri, name: "Shop front.jpg" };
      rememberLocalCopy("proto-picture", file.uri);
    }
    say("viewer", picked.current.name);
    openFile({ id: picked.current.id, title: picked.current.name, kind: "file" });
    setTimeout(() => send({ ask: "alive" }), 1500);
  };

  const copy = async (text: string) => {
    await Clipboard.setStringAsync(text);
    say("copied", { by: "host", now: await Clipboard.getStringAsync() });
    send({ told: "host copy", value: "ok" });
  };

  const onMessage = (raw: string) => {
    let m: { agentes?: number; type?: string; id?: string; tool?: string; input?: Input; path?: string } & Record<string, unknown>;
    try {
      m = JSON.parse(raw);
    } catch {
      return;
    }
    if (!m || m.agentes !== 1) return;
    const since = Date.now() - mountAt.current;
    if (m.type === "ready") return say("ready", { since, wire: m.wire });
    if (m.type === "lab") return say(`page:${String(m.what)}`, m.value);
    if (m.type === "lab-ready") {
      // The two pictures the host hands in, and a message type this page does not know.
      send({ picture: { mime: "image/webp", base64: BUILD.pictureWebp } });
      send({ picture: { mime: "image/jpeg", base64: BUILD.pictureJpg } });
      return send({ fromANewerHost: true });
    }
    if (m.type === "pick") return void pick(m.from);
    if (m.type === "view") return view();
    if (m.type === "play") return play(m.what === "ogg" ? "ogg" : m.what === "opus" ? "opus" : "m4a");
    if (m.type === "record") return void record();
    if (m.type === "copy") return void copy(String(m.text).slice(0, 10_000));
    if (m.type === "pasted") return void Clipboard.getStringAsync().then((now) => say("clipboard-now", now));
    if (m.type === "back") return back(m.by === "popstate" ? "the web view's history" : "the page's back", typeof m.fallback === "string" ? m.fallback : "/");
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
      if (m.why === "rows") {
        say("rows", { kit, run, sinceMount: Math.round((m.o as number) + (m.at as number) - mountAt.current) });
        return onRows();
      }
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
      return;
    }
    say("ignored", m);
  };

  const undim = (by: string) => {
    say("undim", by);
    setDim(false);
    send({ undim: true });
  };

  const body = (
    <WebView
      ref={web}
      source={{ html: page }}
      {...ISOLATED_WEB_VIEW}
      removeIosKeyboardObserver={q.obs === "off"}
      overScrollMode="never"
      bounces={false}
      style={{ flex: 1, backgroundColor: colors.bg }}
      onLoadStart={() => say("load-start", { since: Date.now() - mountAt.current })}
      onLoadEnd={() => say("load-end", { since: Date.now() - mountAt.current })}
      onMessage={(e) => onMessage(e.nativeEvent.data)}
      onRenderProcessGone={() => say("render-process-gone")}
      onContentProcessDidTerminate={() => say("content-process-ended")}
      allowsBackForwardNavigationGestures={webBack && depth > 1}
    />
  );
  const over = q.dim === "over" && Platform.OS === "ios";
  // The page dims itself with black at 40%; the bar takes the same tone.
  const barColor = dim && !over ? (theme === "dark" ? "#0b0b0b" : "#99999a") : colors.bg;
  return (
    <View
      ref={frame}
      style={{ flex: 1, backgroundColor: colors.bg }}
      onLayout={() =>
        frame.current?.measureInWindow((x, y, width, height) => {
          setBarFoot(y);
          say("frame", { x, y, width, height, insets });
        })
      }
    >
      <Stack.Screen
        options={{
          ...pushed,
          ...(q.bar === "system" ? glass : { headerStyle: { backgroundColor: barColor } }),
          title: "WhatsApp inbox",
          // Our strip and the web view's own swipe take the system's place while a route of the app is under.
          gestureEnabled: !((q.back === "edge" || webBack) && depth > 1),
          ...(q.swipe === "edge" ? { fullScreenGestureEnabled: false } : {}),
        }}
      />
      <Animated.View style={room}>{body}</Animated.View>
      {q.back === "edge" && depth > 1 ? (
        <GestureDetector gesture={strip}>
          <View style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: 24 }} />
        </GestureDetector>
      ) : null}
      {over && dim ? (
        <FullWindowOverlay>
          <Pressable
            accessibilityLabel="Dimmed bar"
            onPress={() => undim("a press on the dimmed bar")}
            style={{ position: "absolute", left: 0, right: 0, top: 0, height: q.bar === "system" ? insets.top + 54 : barFoot, backgroundColor: "rgba(0,0,0,0.4)" }}
          />
        </FullWindowOverlay>
      ) : null}
    </View>
  );
}
