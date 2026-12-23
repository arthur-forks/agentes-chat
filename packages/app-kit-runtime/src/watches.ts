import type { WatchResult } from "@agenteschat/app-kit";
import { type PageHost, reportOf } from "./host";
import { refusalOf } from "./refusal";

/** A Watch with no answer for this long says so (ADR 0410 §4). */
export const SLOW_MS = 2000;
/** How long the kit waits before it asks again by itself for an app that is updating or out of reach. */
const AGAIN_MS = [1000, 2000, 4000, 8000, 15000];

type Change = (data: unknown, input: unknown) => unknown;
/** One change laid over a tool's answers, by the call it shows ahead of. */
interface Layer {
  call: object;
  tool: string;
  change: Change;
}

interface Watch {
  tool: string;
  input: unknown;
  /** The last good answer, as the app gave it. */
  data: unknown;
  shown: WatchResult<unknown>;
  hearing: Set<() => void>;
  tries: number;
  stop?: () => void;
  timer?: ReturnType<typeof setTimeout>;
}

/** An input's text, the same whatever order its keys were written in. */
const textOf = (input: unknown) =>
  JSON.stringify(input, (_, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)))
      : v,
  ) ?? "";

/** What a page keeps fresh: one Watch per tool and input, however many parts read it, and the changes laid over them. */
export class Watches {
  private readonly watches = new Map<string, Watch>();
  private layers: Layer[] = [];
  /** Calls that lay a change run one at a time. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly host: PageHost) {}

  keyOf = (tool: string, input: unknown) => `${tool}\n${textOf(input)}`;

  /** The Watch's state now, the same object until it changes. */
  read = (tool: string, input: unknown): WatchResult<unknown> => this.get(tool, input).shown;

  /** Hears a Watch change. The first to hear starts it, the last to go ends it. */
  subscribe(tool: string, input: unknown, onChange: () => void): () => void {
    const watch = this.get(tool, input);
    watch.hearing.add(onChange);
    if (!watch.stop) this.start(watch);
    return () => {
      watch.hearing.delete(onChange);
      // A moment later: a part that is drawn again in another place takes the Watch over.
      setTimeout(() => {
        if (watch.hearing.size > 0 || !watch.stop) return;
        watch.stop();
        // Two parts that leave together both come here: the second finds nothing left to end.
        watch.stop = undefined;
        clearTimeout(watch.timer);
        this.watches.delete(this.keyOf(tool, input));
      });
    };
  }

  /** Runs a call whose changes show before it lands. They go as it answers: by then the host sent the fresh ones. */
  ahead<T>(lay: (put: (tool: string, change: Change) => void) => void, run: () => Promise<T>): Promise<T> {
    const call = {};
    const laid: Layer[] = [];
    lay((tool, change) => laid.push({ call, tool, change }));
    this.relay([...this.layers, ...laid]);
    const done = this.queue.then(run).finally(() => this.relay(this.layers.filter((l) => l.call !== call)));
    this.queue = done.catch(() => {});
    return done;
  }

  private get(tool: string, input: unknown): Watch {
    const key = this.keyOf(tool, input);
    let watch = this.watches.get(key);
    if (!watch) {
      const made: Watch = {
        tool,
        input,
        data: null,
        shown: { status: "loading", data: null, error: null, retry: () => this.start(made) },
        hearing: new Set(),
        tries: 0,
      };
      watch = made;
      this.watches.set(key, watch);
    }
    return watch;
  }

  private start(watch: Watch) {
    watch.tries = 0;
    clearTimeout(watch.timer);
    watch.timer = setTimeout(() => this.show(watch, { status: "slow", error: null }), SLOW_MS);
    this.show(watch, { status: "loading", error: null });
    this.ask(watch);
  }

  /** Asks the host, with nothing changed on screen until it answers. */
  private ask(watch: Watch) {
    watch.stop?.();
    watch.stop = this.host.watch(watch.tool, watch.input, (answer) => {
      clearTimeout(watch.timer);
      if (answer.ok) {
        watch.tries = 0;
        watch.data = answer.value;
        this.show(watch, { status: "ok", error: null });
        return;
      }
      const error = refusalOf(answer.error);
      const again = error.code === "updating" || error.code === "unreachable" ? AGAIN_MS[watch.tries] : undefined;
      if (again === undefined) {
        this.show(watch, { status: "error", error });
        return;
      }
      // The app is on its way back: to the page it is only slow.
      watch.tries += 1;
      this.show(watch, { status: "slow", error: null });
      watch.timer = setTimeout(() => this.ask(watch), again);
    });
  }

  private show(watch: Watch, now: { status: WatchResult<unknown>["status"]; error: WatchResult<unknown>["error"] }) {
    const data = this.layers.reduce(
      (seen, l) => (l.tool === watch.tool && seen !== null ? this.laid(l, seen, watch.input) : seen),
      watch.data,
    );
    this.set(watch, { ...now, data, retry: watch.shown.retry } as WatchResult<unknown>);
  }

  /** A change that throws is the page's mistake: it is told, and the answer shows as it is. */
  private laid({ change }: Layer, data: unknown, input: unknown): unknown {
    try {
      return change(data, input);
    } catch (error) {
      this.host.report(reportOf(error));
      return data;
    }
  }

  private set(watch: Watch, shown: WatchResult<unknown>) {
    watch.shown = shown;
    for (const hear of [...watch.hearing]) hear();
  }

  private relay(layers: Layer[]) {
    const touched = new Set([...this.layers, ...layers].map((l) => l.tool));
    this.layers = layers;
    for (const watch of this.watches.values()) {
      if (touched.has(watch.tool)) this.show(watch, { status: watch.shown.status, error: watch.shown.error });
    }
  }
}
