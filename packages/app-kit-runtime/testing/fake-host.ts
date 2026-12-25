/** A host that answers from memory: what stands behind the page in tests and in the catalog's stories. */
import { en } from "@agenteschat/i18n/en";
import type { Answer, HostEvent, PageHost, PageStart, RefusalData, SoundAsk, SoundNow } from "../src/host";
import { kitText } from "../src/text";
import type { FileAsk, NameAsk, NamedAs } from "../src/wire";

/** A tool's answer, or a function that makes one. Throw a `refuse(…)` to refuse, return a promise to take time. */
export type FakeTool = unknown | ((input: unknown) => unknown);

const REFUSED = Symbol("refused");

/** A refusal as a tool of the fake answers it. */
export const refuse = (code: string, message: string, more: Partial<RefusalData> = {}) => ({
  [REFUSED]: { code, message, retryable: false, ...more } satisfies RefusalData,
});

/** A tool that never answers. */
export const never = () => new Promise<never>(() => {});

export interface FakeHost extends PageHost {
  /** Everything the page asked for, in order: `["go", "/orders/12"]`. */
  asked: [what: string, ...args: unknown[]][];
  /** Says something to the page, as the host does by itself. */
  say(event: HostEvent): void;
  /** Runs the Watches of a tool again, as the platform does after its data changed. */
  refresh(tool?: string): Promise<void>;
  /** Changes what a tool answers. */
  set(tool: string, answer: FakeTool): void;
}

export interface FakeStart extends Partial<Omit<PageStart, "text">> {
  tools?: Record<string, FakeTool>;
  /** What stands behind the page's files: a small picture in base64 by its `ref`, and what the person adds. */
  files?: (ask: FileAsk, dropped: File[]) => unknown;
  /** What the things it holds the ids of are called, by "channel c_1". The people among them can be picked. */
  names?: Record<string, NamedAs & { handle?: string }>;
  /** Answers for them, where there is more to it: null is a host that could not say. */
  lookup?: (ask: NameAsk) => unknown;
  /** How a sound that the page asks for goes, said right away. */
  sounds?: (ask: SoundAsk) => SoundNow;
  text?: PageStart["text"];
}

/** As the platform answers: only of what it may say, and by any part of a name. */
const said = (names: NonNullable<FakeStart["names"]>) => (ask: NameAsk) =>
  "things" in ask
    ? ask.things.map(({ kind, id }) => names[`${kind} ${id}`] ?? null)
    : {
        people: Object.entries(names)
          .filter(
            ([key, { name }]) => key.startsWith("person ") && name.toLowerCase().includes(ask.people.toLowerCase()),
          )
          .map(([key, one]) => ({ id: key.slice("person ".length), ...one })),
        more: false,
      };

export function fakeHost({
  tools = {},
  files = () => null,
  names = {},
  lookup = said(names),
  sounds,
  ...start
}: FakeStart = {}): FakeHost {
  const answers: Record<string, FakeTool> = { ...tools };
  const asked: FakeHost["asked"] = [];
  const hearing = new Set<(event: HostEvent) => void>();
  const watching = new Set<{ tool: string; input: unknown; hear: (answer: Answer) => void }>();
  const trail: string[] = [];
  let route = start.route ?? "/";

  const run = async (tool: string, input: unknown): Promise<Answer> => {
    if (!(tool in answers))
      return { ok: false, error: { code: "unknown_tool", message: `No tool named ${tool}.`, retryable: false } };
    const answer = answers[tool];
    try {
      const value = await (typeof answer === "function" ? answer(input) : answer);
      const refused = (value as { [REFUSED]?: RefusalData } | null | undefined)?.[REFUSED];
      return refused ? { ok: false, error: refused } : { ok: true, value };
    } catch (error) {
      return { ok: false, error: { code: "failed", message: String(error), retryable: false } };
    }
  };
  const say = (event: HostEvent) => {
    for (const hear of [...hearing]) hear(event);
  };
  const move = (to: string) => {
    route = to;
    say({ type: "route", route });
  };
  const note =
    (what: string) =>
    (...args: unknown[]) =>
      void asked.push([what, ...args]);

  return {
    start: {
      viewer: { id: "u_ana", name: "Ana Souza", level: "use" },
      language: "en",
      appLanguage: "en",
      reads: [],
      look: { theme: "light", accent: null },
      standing: { state: "live" },
      inset: 0,
      text: kitText(en, en),
      ...start,
      route,
    },
    asked,
    say,
    set: (tool, answer) => {
      answers[tool] = answer;
    },
    refresh: async (tool) => {
      for (const w of [...watching]) if (!tool || w.tool === tool) w.hear(await run(w.tool, w.input));
    },
    call: (tool, input) => {
      asked.push(["call", tool, input]);
      return run(tool, input);
    },
    watch: (tool, input, hear) => {
      asked.push(["watch", tool, input]);
      const watch = { tool, input, hear: (answer: Answer) => watching.has(watch) && hear(answer) };
      watching.add(watch);
      void run(tool, input).then(watch.hear);
      return () => void watching.delete(watch);
    },
    go: (to) => {
      asked.push(["go", to]);
      trail.push(route);
      move(to);
    },
    back: (fallback) => {
      asked.push(["back", fallback]);
      move(trail.pop() ?? fallback);
    },
    open: note("open"),
    copy: note("copy"),
    connect: note("connect"),
    review: note("review"),
    file: note("file"),
    sound: (ask) => {
      asked.push(["sound", ask]);
      if (sounds) say({ type: "sound", sound: sounds(ask) });
    },
    ask: async (ask, dropped = []) => {
      const { type, ...rest } = ask;
      asked.push([type, rest, ...(dropped.length > 0 ? [dropped.map(({ name }) => name)] : [])]);
      return { ok: true, value: await (ask.type === "lookup" ? lookup(ask) : files(ask, dropped)) };
    },
    dim: note("dim"),
    report: note("report"),
    hear: (listener) => {
      hearing.add(listener);
      return () => void hearing.delete(listener);
    },
  };
}
