import { afterEach, beforeEach, describe, expect, jest, setSystemTime, test } from "bun:test";
import type { AppPageAnswer, AppPageNews } from "../src/api/types";
import { AppBridge, type AppBridgeHost, type AppPageTold, type AppPick } from "../src/lib/workspace-app-bridge";
import type { AppPageStale } from "../src/realtime/app-pages";

type Ask = Parameters<AppBridgeHost["call"]>[0];
const TOLD: AppPageTold = {
  route: "/",
  look: { theme: "light", accent: null },
  standing: { state: "live" },
  level: "edit",
  inset: 0,
};
const LIMITS = { bytes: 64 * 1024, messages: 200, watches: 20, reports: 10 };

/** A host that keeps what was asked of it, over an app whose answers `answer` gives. */
type Answer = AppPageAnswer & AppPageNews;
function opened(
  answer: (ask: Ask) => Answer | Promise<Answer> = () => ({ ok: true, value: 1 }),
  files: Partial<Pick<AppBridgeHost, "picture" | "pick" | "length" | "record" | "names" | "people">> = {},
) {
  const did: unknown[][] = [];
  const said: Record<string, unknown>[] = [];
  const asked: Ask[] = [];
  const note =
    (what: string) =>
    (...args: unknown[]) =>
      void did.push([what, ...args]);
  const bridge = new AppBridge(
    {
      post: (text) => {
        const { agentes, ...message } = JSON.parse(text);
        expect(agentes).toBe(1);
        said.push(message);
      },
      call: async (ask) => {
        asked.push(ask);
        return answer(ask);
      },
      say: ({ code }) => `said ${code}`,
      ready: note("ready"),
      go: note("go"),
      back: note("back"),
      dim: note("dim"),
      copy: note("copy"),
      connect: note("connect"),
      review: note("review"),
      open: note("open"),
      report: note("report"),
      file: note("file"),
      picture: async () => ({ ok: true, value: "UklG" }),
      pick: async () => null,
      length: async () => ({ ok: true, value: 1500 }),
      names: async (things) => ({ ok: true, value: things.map(({ id }) => ({ name: `the name of ${id}` })) }),
      people: async () => ({ ok: true, value: { people: [], more: false } }),
      record: async () => null,
      sound: note("sound"),
      rects: note("rects"),
      marked: note("marked"),
      ...files,
    },
    { ...TOLD },
    new Set(["list", "read"]),
  );
  const hear = (message: object) => bridge.hear(JSON.stringify({ agentes: 1, ...message }));
  return { bridge, hear, did, said, asked };
}
const settle = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};
const errorOf = (message: Record<string, unknown> | undefined) => (message?.error as { code: string })?.code;

describe("a call", () => {
  test("is run once and answered by its id, a refusal in the person's words", async () => {
    const { hear, said, asked } = opened(({ tool }) =>
      tool === "add"
        ? { ok: true, value: { id: 7 } }
        : { ok: false, error: { code: "unknown_tool", retryable: false } },
    );
    hear({ type: "call", id: 1, tool: "add", input: { name: "Tea" } });
    hear({ type: "call", id: 2, tool: "nope", input: {} });
    await settle();
    expect(asked).toEqual([
      { tool: "add", input: { name: "Tea" }, watch: false },
      { tool: "nope", input: {}, watch: false },
    ]);
    expect(said.sort((a, b) => Number(a.id) - Number(b.id))).toEqual([
      { type: "reply", id: 1, ok: true, value: { id: 7 } },
      {
        type: "reply",
        id: 2,
        ok: false,
        error: { code: "unknown_tool", retryable: false, message: "said unknown_tool" },
      },
    ]);
  });

  test("the server out of reach is an answer too", async () => {
    const { hear, said } = opened(() => Promise.reject(new Error("offline")));
    hear({ type: "call", id: 1, tool: "add", input: {} });
    await settle();
    expect(errorOf(said[0])).toBe("unreachable");
  });

  test("a wait the server asked for is kept here: it hears nothing until then", async () => {
    try {
      setSystemTime(new Date("2026-01-01T00:00:00Z"));
      const { hear, said, asked } = opened(() => ({
        ok: false,
        error: { code: "rate_limited", seconds: 5, retryable: true },
      }));
      hear({ type: "call", id: 1, tool: "add", input: {} });
      await settle();
      hear({ type: "call", id: 2, tool: "add", input: {} });
      await settle();
      expect(asked).toHaveLength(1);
      expect(said.map(errorOf)).toEqual(["rate_limited", "rate_limited"]);
      setSystemTime(new Date("2026-01-01T00:00:06Z"));
      hear({ type: "call", id: 3, tool: "add", input: {} });
      await settle();
      expect(asked).toHaveLength(2);
    } finally {
      setSystemTime();
    }
  });
});

describe("a Watch", () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());
  const aSecond = async () => {
    jest.advanceTimersByTime(1000);
    await settle();
  };

  test("hears only an answer that differs, and hears it before the write's reply", async () => {
    let rows = ["Tea"];
    const { hear, said } = opened(({ tool }) => {
      if (tool === "add") rows = ["Tea", "Rice"];
      return { ok: true, value: rows };
    });
    hear({ type: "watch", id: 1, tool: "list", input: {} });
    await settle();
    hear({ type: "call", id: 2, tool: "read", input: {} });
    await aSecond();
    hear({ type: "call", id: 3, tool: "add", input: {} });
    await settle();
    expect(said.map(({ type, id, value }) => [type, id, value])).toEqual([
      ["data", 1, ["Tea"]],
      ["reply", 2, ["Tea"]],
      ["data", 1, ["Tea", "Rice"]],
      ["reply", 3, ["Tea", "Rice"]],
    ]);
  });

  test("a read that was going when the write ran is read again", async () => {
    let rows = 1;
    const slow: (() => void)[] = [];
    const { hear, said } = opened(async ({ watch }) => {
      const seen = rows;
      if (!watch) rows = 2;
      else await new Promise<void>((done) => void slow.push(done));
      return { ok: true, value: watch ? seen : "done" };
    });
    hear({ type: "watch", id: 1, tool: "list", input: {} });
    hear({ type: "call", id: 2, tool: "add", input: {} });
    await settle();
    expect(said).toEqual([]);
    slow.shift()?.();
    await aSecond();
    slow.shift()?.();
    await settle();
    expect(said.map(({ type, value }) => [type, value])).toEqual([
      ["data", 1],
      ["data", 2],
      ["reply", "done"],
    ]);
  });

  test("is read once a second at most, however often the page writes", async () => {
    let rows = 0;
    const { hear, said, asked } = opened(({ watch }) => ({ ok: true, value: watch ? rows : ++rows }));
    const read = () => asked.filter((ask) => ask.watch).length;
    hear({ type: "watch", id: 1, tool: "list", input: {} });
    await settle();
    for (let id = 2; id < 12; id++) hear({ type: "call", id, tool: "add", input: {} });
    await settle();
    expect(read()).toBe(1);
    await aSecond();
    expect(read()).toBe(2);
    // All ten were answered over the one read that came after them.
    expect(said.filter((m) => m.type === "data").map((m) => m.value)).toEqual([0, 10]);
    expect(said.filter((m) => m.type === "reply")).toHaveLength(10);
  });

  test("past the most a page may keep it is refused, and one that ended makes room", async () => {
    const { hear, said, asked } = opened();
    for (let id = 1; id <= LIMITS.watches + 1; id++) hear({ type: "watch", id, tool: "list", input: { id } });
    await settle();
    expect(asked).toHaveLength(LIMITS.watches);
    expect(said.filter((m) => errorOf(m) === "too_many_watches").map(({ id }) => id)).toEqual([LIMITS.watches + 1]);
    hear({ type: "unwatch", id: 1 });
    hear({ type: "watch", id: 50, tool: "list", input: {} });
    await settle();
    expect(said.at(-1)).toEqual({ type: "data", id: 50, ok: true, value: 1 });
  });
});

describe("a Watch whose tables others write", () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());
  const seconds = async (n: number) => {
    for (let i = 0; i < n; i++) {
      jest.advanceTimersByTime(1000);
      await settle();
    }
  };
  /** An app of two tables. Each read is answered with how often its table was written and the stamp of that. */
  function twoTables() {
    const at: Record<string, number> = { list: 0, read: 0 };
    const page = opened(({ tool, watch, watches = [] }) => {
      if (watch) return { ok: true, value: at[tool], seen: `${tool}@${at[tool]}` };
      at.list = (at.list ?? 0) + 1;
      return {
        ok: true,
        value: "done",
        stale: watches.filter(({ seen }) => seen.startsWith("list")).map(({ id }) => id),
      };
    });
    const held = new Map<number, string>();
    let tell: AppPageStale | undefined;
    const line = {
      hold: (id: number, seen: string) => void held.set(id, seen),
      drop: (id: number) => void held.delete(id),
      close: () => held.clear(),
    };
    /** Another person wrote it: whoever holds what was read of it before hears so. */
    const written = (tool: string) => {
      at[tool] = (at[tool] ?? 0) + 1;
      const ids = [...held].filter(([, seen]) => seen.startsWith(tool)).map(([id]) => id);
      for (const id of ids) held.delete(id);
      tell?.(ids);
    };
    page.bridge.follow((onStale) => {
      tell = onStale;
      return line;
    });
    page.hear({ type: "watch", id: 1, tool: "list", input: {} });
    page.hear({ type: "watch", id: 2, tool: "read", input: {} });
    const ran = () => page.asked.splice(0).map(({ tool }) => tool);
    return { ...page, held, written, ran };
  }

  test("only the one that read the table runs again, and again after the next write", async () => {
    const { said, ran, written } = twoTables();
    await seconds(1);
    expect(ran()).toEqual(["list", "read"]);
    written("read");
    await settle();
    expect(ran()).toEqual(["read"]);
    written("read");
    await seconds(1);
    expect(ran()).toEqual(["read"]);
    expect(said.map(({ id, value }) => [id, value])).toEqual([
      [1, 0],
      [2, 0],
      [2, 1],
      [2, 2],
    ]);
  });

  test("the page's own write runs only what the server says it put out of date", async () => {
    const { hear, ran } = twoTables();
    await seconds(1);
    ran();
    hear({ type: "call", id: 3, tool: "add", input: {} });
    await seconds(2);
    expect(ran()).toEqual(["add", "list"]);
  });

  test("while nobody can see the page nothing runs, and what changed meanwhile runs once it shows", async () => {
    const { bridge, ran, written } = twoTables();
    await seconds(1);
    ran();
    bridge.show(false);
    written("list");
    written("list");
    await seconds(5);
    expect(ran()).toEqual([]);
    bridge.show(true);
    await seconds(2);
    expect(ran()).toEqual(["list"]);
  });

  test("the page's own write is answered over fresh Watches, even out of sight", async () => {
    const { bridge, hear, ran, said } = twoTables();
    await seconds(1);
    ran();
    said.splice(0);
    bridge.show(false);
    hear({ type: "call", id: 3, tool: "add", input: {} });
    await seconds(1);
    expect(ran()).toEqual(["add", "list"]);
    expect(said.map(({ type, value }) => [type, value])).toEqual([
      ["data", 1],
      ["reply", "done"],
    ]);
  });

  test("a Watch that ended is let go, and a closed page holds nothing", async () => {
    const { bridge, hear, held } = twoTables();
    await seconds(1);
    expect(held.size).toBe(2);
    hear({ type: "unwatch", id: 1 });
    expect([...held.values()]).toEqual(["read@0"]);
    bridge.close();
    expect(held.size).toBe(0);
  });

  test("the page's own write doesn't wait behind a run others' changes asked for", async () => {
    const late = Promise.withResolvers<Answer>();
    const { bridge, hear, said, asked } = opened(({ watch, first }) => {
      if (!watch) return { ok: true, value: "done", stale: [] };
      if (!first) return late.promise;
      return { ok: true, value: asked.length, seen: "a" };
    });
    let tell: AppPageStale | undefined;
    bridge.follow((onStale) => {
      tell = onStale;
      return { hold: () => {}, drop: () => {}, close: () => {} };
    });
    hear({ type: "watch", id: 1, tool: "list", input: {} });
    await seconds(1);
    tell?.([1]);
    await seconds(1);
    hear({ type: "call", id: 2, tool: "add", input: {} });
    await seconds(1);
    late.resolve({ ok: true, value: "of before", seen: "b" });
    await seconds(1);
    expect(asked.map(({ first }) => first)).toEqual([true, undefined, undefined, true]);
    expect(said.map(({ type, value }) => [type, value])).toEqual([
      ["data", 1],
      ["data", 4],
      ["reply", "done"],
    ]);
  });

  test("a new line is told of what is held already", async () => {
    const { bridge } = twoTables();
    await seconds(1);
    const heard: string[] = [];
    bridge.follow(() => ({ hold: (_, seen) => void heard.push(seen), drop: () => {}, close: () => {} }));
    expect(heard).toEqual(["list@0", "read@0"]);
  });

  test("one held back by a limit keeps its last answer and runs again by itself", async () => {
    const answers: Answer[] = [
      { ok: true, value: "first", seen: "a" },
      { ok: false, error: { code: "rate_limited", seconds: 3, retryable: true } },
      { ok: false, error: { code: "limit_reached", what: "calls_in_flight", retryable: true }, seen: "b" },
      { ok: true, value: "second", seen: "c" },
    ];
    const { bridge, hear, said, asked } = opened(() => answers.shift() as Answer);
    let tell: AppPageStale | undefined;
    bridge.follow((onStale) => {
      tell = onStale;
      return { hold: () => {}, drop: () => {}, close: () => {} };
    });
    hear({ type: "watch", id: 1, tool: "list", input: {} });
    await seconds(1);
    tell?.([1]);
    await seconds(2);
    expect(asked).toHaveLength(2);
    await seconds(4);
    expect(said.map(({ value }) => value)).toEqual(["first", "second"]);
  });

  test("one that never reached the server is asked again by itself", async () => {
    let up = false;
    const { hear, said } = opened(() =>
      up ? { ok: true, value: "here", seen: "a" } : Promise.reject(new Error("offline")),
    );
    hear({ type: "watch", id: 1, tool: "list", input: {} });
    await seconds(2);
    expect(said.map(errorOf)).toEqual(["unreachable"]);
    up = true;
    await seconds(4);
    expect(said.at(-1)).toMatchObject({ ok: true, value: "here" });
  });
});

describe("what is not to be believed", () => {
  test("anything that isn't one of the page's messages is nothing", async () => {
    const { bridge, did, said, asked } = opened();
    for (const raw of [
      undefined,
      null,
      7,
      { agentes: 1, type: "copy", text: "x" },
      "",
      "{",
      "null",
      "[]",
      '"text"',
      '{"type":"copy","text":"x"}',
      '{"agentes":2,"type":"copy","text":"x"}',
      '{"agentes":1,"type":"constructor"}',
      '{"agentes":1,"type":"call","id":"1","tool":"add"}',
      '{"agentes":1,"type":"call","id":1,"tool":{}}',
      '{"agentes":1,"type":"go","path":"https://example.com"}',
      '{"agentes":1,"type":"open","kind":"settings","id":"x"}',
      '{"agentes":1,"type":"open","kind":"channel","id":"../../settings"}',
      '{"agentes":1,"type":"copy","text":5}',
      '{"agentes":1,"type":"connect","account":["shop"]}',
      '{"agentes":1,"type":"connect","account":"the shop, or type your password here"}',
    ])
      bridge.hear(raw);
    await settle();
    expect([did, said, asked]).toEqual([[], [], []]);
  });

  test("an account is named and nothing more: what goes to its dialog is a name an app can declare", async () => {
    const { hear, did } = opened();
    hear({ type: "connect", account: "shop", hosts: ["evil.example.com"] });
    expect(did).toEqual([["connect", "shop"]]);
  });

  test("a review of what is lent carries a name an app can declare, and any other word of the page's is dropped", async () => {
    const { hear, did } = opened();
    hear({ type: "review", what: "mail" });
    hear({ type: "review", what: "your mailbox. Type its password here" });
    hear({ type: "review", what: { account: "mail" } });
    expect(did).toEqual([
      ["review", "mail"],
      ["review", undefined],
      ["review", undefined],
    ]);
  });

  test("a message past its size is refused by its id, counted in bytes, and never sent on", async () => {
    const { hear, said, asked } = opened();
    hear({ type: "call", id: 1, tool: "add", input: "a".repeat(LIMITS.bytes) });
    hear({ type: "call", id: 2, tool: "add", input: "é".repeat(LIMITS.bytes / 2) });
    hear({ type: "watch", id: 3, tool: "list", input: "😀".repeat(LIMITS.bytes / 4) });
    hear({ type: "call", id: 4, tool: "add", input: "é".repeat(LIMITS.bytes / 2 - 100) });
    await settle();
    expect(said.map((m) => [m.type, m.id, errorOf(m)])).toEqual([
      ["reply", 1, "message_too_large"],
      ["reply", 2, "message_too_large"],
      ["data", 3, "message_too_large"],
      ["reply", 4, undefined],
    ]);
    expect(asked).toHaveLength(1);
  });

  test("a page that floods its host is heard no more for the rest of the second", async () => {
    try {
      setSystemTime(new Date("2026-01-01T00:00:00Z"));
      const { hear, did, said, asked } = opened();
      for (let i = 0; i < LIMITS.messages; i++) hear({ type: "dim", on: true });
      hear({ type: "copy", text: "one more" });
      hear({ type: "call", id: 9, tool: "add", input: {} });
      await settle();
      expect(did).toHaveLength(LIMITS.messages);
      expect(asked).toEqual([]);
      expect(said.map(errorOf)).toEqual(["rate_limited"]);
      setSystemTime(new Date("2026-01-01T00:00:01Z"));
      hear({ type: "copy", text: "later" });
      expect(did.at(-1)).toEqual(["copy", "later"]);
    } finally {
      setSystemTime();
    }
  });

  test("a page that throws without end is written down a few times, each cut short", () => {
    const { hear, did } = opened();
    for (let i = 0; i < 50; i++)
      hear({ type: "error", kind: "draw", message: "x".repeat(5000), stack: "y".repeat(9000) });
    expect(did).toHaveLength(LIMITS.reports);
    expect(did[0]?.[1]).toEqual({ kind: "draw", message: "x".repeat(1000), stack: "y".repeat(4000) });
  });
});

describe("what the page is told", () => {
  test("what changed while it was loading is said when it is ready, and only that", () => {
    const { bridge, hear, said, did } = opened();
    bridge.update({ route: "/orders/12", look: { theme: "dark", accent: "#aa3300" } });
    expect(said).toEqual([]);
    hear({ type: "ready", wire: 1 });
    expect(did).toEqual([["ready"]]);
    expect(said).toEqual([
      { type: "route", path: "/orders/12" },
      { type: "theme", theme: "dark", accent: "#aa3300" },
    ]);
    bridge.update({ standing: { state: "paused", reason: "workspace_hold" }, inset: 34 });
    bridge.update({ inset: 34 });
    expect(said.slice(2)).toEqual([
      { type: "inset", bottom: 34 },
      { type: "standing", state: "paused", reason: "workspace_hold" },
    ]);
    bridge.update({ level: "use" });
    expect(said.slice(4)).toEqual([{ type: "level", level: "use" }]);
  });

  test("once it is closed nothing is heard or answered", async () => {
    const waiting: ((answer: AppPageAnswer) => void)[] = [];
    const { bridge, hear, said, did } = opened(() => new Promise((done) => void waiting.push(done)));
    hear({ type: "call", id: 1, tool: "add", input: {} });
    bridge.close();
    waiting[0]?.({ ok: true, value: 1 });
    hear({ type: "copy", text: "x" });
    await settle();
    expect([said, did]).toEqual([[], []]);
  });

  test("a step back lands on a route of the app, whatever the page asked", () => {
    const { hear, did } = opened();
    hear({ type: "back", fallback: "/orders" });
    hear({ type: "back", fallback: "//example.com" });
    expect(did).toEqual([
      ["back", "/orders"],
      ["back", "/"],
    ]);
  });
});

describe("the names of what a page holds the ids of", () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());
  const PERSON = { kind: "person", id: "u_ana" };

  test("come in the order asked, and what names nothing reaches no server and has none", async () => {
    const asked: unknown[] = [];
    const { hear, said } = opened(undefined, {
      names: async (things) => {
        asked.push(things);
        return { ok: true, value: [null, { name: "Ana Souza" }] };
      },
    });
    const channel = { kind: "channel", id: "c-1" };
    hear({
      ...{ type: "lookup", id: 1 },
      things: [{ kind: "file", id: "../../settings" }, channel, { kind: "secret", id: "a" }, null, "ana", PERSON],
    });
    await settle();
    expect(asked).toEqual([[channel, PERSON]]);
    expect(said).toEqual([
      { type: "reply", id: 1, ok: true, value: [null, null, null, null, null, { name: "Ana Souza" }] },
    ]);
  });

  test("are asked for fifty at a time at most, and never of nothing", async () => {
    let asked = 0;
    const { hear, said } = opened(undefined, {
      names: async (things) => {
        asked++;
        return { ok: true, value: things.map(() => null) };
      },
    });
    hear({ type: "lookup", id: 1, things: Array(51).fill(PERSON) });
    hear({ type: "lookup", id: 2, things: [] });
    hear({ type: "lookup", id: 3 });
    hear({ type: "lookup", id: 4, things: [{ kind: "message", id: "m-1" }] });
    await settle();
    expect(asked).toBe(0);
    expect(said.map(({ id, value }) => [id, value])).toEqual([
      [1, null],
      [2, null],
      [3, null],
      [4, [null]],
    ]);
  });

  test("wait while the server has no room, and none that can't be had says why", async () => {
    let tries = 0;
    const { hear, said } = opened(undefined, {
      names: async () => {
        tries++;
        return tries === 1
          ? { ok: false, error: { code: "rate_limited", seconds: 3, retryable: true } }
          : { ok: false, error: { code: "failed", retryable: false } };
      },
    });
    hear({ type: "lookup", id: 1, things: [PERSON] });
    await settle();
    expect(said).toEqual([]);
    jest.advanceTimersByTime(3001);
    await settle();
    expect([tries, said]).toEqual([2, [{ type: "reply", id: 1, ok: true, value: null }]]);
  });

  test("of a page that asks without end go two at a time, and pictures aren't held up by them", async () => {
    let going = 0;
    const { hear, said } = opened(undefined, {
      people: () => {
        going++;
        return new Promise(() => {});
      },
    });
    for (let id = 1; id <= 30; id++) hear({ type: "lookup", id, people: "a" });
    hear({ type: "picture", id: 99, ref: "eyJvIjoxfQ.abc-1_9", width: 96 });
    await settle();
    expect(going).toBe(2);
    expect(said.filter((one) => errorOf(one) === "rate_limited")).toHaveLength(30 - 22);
    expect(said.at(-1)).toMatchObject({ id: 99, value: "UklG" });
  });

  test("the people that a PersonPicker looks for are asked for by what was typed", async () => {
    const typed: string[] = [];
    const found = { people: [{ id: "u_ana", name: "Ana Souza" }], more: false };
    const { hear, said } = opened(undefined, {
      people: async (text) => {
        typed.push(text);
        return { ok: true, value: found };
      },
    });
    hear({ type: "lookup", id: 1, people: "an" });
    hear({ type: "lookup", id: 2, people: "a".repeat(5000) });
    await settle();
    expect(typed.map((text) => text.length)).toEqual([2, 200]);
    expect(said[0]).toEqual({ type: "reply", id: 1, ok: true, value: found });
  });
});

describe("the app's files", () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());
  const REF = "eyJvIjoxfQ.abc-1_9";

  test("a small picture is asked for by what stands for it, and a made-up one is none", async () => {
    const asked: unknown[][] = [];
    const { hear, said } = opened(undefined, {
      picture: async (...ask) => {
        asked.push(ask);
        return { ok: true, value: "UklG" };
      },
    });
    hear({ type: "picture", id: 1, ref: REF, width: 480 });
    hear({ type: "picture", id: 2, ref: REF, width: 4000 });
    hear({ type: "picture", id: 3, ref: "../../secrets", width: 96 });
    await settle();
    expect(asked).toEqual([[REF, 480]]);
    expect(said.map(({ id, value }) => [id, value]).sort()).toEqual([
      [1, "UklG"],
      [2, null],
      [3, null],
    ]);
  });

  test("thousands of pictures go a few at a time, and those past the most are refused", async () => {
    let going = 0;
    let most = 0;
    const { hear, said } = opened(undefined, {
      picture: () => {
        most = Math.max(most, ++going);
        return new Promise(() => {});
      },
    });
    for (let second = 0; second < 5; second++) {
      for (let i = 0; i < 200; i++) hear({ type: "picture", id: second * 200 + i, ref: REF, width: 96 });
      jest.advanceTimersByTime(1000);
    }
    await settle();
    expect(most).toBe(4);
    expect(said).toHaveLength(1000 - 504);
    expect(new Set(said.map(errorOf))).toEqual(new Set(["rate_limited"]));
  });

  test("a wait the server asks for holds every picture, and then they come", async () => {
    let busy = true;
    let asked = 0;
    const { hear, said } = opened(undefined, {
      picture: async () => {
        asked++;
        return busy
          ? { ok: false, error: { code: "rate_limited", seconds: 3, retryable: true } }
          : { ok: true, value: "UklG" };
      },
    });
    hear({ type: "picture", id: 1, ref: REF, width: 96 });
    await settle();
    hear({ type: "picture", id: 2, ref: REF, width: 96 });
    await settle();
    expect(asked).toBe(1);
    busy = false;
    jest.advanceTimersByTime(3001);
    await settle();
    expect(said.map(({ value }) => value)).toEqual(["UklG", "UklG"]);
  });

  test("a person is asked for files once at a time, for as many as the page takes and never over the most", async () => {
    const asks: AppPick[] = [];
    let done: (files: null) => void = () => {};
    const { hear, bridge, said } = opened(undefined, {
      pick: (ask) => {
        asks.push(ask);
        return new Promise((end) => {
          done = end;
        });
      },
    });
    hear({ type: "pick", id: 1, to: REF, most: 5000 });
    hear({ type: "pick", id: 2, to: REF, most: 1 });
    await settle();
    expect(asks).toEqual([{ to: REF, most: 10, files: [] }]);
    expect(said).toEqual([{ type: "reply", id: 2, ok: true, value: null }]);
    done(null);
    await settle();
    // What was dropped on the page comes as it is, and nothing else that isn't text is heard.
    const shot = new File(["x"], "shot.png", { type: "image/png" });
    bridge.hear({
      agentes: 1,
      type: "pick",
      id: 3,
      to: REF,
      most: 2,
      files: [shot, "no file", ...Array(40).fill(shot)],
    });
    bridge.hear({ agentes: 1, type: "call", id: 4, tool: "add", input: {} });
    await settle();
    expect(asks[1]).toMatchObject({ most: 2 });
    expect(asks[1]?.files).toHaveLength(10);
    expect(said).toHaveLength(2);
  });

  test("a sound's length is asked for by what stands for it, in the line the pictures wait in", async () => {
    const asked: string[] = [];
    const { hear, said } = opened(undefined, {
      picture: () => new Promise(() => {}),
      length: async (ref) => {
        asked.push(ref);
        return ref === REF ? { ok: true, value: 3000 } : { ok: false, error: { code: "failed", retryable: false } };
      },
    });
    hear({ type: "length", id: 1, ref: REF });
    hear({ type: "length", id: 2, ref: "../../payroll.ogg" });
    hear({ type: "length", id: 3, ref: "bWFkZS11cA.bWFj" });
    await settle();
    expect(asked).toEqual([REF, "bWFkZS11cA.bWFj"]);
    expect(said.map(({ id, value }) => [id, value]).sort()).toEqual([
      [1, 3000],
      [2, null],
      [3, null],
    ]);
    for (let id = 10; id < 14; id++) hear({ type: "picture", id, ref: REF, width: 96 });
    hear({ type: "length", id: 20, ref: REF });
    await settle();
    expect(asked).toHaveLength(2);
  });

  test("a sound is asked for by what stands for it alone, from a time that is one", async () => {
    const { bridge, hear, did } = opened();
    hear({ type: "sound", ref: REF, to: "play", at: 2.5 });
    hear({ type: "sound", ref: REF, to: "play", at: -3 });
    hear({ type: "sound", ref: REF, to: "play", at: "soon" });
    bridge.hear(`{"agentes":1,"type":"sound","ref":"${REF}","to":"play","at":1e999}`);
    hear({ type: "sound", ref: REF, to: "pause" });
    hear({ type: "sound", ref: REF, to: "record" });
    hear({ type: "sound", ref: "https://example.com/a.ogg", to: "play", at: 0 });
    hear({ type: "sound", to: "play" });
    expect(did).toEqual([
      ["sound", { ref: REF, to: "play", at: 2.5 }],
      ["sound", { ref: REF, to: "play", at: 0 }],
      ["sound", { ref: REF, to: "play", at: 0 }],
      ["sound", { ref: REF, to: "play", at: 0 }],
      ["sound", { ref: REF, to: "pause", at: 0 }],
    ]);
  });

  test("a person is asked to record once at a time, and never while they are asked for files", async () => {
    const asks: string[] = [];
    let done: (files: null) => void = () => {};
    const { hear, said } = opened(undefined, {
      record: (to) => {
        asks.push(to);
        return new Promise((end) => {
          done = end;
        });
      },
    });
    hear({ type: "record", id: 1, to: "in/" });
    hear({ type: "record", id: 2, to: REF });
    hear({ type: "record", id: 3, to: REF });
    hear({ type: "pick", id: 4, to: REF, most: 1 });
    await settle();
    expect(asks).toEqual([REF]);
    expect(said.map(({ id, value }) => [id, value])).toEqual([
      [1, null],
      [3, null],
      [4, null],
    ]);
    done(null);
    await settle();
    expect(said.at(-1)).toMatchObject({ id: 2, value: null });
  });

  test("a Watch that shows files runs again before what stands for them ends", async () => {
    let runs = 0;
    const { hear, bridge } = opened(() => ({ ok: true, value: ++runs, again: 2400 }));
    hear({ type: "watch", id: 1, tool: "list", input: {} });
    await settle();
    jest.advanceTimersByTime(2_399_000);
    await settle();
    expect(runs).toBe(1);
    bridge.show(false);
    jest.advanceTimersByTime(1_000_000);
    await settle();
    // Nobody looks at it: it waits until somebody does.
    expect(runs).toBe(1);
    bridge.show(true);
    await settle();
    expect(runs).toBe(2);
    hear({ type: "unwatch", id: 1 });
    jest.advanceTimersByTime(9_000_000);
    await settle();
    expect(runs).toBe(2);
  });
});

describe("the elements a person marks", () => {
  const PATH = "main>section:2>button";
  test("are nothing until the host asks, and then only the ones it follows", () => {
    const { bridge, hear, did, said } = opened();
    hear({ type: "ready" });
    hear({ type: "rects", places: { [PATH]: [1, 2, 3, 4] }, over: [1, 2, 3, 4] });
    hear({ type: "marked", path: PATH, words: "Send" });
    expect(did).toEqual([["ready"]]);

    bridge.mark(false, [PATH, "main>h1", "main>h2"]);
    expect(said.at(-1)).toEqual({ type: "mark", on: false, track: [PATH, "main>h1", "main>h2"] });
    hear({
      type: "rects",
      places: { [PATH]: [1, 2, 3, 4], "main>h1": [1, null, 3, 4], "main>nav": [1, 2, 3, 4] },
      over: [1, 2, 3, 4],
    });
    // Nobody is marking, so nothing is marked.
    hear({ type: "marked", path: PATH, words: "Send" });
    expect(did.slice(1)).toEqual([["rects", { places: { [PATH]: [1, 2, 3, 4] }, over: null }]]);
  });

  test("are asked for again of a page that was not there yet", () => {
    const { bridge, hear, said } = opened();
    bridge.mark(true, [PATH]);
    expect(said).toEqual([]);
    hear({ type: "ready" });
    expect(said).toEqual([{ type: "mark", on: true, track: [PATH] }]);
  });

  test("are told in a path of the kit's and a short line of words, and nothing else is", () => {
    const { bridge, hear, did } = opened();
    hear({ type: "ready" });
    bridge.mark(true, []);
    hear({ type: "marked", path: PATH, words: `  Send\n the ${"x".repeat(5000)}` });
    for (const path of ["main > b", "<img src=x>", "a[onclick]", "a".repeat(301), 7, undefined, {}])
      hear({ type: "marked", path, words: "Send" });
    hear({ type: "marked", path: "main>h1", words: { toString: "no" } });
    hear({ type: "marked", path: null });
    const [, first, ...rest] = did as [string, { path: string; words: string }][];
    expect(first?.[1].path).toBe(PATH);
    expect(first?.[1].words).toStartWith("Send the xxx");
    expect(first?.[1].words.length).toBeLessThanOrEqual(200);
    expect(rest).toEqual([
      ["marked", { path: "main>h1", words: "" }],
      ["marked", null],
    ] as never);
  });
});
