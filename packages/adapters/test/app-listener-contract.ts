/**
 * A Listener's copy in the App sandbox (ADR 0407): what it hears of its stop, and what it says while its call never ends.
 * The same tests hold the fake (`app-build-fake.test.ts`) and the real service (`apps/server/test/app-sandbox/build.test.ts`).
 */
import { describe, expect, test } from "bun:test";
import type { AppCall, AppCopyStop, AppProgram, AppSandbox } from "../src/app-sandbox";
import { built, source } from "./app-build-contract";

const APP = `import { AppError, defineApp, listener, query, z } from "@agenteschat/app";
const until = (signal: AbortSignal) => new Promise<void>((done) => signal.addEventListener("abort", () => done()));
export default defineApp({
  name: "One", description: "Listens", language: "en",
  tools: {
    asks: query({ description: "Sends", input: z.object({}), output: z.any() }, async (ctx) => {
      const said = [await (ctx.listeners as any).polite.send("k", { n: 1 })];
      for (const message of ["mine", "theirs"])
        said.push(await (ctx.listeners as any).polite.send("k", message).catch((e: any) => [e.name, e.code, e.message]));
      await (ctx.listeners as any).polite.start("k");
      await (ctx.listeners as any).bare.stop();
      return said;
    }),
  },
  listeners: {
    polite: listener({ keyed: true }, async (ctx, run) => {
      run.status("up as " + ctx.caller.via + " " + JSON.stringify([run.key, run.reason, run.attempt]));
      console.log("first line");
      run.onMessage(async (message: any) => {
        if (message === "mine") throw new AppError("not_ready", "Pair it first.");
        if (message === "theirs") throw new Error("a secret of the code");
        return { got: message, asked: await (await fetch("https://example.com/")).text() };
      });
      await until(run.signal);
      console.log("told " + run.signal.reason);
    }),
    lingers: listener({}, async (_, run) => {
      run.onMessage((message: any) => { run.stop("told by " + message); });
      await until(run.signal);
      await new Promise((done) => setTimeout(done, 1000));
    }),
    deaf: listener({}, () => new Promise(() => {})),
    leaves: listener({}, async (_, run) => {
      run.signal.addEventListener("abort", () => console.log("told " + run.signal.reason));
      run.status("one"); run.status("two"); run.status("three");
      run.stop("signed out on the phone");
      throw new Error("on its way out");
    }),
    reads: listener({}, async (_, run) => {
      const answer = await fetch("https://example.com/lines", { signal: run.signal });
      for await (const line of answer.body!.pipeThrough(new TextDecoderStream()) as any) run.status(line);
    }),
    bare: listener({}, async (_, run) => { if (run.attempt > 1) throw new Error("no"); }),
  },
});
`;

let copies = 0;
export function listenerContract(name: string, sandbox: () => AppSandbox) {
  describe(name, () => {
    let program: Promise<AppProgram> | undefined;
    const ready = () => {
      program ??= sandbox()
        .build({ orgId: "org-1", appId: "app-1", files: source({ "index.ts": APP }) })
        .then((answer) => built(answer).program);
      return program;
    };
    const appId = `listens-${process.pid}`;
    const version = () => ({ id: `listens-${process.pid}-${++copies}`, appId, orgId: "org-1" });

    /** One copy, and all it asked of the platform by the name of what it asked. */
    const copy = async (
      listener: string,
      more: Partial<AppCall> & { messages?: unknown[]; outside?: Response } = {},
    ) => {
      const { messages = [], outside = new Response("outside"), ...rest } = more;
      const app = await ready();
      const asked: Record<string, unknown[]> = {};
      const given = [...messages];
      const stop = new AbortController();
      const ask: AppCall["ask"] = async (request) => {
        const { hostname, pathname } = new URL(request.url);
        if (hostname === "example.com") return outside;
        const [, , what = ""] = pathname.split("/");
        // biome-ignore lint/suspicious/noAssignInExpressions: a list for each
        (asked[what] ??= []).push(await request.json());
        if (what !== "messages") return new Response("null");
        if (given.length > 0) return Response.json({ id: String(given.length), message: given.shift() });
        await Bun.sleep(200);
        return new Response(null, { status: 204 });
      };
      const ended = sandbox().call({
        version: version(),
        program: () => app,
        kind: "listener",
        name: listener,
        input: { key: "k", reason: "started", attempt: 1 },
        caller: { via: "listener" },
        stop: stop.signal,
        ask,
        ...rest,
      });
      return { asked, ended, stop: (why: AppCopyStop) => stop.abort(why) };
    };
    const until = async (what: () => boolean) => {
      for (let i = 0; i < 1000 && !what(); i++) await Bun.sleep(10);
      expect(what()).toBe(true);
    };
    const linesOf = (asked: Record<string, unknown[]>) =>
      (asked.log ?? []).flatMap((one) => (one as { lines: { text: string }[] }).lines.map(({ text }) => text));

    test("says what it does as it runs, answers its messages in its own call, and ends once it is told", async () => {
      const { asked, ended, stop } = await copy("polite", { messages: [{ n: 1 }, "mine", "theirs"] });
      await until(() => asked.answer?.length === 3 && linesOf(asked).length > 1);
      expect(asked.up).toHaveLength(1);
      expect(asked.status).toEqual([{ text: 'up as listener ["k","started",1]' }]);
      expect(asked.answer).toContainEqual({
        id: "3",
        answered: { ok: true, value: { got: { n: 1 }, asked: "outside" } },
      });
      const mine = { ok: false, appCode: "not_ready", message: "Pair it first." };
      expect(asked.answer).toContainEqual({ id: "2", answered: mine });
      // What went wrong in the code is for its log, and not for who sent the message.
      expect(asked.answer).toContainEqual({ id: "1", answered: { ok: false } });
      expect(linesOf(asked)[0]).toBe("first line");
      expect(linesOf(asked).join()).toContain("a secret of the code");
      stop("paused");
      const answer = await ended;
      expect(answer).toMatchObject({ ok: false, error: { code: "stopping", reason: "paused" } });
      expect(answer.logs.map(({ text }) => text)).toEqual(["told paused"]);
    }, 120_000);

    test("one that stops itself has its say, whatever it does on its way out", async () => {
      const { asked, ended } = await copy("leaves");
      const answer = await ended;
      expect(answer).toMatchObject({ ok: true, value: { stopped: "signed out on the phone" } });
      expect(answer.logs[0]).toMatchObject({ text: "told app" });
      expect(asked.status?.at(-1)).toEqual({ text: "three" });
    }, 120_000);

    test("one on its way out turns away the messages that still come", async () => {
      const { asked, ended } = await copy("lingers", { messages: ["one", "another"] });
      expect(await ended).toMatchObject({ ok: true, value: { stopped: "told by one" } });
      expect(asked.answer).toContainEqual({ id: "1", answered: { ok: false, stopping: true } });
    }, 120_000);

    test("one that returns, or throws, says no more than that", async () => {
      expect(await (await copy("bare")).ended).toMatchObject({ ok: true, value: null });
      const input = { key: "", reason: "ended", attempt: 2 };
      expect(await (await copy("bare", { input })).ended).toMatchObject({ ok: false, error: { code: "failed" } });
    }, 120_000);

    test("an answer without an end reaches it as it comes, and is let go of once the copy is told to stop", async () => {
      let lines!: ReadableStreamDefaultController<Uint8Array>;
      let letGo = false;
      const body = new ReadableStream<Uint8Array>({
        start(stream) {
          lines = stream;
        },
        cancel() {
          letGo = true;
        },
      });
      const { asked, ended, stop } = await copy("reads", { outside: new Response(body) });
      for (const line of ["one", "two"]) {
        lines.enqueue(new TextEncoder().encode(line));
        await until(() => (asked.status?.at(-1) as { text?: string } | undefined)?.text === line);
      }
      stop("person");
      expect(await ended).toMatchObject({ ok: false, error: { code: "stopping", reason: "person" } });
      await until(() => letGo);
    }, 120_000);

    test("one that doesn't listen is cut off ten seconds after it was told, and says so for no ending of its own", async () => {
      const { asked, ended, stop } = await copy("deaf");
      await until(() => asked.up !== undefined);
      const from = performance.now();
      stop("person");
      expect(await ended).toMatchObject({ ok: false, error: { code: "stopping", reason: "person" } });
      expect(performance.now() - from).toBeWithin(9_000, 13_000);
    }, 120_000);

    test("another Version live tells the copies of the old ones, each its ten seconds", async () => {
      const { asked, ended } = await copy("polite");
      await until(() => asked.up !== undefined);
      await sandbox().retire(appId, []);
      const answer = await ended;
      expect(answer).toMatchObject({ ok: false, error: { code: "stopping", reason: "new_version" } });
      expect(answer.logs.map(({ text }) => text)).toContain("told new_version");
    }, 120_000);

    test("the app's other code reaches one by its name and its key", async () => {
      const sent: unknown[] = [];
      const answers = [
        { ok: true, value: "hello" },
        { ok: false, appCode: "not_ready", message: "Pair it first." },
        { ok: false },
      ];
      const app = await ready();
      const answer = await sandbox().call({
        version: version(),
        program: () => app,
        kind: "read",
        name: "asks",
        input: {},
        caller: { via: "page" },
        ask: async (request) => {
          const { pathname } = new URL(request.url);
          sent.push([pathname, await request.json()]);
          return Response.json(pathname === "/listeners/send" ? answers.shift() : null);
        },
      });
      expect(answer).toMatchObject({
        value: [
          "hello",
          ["AppError", "not_ready", "Pair it first."],
          ["Error", undefined, "the Listener polite failed at the message"].map((one) => one ?? null),
        ],
      });
      expect(sent).toEqual([
        ["/listeners/send", { name: "polite", key: "k", message: { n: 1 } }],
        ["/listeners/send", { name: "polite", key: "k", message: "mine" }],
        ["/listeners/send", { name: "polite", key: "k", message: "theirs" }],
        ["/listeners/start", { name: "polite", key: "k" }],
        ["/listeners/stop", { name: "bare", key: null }],
      ]);
    }, 120_000);
  });
}
