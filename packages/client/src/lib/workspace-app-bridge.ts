/**
 * The host's side of the Bridge (ADR 0410 §3), the same on the web and on the phone: hears what an app's page says, weighs
 * it, and answers. What opens, moves or dims is the host's own to do (`AppBridgeHost`).
 */
import {
  APP_PAGE_ERROR_CHARS,
  APP_PAGE_MESSAGE_BYTES,
  APP_PAGE_MESSAGES_A_SECOND,
  APP_PAGE_REPORTS,
  APP_PAGE_STACK_CHARS,
  APP_PAGE_WATCH_EVERY_MS,
  APP_PAGE_WATCHES,
} from "@agenteschat/adapters/app-guards";
import type { Look, Standing } from "@agenteschat/app-kit-runtime/host";
import type { PageErrorKind, ToPage } from "@agenteschat/app-kit-runtime/wire";
import type { AppPageAnswer } from "../api/types";
import { APP_OPENS, type AppFailure, type AppOpenKind, appRoute } from "./workspace-app-page";

/** What the page was last told of itself. */
export interface AppPageTold {
  route: string;
  look: Look;
  standing: Standing;
  inset: number;
}

export interface AppBridgeHost {
  /** Says something to the page, as the text it takes. */
  post(text: string): void;
  /** Runs a tool as the person looking. Throws where the server can't be reached. */
  call(ask: { tool: string; input: unknown; watch: boolean }): Promise<AppPageAnswer>;
  /** A refusal's sentence, in the person's language. */
  say(failure: AppFailure): string;
  /** The page is on screen. */
  ready(): void;
  go(route: string): void;
  back(fallback: string): void;
  dim(on: boolean): void;
  copy(text: string): void;
  open(kind: AppOpenKind, id: string): void;
  report(error: { kind: PageErrorKind; message: string; stack?: string }): void;
}

interface Watch {
  id: number;
  tool: string;
  input: unknown;
  /** The last answer sent, as text: the page hears only one that differs. */
  sent?: string;
  running?: Promise<void>;
  startedAt?: number;
  /** The run that starts once the one going has ended, and it may be read again. */
  next?: Promise<void>;
}

const text = (value: unknown, max: number) => (typeof value === "string" ? value.slice(0, max) : "");
/** Refused before any code of the app's ran, so nothing it keeps can have changed. */
const NEVER_RAN = new Set(["unknown_tool", "invalid_input", "message_too_large", "rate_limited", "paused"]);
/** The kit writes a message's id right after its type, so it is known of one too large to read. */
const HEAD = /^\{"agentes":1,"type":"(call|watch)","id":(\d{1,15}),/;
/** An id, or a wiki page's name in its folders. */
const THING = /^(?=.{1,200}$)[\w-]+(\/[\w-]+)*$/;
const SECOND = 1000;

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

export class AppBridge {
  private readonly watches = new Map<number, Watch>();
  private readonly told: AppPageTold;
  private isReady = false;
  private closed = false;
  private reports = 0;
  private window = { from: 0, heard: 0 };
  /** Until then the server refuses this person's calls: asking it again would only add to them. */
  private wait = 0;

  /** `now` is what the document was written with; `reads`, the tools that change nothing. */
  constructor(
    private readonly host: AppBridgeHost,
    private readonly now: AppPageTold,
    private readonly reads: ReadonlySet<string>,
  ) {
    this.told = { ...now };
  }

  /** Hears one message as it came from the frame. Anything that isn't one of the page's is nothing. */
  hear(raw: unknown): void {
    if (this.closed || typeof raw !== "string") return;
    const at = Date.now();
    if (at - this.window.from >= SECOND) this.window = { from: at, heard: 0 };
    const flood = ++this.window.heard > APP_PAGE_MESSAGES_A_SECOND;
    if (flood || past(raw, APP_PAGE_MESSAGE_BYTES)) {
      const [, type, id] = HEAD.exec(raw) ?? [];
      if (id)
        this.answer(
          type === "call" ? "reply" : "data",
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
        host.ready();
        break;
      case "call":
      case "watch":
        if (typeof m.id !== "number" || typeof m.tool !== "string") return;
        if (m.type === "call") void this.call(m.id, m.tool, m.input);
        else this.watch(m.id, m.tool, m.input);
        break;
      case "unwatch":
        this.watches.delete(m.id as number);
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

  private async run(tool: string, input: unknown, watch: boolean): Promise<AppPageAnswer> {
    const left = this.wait - Date.now();
    if (left > 0)
      return { ok: false, error: { code: "rate_limited", seconds: Math.ceil(left / SECOND), retryable: true } };
    const answer = await this.host
      .call({ tool, input, watch })
      .catch((): AppPageAnswer => ({ ok: false, error: { code: "unreachable", retryable: true } }));
    if (!answer.ok && answer.error.code === "rate_limited" && answer.error.seconds)
      this.wait = Date.now() + answer.error.seconds * SECOND;
    return answer;
  }

  private async call(id: number, tool: string, input: unknown): Promise<void> {
    const answer = await this.run(tool, input, false);
    // The fresh answers go before the reply, so that a change shown early never blinks out (ADR 0410 §3).
    if (!this.reads.has(tool) && (answer.ok || !NEVER_RAN.has(answer.error.code))) await this.refresh();
    this.send({ type: "reply", id, ...this.saying(answer) });
  }

  private watch(id: number, tool: string, input: unknown): void {
    // Counted as it is asked for, not once it is answered.
    if (this.watches.size >= APP_PAGE_WATCHES && !this.watches.has(id)) {
      this.answer("data", id, { code: "too_many_watches", retryable: false });
      return;
    }
    const watch: Watch = { id, tool, input };
    this.watches.set(id, watch);
    void this.fresh(watch);
  }

  /** Runs every Watch again, and is done once the page heard what differs. */
  async refresh(): Promise<void> {
    await Promise.all([...this.watches.values()].map((watch) => this.fresh(watch)));
  }

  /** One run that starts from now on: one that is already going may have read what was there before. */
  private fresh(watch: Watch): Promise<void> {
    if (watch.next) return watch.next;
    const start = () => {
      watch.next = undefined;
      watch.startedAt = Date.now();
      const running = this.read(watch).finally(() => {
        if (watch.running === running) watch.running = undefined;
      });
      watch.running = running;
      return running;
    };
    const wait = (watch.startedAt ?? 0) + APP_PAGE_WATCH_EVERY_MS - Date.now();
    if (!watch.running && wait <= 0) return start();
    const rest = wait > 0 && new Promise((done) => setTimeout(done, wait));
    watch.next = Promise.all([watch.running, rest]).then(start);
    return watch.next;
  }

  private async read(watch: Watch): Promise<void> {
    if (this.watches.get(watch.id) !== watch) return;
    const answer = this.saying(await this.run(watch.tool, watch.input, true));
    const sent = JSON.stringify(answer);
    if (this.watches.get(watch.id) !== watch || watch.sent === sent) return;
    watch.sent = sent;
    this.send({ type: "data", id: watch.id, ...answer });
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
    Object.assign(told, now);
  }

  /** The person cleared the dim: what is open over the page closes. */
  undim(): void {
    this.send({ type: "undim" });
  }

  /** The page is gone: nothing it asked for is answered any more. */
  close(): void {
    this.closed = true;
    this.watches.clear();
  }
}
