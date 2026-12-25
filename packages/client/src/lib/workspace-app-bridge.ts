/**
 * The host's side of the Bridge (ADR 0410 §3), the same on the web and on the phone: hears what an app's page says, weighs
 * it, and answers. What opens, moves or dims is the host's own to do (`AppBridgeHost`).
 */
import {
  APP_FILES_SHOWN,
  APP_MARK_PATH_CHARS,
  APP_MARK_WORDS_CHARS,
  APP_MARKS_FOLLOWED,
  APP_PAGE_ERROR_CHARS,
  APP_PAGE_MESSAGE_BYTES,
  APP_PAGE_MESSAGES_A_SECOND,
  APP_PAGE_NAMES,
  APP_PAGE_REPORTS,
  APP_PAGE_STACK_CHARS,
  APP_PAGE_WATCH_EVERY_MS,
  APP_PAGE_WATCHES,
  APP_PICKED_FILES,
} from "@agenteschat/adapters/app-guards";
import type { Look, SoundAsk, SoundNow, Standing } from "@agenteschat/app-kit-runtime/host";
import type { PageErrorKind, PlaceBox, PlacesSaid, ToPage } from "@agenteschat/app-kit-runtime/wire";
import type {
  AppPageAnswer,
  AppPageAsk,
  AppPageNews,
  AppPageThing,
  AppPictureWidth,
  WorkspaceAppAddedFile,
  WorkspaceAppLevel,
} from "../api/types";
import type { AppPageLine, AppPageStale } from "../realtime/app-pages";
import { appRoute } from "./workspace-app-address";
import { APP_NAMED, APP_OPENS, type AppFailure, type AppOpenKind } from "./workspace-app-page";

/** What the page was last told of itself. */
export interface AppPageTold {
  route: string;
  look: Look;
  standing: Standing;
  /** What the person may do with the app. */
  level: WorkspaceAppLevel;
  inset: number;
}

/** What a page asks its person to add (ADR 0415 §5). `to` stands for the app's folder. */
export interface AppPick {
  to: string;
  /** How many it takes, up to `APP_PICKED_FILES`. */
  most: number;
  /** What they dropped or pasted on the page, and so far only there. */
  files: File[];
}

/** An element that a person marked: its place in the page and what it says, both in the page's own words. */
export interface AppMarked {
  path: string;
  words: string;
}
export type { PlaceBox, PlacesSaid };

export interface AppBridgeHost {
  /** Says something to the page, as the text it takes. */
  post(text: string): void;
  /** Runs a tool as the person looking. Throws where the server can't be reached. */
  call(ask: AppPageAsk): Promise<AppPageAnswer & AppPageNews>;
  /** A refusal's sentence, in the person's language. */
  say(failure: AppFailure): string;
  /** The page is on screen. */
  ready(): void;
  go(route: string): void;
  back(fallback: string): void;
  dim(on: boolean): void;
  copy(text: string): void;
  /** Opens the product's own dialog for one of the app's accounts (ADR 0408 §7): the page hears nothing of it. */
  connect(account: string): void;
  /** Opens the card on which the person lends the app something of theirs, at `what` where it is a name (ADR 0409 §8). */
  review(what: string | undefined): void;
  open(kind: AppOpenKind, id: string): void;
  report(error: { kind: PageErrorKind; message: string; stack?: string }): void;
  /** A small picture of a file, as base64. Throws where the server can't be reached. */
  picture(ref: string, width: AppPictureWidth): Promise<AppPageAnswer>;
  /** Opens a file in the product's own viewer, or downloads it: the page hears nothing of it. */
  file(ref: string, to: "open" | "download"): void;
  /** Has the person add files in the product's own dialog. Null: they added none. */
  pick(ask: AppPick): Promise<WorkspaceAppAddedFile[] | null>;
  /** How long a sound plays, in milliseconds. Throws where the server can't be reached. */
  length(ref: string): Promise<AppPageAnswer>;
  /** What these are called, null for each that the app may not read. Throws where the server can't be reached. */
  names(things: AppPageThing[]): Promise<AppPageAnswer>;
  /** The people the app is open to, by any part of their name. Throws where the server can't be reached. */
  people(typed: string): Promise<AppPageAnswer>;
  /** Plays or pauses a sound, one at a time: `AppBridge.sound` says how it goes. */
  sound(ask: Required<SoundAsk>): void;
  /**
   * Has the person record something for the folder `to` stands for, in the product's own recorder. Null: nothing was
   * kept. More than one where the phone could not make one file of it.
   */
  record(to: string): Promise<AppRecorded[] | null>;
  /** Where the elements that `AppBridge.mark` follows are now, and the one under the pointer. */
  rects(rects: PlacesSaid): void;
  /** The element the person marked. Null: they gave it up. */
  marked(mark: AppMarked | null): void;
}
/** Where the page's sound stands, as its host says it. */
export type { SoundNow };
/** A recording as the page hears of it. */
export interface AppRecorded extends WorkspaceAppAddedFile {
  /** As counted while it was recorded. */
  seconds: number;
}

/** `first`: somebody waits for it, and not only for what others changed. */
interface Run {
  first: boolean;
  done: Promise<void>;
}
interface Watch {
  id: number;
  tool: string;
  input: unknown;
  /** The last answer sent, as text: the page hears only one that differs. */
  sent?: string;
  /**
   * What the last run read, as the server sealed it, and the number it is held under. None while it runs, nor where the
   * server didn't answer.
   */
  held?: { id: number; seen: string };
  /** To be run again once the page is on screen, or its own calls are done. */
  due: boolean;
  /** Runs in a row that a limit held back, or that never reached the server. */
  tries: number;
  running?: Run;
  startedAt?: number;
  /** The run that starts once the one going has ended, and it may be read again. */
  next?: Run;
  /** Runs it again before what stands for the files in its answer ends. */
  renewal?: ReturnType<typeof setTimeout>;
}

const text = (value: unknown, max: number) => (typeof value === "string" ? value.slice(0, max) : "");
/** Refused before any code of the app's ran, so nothing it keeps can have changed. */
const NEVER_RAN = new Set(["unknown_tool", "invalid_input", "message_too_large", "rate_limited", "paused"]);
/** The kit writes a message's id right after its type, so it is known of one too large to read. */
const HEAD = /^\{"agentes":1,"type":"(call|watch|picture|pick|length|record|lookup)","id":(\d{1,15}),/;
/** An id, or a wiki page's name in its folders. */
const THING = /^(?=.{1,200}$)[\w-]+(\/[\w-]+)*$/;
/** What an app may call an account of its own: a name in code. */
const ACCOUNT = /^[A-Za-z_$][\w$]{0,199}$/;
/** What stands for a file or a folder: text the server signed, which only it can read. */
const REF = /^[\w-]{1,3900}\.[\w-]{1,100}$/;
/** An element's place as the kit writes it, `main>section:2>button`: never a rule or markup. */
const PATH = /^[a-z0-9][a-z0-9:>#._-]*$/i;
/** A box no page has. */
const FAR = 100_000;
const boxOf = (raw: unknown): PlaceBox | null =>
  Array.isArray(raw) && raw.length === 4 && raw.every((n) => Number.isFinite(n) && Math.abs(n) < FAR)
    ? (raw as PlaceBox)
    : null;
const WIDTHS: AppPictureWidth[] = [96, 480, 960];
/** Small pictures asked of the server at a time: a page of hundreds leaves room for its calls. */
const PICTURES_AT_ONCE = 4;
/** Questions for names at a time, and those that wait: each is of up to `APP_PAGE_NAMES`. */
const LOOKUPS_AT_ONCE = 2;
const LOOKUPS_WAITING = 20;
/** The longest text a PersonPicker looks for people by. */
const TYPED_CHARS = 200;
const SECOND = 1000;
/** Codes that only say there is no room now: the page's last answer stands. */
const NO_ROOM = new Set(["rate_limited", "limit_reached"]);
/** How long until such a Watch runs again by itself, or one that never reached the server: longer each time in a row. */
const AGAIN_S = [1, 2, 4, 8, 15];

/** The size of a text as UTF-8, counted only as far as it matters. */
function past(value: string, most: number): boolean {
  if (value.length > most) return true;
  let bytes = value.length;
  for (let i = 0; i < value.length && bytes <= most; i++) {
    const code = value.charCodeAt(i);
    // Half of a pair counts 2: a whole one is 4 bytes.
    if (code > 0x7f) bytes += code > 0x7ff && (code < 0xd800 || code > 0xdfff) ? 2 : 1;
  }
  return bytes > most;
}

interface Asked {
  id: number;
  ask: () => Promise<AppPageAnswer>;
  tries: number;
}
/**
 * What a page waits for that is no call of its app's, asked of the server a few at a time and in the page's order. Where
 * the server has no room now they all wait, and one that can't be had is null: the page isn't told why.
 */
class AskLine {
  private readonly line: Asked[] = [];
  private going = 0;
  private until = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private closed = false;
  constructor(
    private readonly atOnce: number,
    private readonly most: number,
    private readonly answered: (id: number, value: unknown) => void,
  ) {}

  /** False: too many wait already. */
  add(id: number, ask: Asked["ask"]): boolean {
    if (this.line.length >= this.most) return false;
    this.line.push({ id, ask, tries: 0 });
    this.go();
    return true;
  }
  close(): void {
    this.closed = true;
    clearTimeout(this.timer);
  }

  private go(): void {
    while (!this.closed && this.going < this.atOnce) {
      const [one] = this.line;
      if (!one) return;
      const wait = this.until - Date.now();
      if (wait > 0) {
        this.timer ??= setTimeout(() => {
          this.timer = undefined;
          this.go();
        }, wait);
        return;
      }
      this.line.shift();
      this.going++;
      void this.run(one).finally(() => {
        this.going--;
        this.go();
      });
    }
  }
  private async run(one: Asked): Promise<void> {
    const answer = await one.ask().catch(
      (): AppPageAnswer => ({
        ok: false,
        error: { code: "unreachable", retryable: true },
      }),
    );
    if (!answer.ok && answer.error.retryable && one.tries < AGAIN_S.length) {
      const seconds = answer.error.seconds ?? AGAIN_S[one.tries++] ?? 1;
      this.until = Math.max(this.until, Date.now() + seconds * SECOND);
      this.line.unshift(one);
      return;
    }
    this.answered(one.id, answer.ok ? (answer.value ?? null) : null);
  }
}

export class AppBridge {
  private readonly watches = new Map<number, Watch>();
  private readonly told: AppPageTold;
  private isReady = false;
  private closed = false;
  private reports = 0;
  private window = { from: 0, heard: 0 };
  /** Until then the server refuses this person's calls, or their Watches: asking it again would only add to them. */
  private readonly wait = { call: 0, watch: 0 };
  private line: AppPageLine | null = null;
  private lastHeld = 0;
  private visible = true;
  /** Calls of the page's that may change something and aren't answered yet. */
  private acting = 0;
  /** Small pictures the page waits for, and the lengths of sounds. */
  private readonly pictures = new AskLine(PICTURES_AT_ONCE, APP_FILES_SHOWN, (id, value) => this.give(id, value));
  private readonly lookups = new AskLine(LOOKUPS_AT_ONCE, LOOKUPS_WAITING, (id, value) => this.give(id, value));
  private picking = false;
  /** What the page is asked of its elements. */
  private marks = { on: false, track: [] as string[] };

  /** `now` is what the document was written with; `reads`, the tools that change nothing. */
  constructor(
    private readonly host: AppBridgeHost,
    private readonly now: AppPageTold,
    private readonly reads: ReadonlySet<string>,
  ) {
    this.told = { ...now };
  }

  /**
   * Hears one message as it came from the frame. Anything that isn't one of the page's is nothing. All are text but one:
   * files that a person dropped or pasted there, which no text holds.
   */
  hear(raw: unknown): void {
    if (this.closed) return;
    const dropped = typeof File !== "undefined" && typeof raw === "object" && raw !== null;
    if (typeof raw !== "string" && !dropped) return;
    const at = Date.now();
    if (at - this.window.from >= SECOND) this.window = { from: at, heard: 0 };
    const flood = ++this.window.heard > APP_PAGE_MESSAGES_A_SECOND;
    if (typeof raw !== "string") {
      const m = raw as Record<string, unknown>;
      if (m.agentes !== 1 || m.type !== "pick" || !Array.isArray(m.files)) return;
      // One more than may be added, for the dialog to say so.
      const files = m.files.slice(0, APP_PICKED_FILES + 1).filter((one): one is File => one instanceof File);
      if (!flood && files.length > 0) this.pick(m, files);
      else if (typeof m.id === "number") this.send({ type: "reply", id: m.id, ok: true, value: null });
      return;
    }
    if (flood || past(raw, APP_PAGE_MESSAGE_BYTES)) {
      const [, type, id] = HEAD.exec(raw) ?? [];
      if (id)
        this.answer(
          type === "watch" ? "data" : "reply",
          Number(id),
          flood
            ? { code: "rate_limited", seconds: 1, retryable: true }
            : { code: "message_too_large", retryable: false },
        );
      return;
    }
    let message: Record<string, unknown>;
    try {
      message = JSON.parse(raw) as typeof message;
    } catch {
      return;
    }
    if (typeof message !== "object" || message === null || message.agentes !== 1) return;
    this.take(message);
  }

  private take(m: Record<string, unknown>): void {
    const { host } = this;
    switch (m.type) {
      case "ready":
        // What moved while the page was loading was said to nobody.
        this.isReady = true;
        this.tell();
        if (this.follows()) this.send({ type: "mark", ...this.marks });
        host.ready();
        break;
      case "call":
      case "watch":
        if (typeof m.id !== "number" || typeof m.tool !== "string") return;
        if (m.noJson === true) {
          this.answer(m.type === "call" ? "reply" : "data", m.id, { code: "invalid_input", retryable: false });
          return;
        }
        if (m.type === "call") void this.call(m.id, m.tool, m.input);
        else this.watch(m.id, m.tool, m.input);
        break;
      case "unwatch":
        this.unwatch(m.id as number);
        break;
      case "go": {
        const route = appRoute(m.path);
        if (route !== null) host.go(route);
        break;
      }
      case "back":
        host.back(appRoute(m.fallback) ?? "/");
        break;
      case "dim":
        host.dim(m.on === true);
        break;
      case "copy":
        if (typeof m.text === "string" && m.text) host.copy(m.text);
        break;
      case "connect":
        // What accounts it has, the server says: any other name opens nothing.
        if (typeof m.account === "string" && ACCOUNT.test(m.account)) host.connect(m.account);
        break;
      case "review":
        host.review(typeof m.what === "string" && ACCOUNT.test(m.what) ? m.what : undefined);
        break;
      case "picture":
      case "length": {
        const { id, ref } = m;
        if (typeof id !== "number") return;
        const width = m.type === "picture" ? WIDTHS.find((one) => one === m.width) : undefined;
        if (typeof ref !== "string" || !REF.test(ref) || (m.type === "picture" && !width))
          return void this.give(id, null);
        this.asked(this.pictures, id, () => (width ? host.picture(ref, width) : host.length(ref)));
        break;
      }
      case "lookup":
        this.lookup(m);
        break;
      case "file":
        if (typeof m.ref === "string" && REF.test(m.ref)) host.file(m.ref, m.to === "download" ? "download" : "open");
        break;
      case "sound":
        if (typeof m.ref === "string" && REF.test(m.ref) && (m.to === "play" || m.to === "pause"))
          host.sound({ ref: m.ref, to: m.to, at: Number.isFinite(m.at) ? Math.max(0, m.at as number) : 0 });
        break;
      case "record":
        this.dialog(m, (to) => host.record(to));
        break;
      case "pick":
        this.pick(m, []);
        break;
      case "rects": {
        if (!this.follows()) return;
        const said = Object(m.places) as Record<string, unknown>;
        const places: PlacesSaid["places"] = {};
        for (const path of this.marks.track) {
          const box = Object.hasOwn(said, path) ? boxOf(said[path]) : null;
          if (box) places[path] = box;
        }
        host.rects({ places, over: this.marks.on ? boxOf(m.over) : null });
        break;
      }
      case "marked":
        if (!this.marks.on) return;
        if (m.path === null) host.marked(null);
        else if (typeof m.path === "string" && m.path.length <= APP_MARK_PATH_CHARS && PATH.test(m.path))
          host.marked({ path: m.path, words: text(m.words, APP_MARK_WORDS_CHARS).replace(/\s+/g, " ").trim() });
        break;
      case "open": {
        const kind = APP_OPENS.find((one) => one === m.kind);
        if (kind && typeof m.id === "string" && THING.test(m.id)) host.open(kind, m.id);
        break;
      }
      case "error": {
        if (++this.reports > APP_PAGE_REPORTS) return;
        const kind = m.kind === "load" || m.kind === "draw" ? m.kind : "code";
        const stack = text(m.stack, APP_PAGE_STACK_CHARS);
        host.report({ kind, message: text(m.message, APP_PAGE_ERROR_CHARS), ...(stack ? { stack } : {}) });
      }
    }
  }

  /** What the page asked for, or null where there is nothing to say: a picture is then its file's tile. */
  private give(id: number, value: unknown): void {
    this.send({ type: "reply", id, ok: true, value });
  }
  private asked(line: AskLine, id: number, ask: () => Promise<AppPageAnswer>): void {
    if (!line.add(id, ask)) this.answer("reply", id, { code: "rate_limited", seconds: 1, retryable: true });
  }

  /** The names of what the page holds the ids of, or the people whom something it typed is about. */
  private lookup({ id, things, people }: Record<string, unknown>): void {
    if (typeof id !== "number") return;
    if (typeof people === "string")
      return void this.asked(this.lookups, id, () => this.host.people(people.slice(0, TYPED_CHARS)));
    if (!Array.isArray(things) || things.length === 0 || things.length > APP_PAGE_NAMES)
      return void this.give(id, null);
    // One that names nothing has no name, and doesn't cost the others theirs.
    const its = things.map((thing: { kind?: unknown; id?: unknown } | null): AppPageThing | null => {
      const kind = APP_NAMED.find((one) => one === thing?.kind);
      return kind && typeof thing?.id === "string" && THING.test(thing.id) ? { kind, id: thing.id } : null;
    });
    const real = its.filter((one) => one !== null);
    if (real.length === 0) return void this.give(id, its);
    this.asked(this.lookups, id, async () => {
      const answer = await this.host.names(real);
      if (!answer.ok) return answer;
      const names = [...(answer.value as unknown[])];
      return { ok: true, value: its.map((one) => (one ? (names.shift() ?? null) : null)) };
    });
  }

  private pick(m: Record<string, unknown>, files: File[]): void {
    const most = Number.isInteger(m.most)
      ? Math.min(APP_PICKED_FILES, Math.max(1, m.most as number))
      : APP_PICKED_FILES;
    this.dialog(m, (to) => this.host.pick({ to, most, files }));
  }
  /** One dialog at a time, whatever the page asks. */
  private dialog(m: Record<string, unknown>, open: (to: string) => Promise<WorkspaceAppAddedFile[] | null>): void {
    const { id, to } = m;
    if (typeof id !== "number") return;
    const done = (value: WorkspaceAppAddedFile[] | null) => this.send({ type: "reply", id, ok: true, value });
    if (typeof to !== "string" || !REF.test(to) || this.picking) return void done(null);
    this.picking = true;
    void open(to)
      .catch(() => null)
      .then((added) => {
        this.picking = false;
        done(added);
      });
  }

  private follows(): boolean {
    return this.marks.on || this.marks.track.length > 0;
  }
  /** Has the person's next press mark an element, and follows where these are, the first of them first. */
  mark(on: boolean, track: readonly string[]): void {
    this.marks = { on, track: track.slice(0, APP_MARKS_FOLLOWED) };
    if (this.isReady) this.send({ type: "mark", ...this.marks });
  }
  /** Brings an element into sight. */
  reveal(path: string): void {
    if (this.isReady) this.send({ type: "mark", reveal: path });
  }

  /** Where the sound the page asked for stands. */
  sound(sound: SoundNow): void {
    this.send({ type: "sound", sound });
  }

  private send(message: ToPage): void {
    if (!this.closed) this.host.post(JSON.stringify({ agentes: 1, ...message }));
  }

  private answer(type: "reply" | "data", id: number, failure: AppFailure): void {
    this.send({ type, id, ...this.saying({ ok: false, error: failure }) });
  }

  /** An answer as the page takes it: a refusal in the person's words. */
  private saying(answer: AppPageAnswer) {
    if (answer.ok) return { ok: true as const, value: answer.value };
    const { seconds: _, ...error } = answer.error;
    return { ok: false as const, error: { ...error, message: this.host.say(answer.error) } };
  }

  private async run(ask: AppPageAsk): Promise<AppPageAnswer & AppPageNews> {
    const kind = ask.watch ? "watch" : "call";
    const left = this.wait[kind] - Date.now();
    if (left > 0)
      return { ok: false, error: { code: "rate_limited", seconds: Math.ceil(left / SECOND), retryable: true } };
    const answer = await this.host
      .call(ask)
      .catch((): AppPageAnswer => ({ ok: false, error: { code: "unreachable", retryable: true } }));
    if (!answer.ok && answer.error.code === "rate_limited" && answer.error.seconds)
      this.wait[kind] = Date.now() + answer.error.seconds * SECOND;
    return answer;
  }

  private async call(id: number, tool: string, input: unknown): Promise<void> {
    if (this.reads.has(tool)) {
      const answer = await this.run({ tool, input, watch: false });
      return this.send({ type: "reply", id, ...this.saying(answer) });
    }
    const held = [...this.watches.values()].flatMap((watch) => watch.held ?? []);
    this.acting++;
    const { stale, ...answer } = await this.run({
      tool,
      input,
      watch: false,
      ...(held.length > 0 && { watches: held }),
    });
    this.acting--;
    // The fresh answers go before the reply, so that a change shown early never blinks out (ADR 0410 §3). One that
    // began to run meanwhile may have read what was there before.
    if (answer.ok || !NEVER_RAN.has(answer.error.code)) {
      const same = new Set(stale && held.filter((one) => !stale.includes(one.id)));
      await this.refresh((watch) => watch.due || !watch.held || !same.has(watch.held), true);
    }
    this.runDue();
    this.send({ type: "reply", id, ...this.saying(answer) });
  }

  private watch(id: number, tool: string, input: unknown): void {
    // Counted as it is asked for, not once it is answered.
    if (this.watches.size >= APP_PAGE_WATCHES && !this.watches.has(id)) {
      this.answer("data", id, { code: "too_many_watches", retryable: false });
      return;
    }
    this.unwatch(id);
    const watch: Watch = { id, tool, input, due: false, tries: 0 };
    this.watches.set(id, watch);
    void this.fresh(watch);
  }

  private unwatch(id: number): void {
    const watch = this.watches.get(id);
    this.watches.delete(id);
    if (watch) this.letGo(watch);
  }
  private letGo(watch: Watch): void {
    clearTimeout(watch.renewal);
    if (watch.held) this.line?.drop(watch.held.id);
    watch.held = undefined;
  }

  /** Runs those Watches again, and is done once the page heard what differs. */
  private async refresh(which: (watch: Watch) => boolean, first = false): Promise<void> {
    await Promise.all([...this.watches.values()].filter(which).map((watch) => this.fresh(watch, first)));
  }
  /** All that the page keeps fresh is asked again, by whoever answers it now. */
  refreshAll(): void {
    void this.refresh(() => true, true);
  }
  /** What waited runs, unless nobody would see it. */
  private runDue(): void {
    if (this.visible) void this.refresh((watch) => watch.due);
  }

  /** The person's connection, which says when an answer is out of date. Null: there is none for now. */
  follow(open: ((onStale: AppPageStale) => AppPageLine) | null): void {
    this.line?.close();
    this.line = open?.((ids) => this.stale(ids)) ?? null;
    for (const { held } of this.watches.values()) if (held) this.line?.hold(held.id, held.seen);
  }

  /** These answers may be others by now. */
  private stale(ids: readonly number[]): void {
    for (const watch of this.watches.values()) {
      if (!watch.held || !ids.includes(watch.held.id)) continue;
      watch.held = undefined;
      watch.due = true;
    }
    // Most likely it was the page's own call, whose answer says the same in a moment: run after it, once.
    if (this.acting > 0) setTimeout(() => this.runDue(), APP_PAGE_WATCH_EVERY_MS);
    else this.runDue();
  }

  /** Whether anybody can see the page. While nobody can, what others change waits. */
  show(visible: boolean): void {
    this.visible = visible;
    this.runDue();
  }

  /**
   * One run that starts from now on: one that is already going may have read what was there before. One somebody waits
   * for doesn't wait for that one, which may stand in line behind everybody else's.
   */
  private fresh(watch: Watch, first = false): Promise<void> {
    if (watch.next && (watch.next.first || !first)) return watch.next.done;
    const going = first && !watch.running?.first ? undefined : watch.running;
    const wait = (watch.startedAt ?? 0) + APP_PAGE_WATCH_EVERY_MS - Date.now();
    if (!going && wait <= 0) return this.start(watch, first);
    const rest = wait > 0 && new Promise((done) => setTimeout(done, wait));
    const next: Run = {
      first,
      done: Promise.all([going?.done, rest]).then(() => (watch.next === next ? this.start(watch, first) : undefined)),
    };
    watch.next = next;
    return next.done;
  }

  private start(watch: Watch, first: boolean): Promise<void> {
    watch.next = undefined;
    watch.due = false;
    watch.startedAt = Date.now();
    // From here on the server tells of what comes after this run, once it is held under what it reads.
    this.letGo(watch);
    // The page has nothing to show until its first answer.
    const run: Run = { first: first || watch.sent === undefined, done: Promise.resolve() };
    watch.running = run;
    run.done = this.read(watch, run).finally(() => {
      if (watch.running === run) watch.running = undefined;
    });
    return run.done;
  }

  private async read(watch: Watch, run: Run): Promise<void> {
    const gone = () => this.watches.get(watch.id) !== watch;
    if (gone()) return;
    const { seen, again, ...answer } = await this.run({
      tool: watch.tool,
      input: watch.input,
      watch: true,
      ...(run.first && { first: true as const }),
    });
    if (gone() || watch.running !== run) return;
    const noRoom = !answer.ok && NO_ROOM.has(answer.error.code);
    if (noRoom || (!answer.ok && !seen && answer.error.code === "unreachable")) {
      const seconds = answer.error.seconds ?? AGAIN_S[Math.min(watch.tries++, AGAIN_S.length - 1)] ?? 1;
      setTimeout(() => {
        if (gone()) return;
        watch.due = true;
        this.runDue();
      }, seconds * SECOND);
    } else watch.tries = 0;
    if (noRoom) return;
    if (seen) {
      watch.held = { id: ++this.lastHeld, seen };
      this.line?.hold(watch.held.id, seen);
    }
    if (again)
      watch.renewal = setTimeout(() => {
        watch.due = true;
        this.runDue();
      }, again * SECOND);
    const said = this.saying(answer);
    const sent = JSON.stringify(said);
    if (watch.sent === sent) return;
    watch.sent = sent;
    this.send({ type: "data", id: watch.id, ...said });
  }

  /** Tells the page what changed of its surroundings. Before it is ready it hears nothing, and all of it then. */
  update(news: Partial<AppPageTold>): void {
    Object.assign(this.now, news);
    if (this.isReady) this.tell();
  }

  private tell(): void {
    const { now, told } = this;
    if (now.route !== told.route) this.send({ type: "route", path: now.route });
    if (now.look.theme !== told.look.theme || now.look.accent !== told.look.accent)
      this.send({ type: "theme", ...now.look });
    if (now.inset !== told.inset) this.send({ type: "inset", bottom: now.inset });
    if (now.standing.state !== told.standing.state || now.standing.reason !== told.standing.reason)
      this.send({ type: "standing", ...now.standing });
    if (now.level !== told.level) this.send({ type: "level", level: now.level });
    Object.assign(told, now);
  }

  /** The person cleared the dim: what is open over the page closes. */
  undim(): void {
    this.send({ type: "undim" });
  }

  /** The page is gone: nothing it asked for is answered any more. */
  close(): void {
    this.closed = true;
    this.pictures.close();
    this.lookups.close();
    for (const { renewal } of this.watches.values()) clearTimeout(renewal);
    this.watches.clear();
    this.follow(null);
  }
}
