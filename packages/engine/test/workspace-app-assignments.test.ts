/** What a Workspace app gives an agent to do (ADR 0409 §12, §13), end to end on the fakes: its own code, a real run. */
import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { eq, schema } from "@agenteschat/db";
import { type ModelRequest, systemText, textOf } from "@agenteschat/providers";
import { archiveAgent, cancelRun, changeAppAccess, changeAppState, setAgentHold } from "../src/index";
import { outcomeOf } from "../src/workspace-apps/assignments/outcome";
import { assignmentsApp, handIn, use } from "./assignments-app";
import { executionsSandbox, MINUTE } from "./executions-app";
import { addMember } from "./fixtures";

const sandbox = executionsSandbox();
let app: Awaited<ReturnType<typeof assignmentsApp>>;
const open = async (options?: Parameters<typeof assignmentsApp>[1]) => {
  app = await assignmentsApp(sandbox, options);
  return app;
};
const lastText = ({ messages }: ModelRequest) => textOf(messages.at(-1)?.content ?? "");
const REPORT = { kind: "document", title: "Report", markdown: "# Paid" };
afterEach(() => app?.close());
afterAll(() => sandbox.close());

describe("an app gives an agent work", () => {
  test("the agent reads the brief, hands in an answer that fits, and the body goes on with it", async () => {
    await open();
    app.answer(() => handIn({ score: 80, why: "They asked for a price." }));
    const id = await app.start("ask", { work: { brief: "Score the lead from Porto." }, answer: "score" });
    await app.settle();
    expect(await app.row(id)).toMatchObject({
      state: "done",
      result: { status: "answered", answer: { score: 80, why: "They asked for a price." }, files: [] },
    });
    const [call] = app.f.provider.calls;
    expect(textOf(call?.request.messages.at(-1)?.content ?? "")).toContain("Score the lead from Porto.");
    expect(systemText(call?.request.system ?? "")).toContain("You are Dev (@dev)");
    // One call of the model: it hands in, and nothing more is asked of it.
    expect(app.f.provider.calls).toHaveLength(1);
    // Nobody is told a thing: the room is hidden and holds the one message that began it, without its words.
    const { run, channel } = await app.runOf(id);
    expect(run).toMatchObject({ status: "done", background: true });
    const said = await app.f.db.select().from(schema.messages);
    expect(said.filter(({ channelId }) => channelId === channel.id).map(({ body }) => body)).toEqual([""]);
    expect(await app.f.db.$count(schema.notifications)).toBe(0);
  });

  test("an answer that doesn't fit is told what is wrong, twice at most", async () => {
    await open();
    const told: string[] = [];
    let tries = 0;
    app.answer(({ messages }) => {
      told.push(JSON.stringify(messages.at(-1)?.content));
      return handIn(tries++ < 2 ? { score: 400 } : { score: 40, why: "Third time." });
    });
    const id = await app.start("ask", { answer: "score" });
    await app.settle();
    expect((await app.row(id)).result).toMatchObject({ status: "answered", answer: { score: 40 } });
    expect(told).toHaveLength(3);
    expect(told[1]).toContain("why");
    expect(told[2]).toContain("one try is left");
    app.answer(() => handIn({ score: 400 }));
    const second = await app.start("ask", { answer: "score" });
    await app.settle();
    const { result } = await app.row(second);
    expect(result).toEqual({ status: "failed", reason: expect.stringMatching(/^answer_does_not_fit: /) });
  });

  test("without a form the answer is text, and an answer only said counts", async () => {
    await open();
    app.answer(() => ({ chunks: ["Three leads are new."] }));
    const id = await app.start("ask", {});
    await app.settle();
    expect((await app.row(id)).result).toEqual({ status: "answered", answer: "Three leads are new.", files: [] });
  });

  test("an agent that ends without an answer is asked once, then the app is told", async () => {
    await open();
    app.answer(() => ({ chunks: ["I am done here."] }));
    const id = await app.start("ask", { answer: "score" });
    await app.settle();
    expect(app.f.provider.calls).toHaveLength(2);
    expect((await app.row(id)).result).toEqual({ status: "failed", reason: expect.stringMatching(/^no_answer: /) });
  });

  test("it starts fresh each time: nothing of what the app asked before", async () => {
    await open();
    await app.start("ask", { work: { brief: "The first lead is from Porto." } });
    await app.settle();
    await app.start("ask", { work: { brief: "The second is from Braga." } });
    await app.settle();
    expect(app.f.provider.calls).toHaveLength(2);
    expect(JSON.stringify(app.f.provider.calls[1]?.request)).not.toContain("Porto");
  });

  test("files are lent for that work alone, and an answer's are the app's own", async () => {
    await open();
    const lent = (request: ModelRequest) => /id ([0-9a-f-]{36})/.exec(lastText(request))?.[1] as string;
    let first = "";
    app.answer((request) => {
      const last = JSON.stringify(request.messages.at(-1)?.content);
      if (last.includes("a hundred euros")) return use("create_artifact", REPORT);
      const made = /[0-9a-f]{8}-[0-9a-f-]{27}/.exec(last)?.[0];
      if (request.messages.length > 3) return handIn("Paid.", { files: [made] });
      first = lent(request);
      return use("read_artifact", { artifact_id: first });
    });
    const code = 'await ctx.files.write("in/a.txt", "a hundred euros")';
    const id = await app.start("ask", {
      ...{ code, work: { brief: "Read the invoice.", files: ["in/a.txt"] } },
      after: `const { files } = await ctx.files.list(""); return { files: files.map((f) => f.path) }`,
    });
    await app.settle();
    const { answerFiles, id: assignment } = await app.given(id);
    expect(answerFiles).toMatchObject([{ path: `assignments/${assignment}/Report-v1.md` }]);
    expect((await app.row(id)).result).toEqual({ files: [`assignments/${assignment}/Report-v1.md`, "in/a.txt"] });
    // The next one asks for the first one's file, and finds nothing: what was lent and made is gone.
    let read = "";
    app.answer((request) => {
      read = JSON.stringify(request.messages.at(-1)?.content);
      return request.messages.length > 1 ? handIn("No.") : use("read_artifact", { artifact_id: first });
    });
    await app.start("ask", {});
    await app.settle();
    expect(read).toContain("not found");
    expect(await app.f.db.$count(schema.artifactVersions)).toBe(0);
  });
});

describe("who it is given to", () => {
  test("nobody, until whoever manages the agent switches it on", async () => {
    await open({ isOn: false });
    const id = await app.start("ask", {});
    await app.settle();
    expect((await app.row(id)).result).toEqual({ status: "unavailable" });
    expect(app.f.provider.calls).toHaveLength(0);
  });

  test("three at once, and the page shows that the rest wait", async () => {
    await open();
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) ids.push(await app.start("ask", { work: { brief: `Lead ${i}` } }));
    await app.executions.tick();
    await app.work();
    await app.assignments.sweep();
    const waits = async () =>
      Promise.all(ids.map(async (id) => (await app.call("peek", { name: "ask", id })).agent?.state));
    // Their Steps run beside each other, so which of them asked first is anybody's guess.
    expect((await waits()).sort()).toEqual(["waiting", "waiting", "working", "working", "working"]);
    await app.settle();
    expect(await app.states(ids)).toEqual(ids.map(() => "done"));
    expect(await waits()).toEqual(ids.map(() => undefined));
  });
});

describe("how it is stopped", () => {
  /** It asks, and stops in the middle: `then` happens while the agent works. */
  const midway = async (then: (id: string) => Promise<unknown>, input: object = {}) => {
    const id = await app.start("ask", input);
    await app.executions.tick();
    await app.work();
    await app.assignments.sweep();
    await then(id);
    app.answer(() => handIn("Too late."));
    await app.settle();
    return id;
  };

  test("by a person: whoever manages the agent, or the app's owner, and nobody else", async () => {
    await open();
    const other = await addMember(app.f.db, app.f.org.id, "member", "rui");
    const id = await midway(async (id) => {
      const { run } = await app.runOf(id);
      expect(cancelRun(app.f, other.id, app.f.org.id, run.id)).rejects.toThrow("can stop it");
      await cancelRun(app.f, app.f.owner.id, app.f.org.id, run.id);
    });
    expect((await app.row(id)).result).toEqual({ status: "stopped" });
    const { run } = await app.runOf(id);
    expect(run.status).toBe("canceled");
    // The agent starts fresh the next time: no word of the stop waits for it there.
    expect(await app.f.db.$count(schema.messages, eq(schema.messages.channelId, run.channelId))).toBe(1);
  });

  test("the time its body waits ran out, or its execution was cancelled", async () => {
    await open();
    const late = await midway(async () => app.later(2 * MINUTE), { timeout: "1 minute" });
    expect((await app.row(late)).result).toBeNull();
    expect(await app.given(late)).toMatchObject({ state: "stopped", why: "timed_out" });
    const cancelled = await midway((id) => app.call("cancel", { name: "ask", id }));
    expect((await app.row(cancelled)).state).toBe("cancelled");
    expect(await app.given(cancelled)).toMatchObject({ state: "stopped", why: "cancelled" });
    for (const id of [late, cancelled]) expect((await app.runOf(id)).run.status).toBe("canceled");
  });

  test("nobody waits for it: its execution goes on and it is stopped", async () => {
    await open();
    const id = await app.start("forget", {});
    await app.settle();
    expect(await app.row(id)).toMatchObject({ state: "done", result: "gone on" });
    expect(await app.given(id)).toMatchObject({ state: "stopped", why: "ended" });
  });

  const taken: [string, (id: string) => Promise<unknown>, object?][] = [
    ["its manager switches the app off", () => app.share({ isOn: false })],
    ["the agent is taken back", () => changeAppAccess(app.deps, app.asking, { changes: [], agentsOut: ["reader"] })],
    ["the agent is put away", () => archiveAgent(app.f.db, app.f.owner.id, app.f.org.id, app.f.agent.id)],
    [
      "whoever runs the server holds the agent",
      () => setAgentHold(app.f.db, app.f.org.id, app.f.agent.id, { held: true, reason: null }),
    ],
    ["the app is archived", () => changeAppState(app.deps, app.asking, "archive"), { status: "stopped" }],
  ];
  test.each(taken)("%s", async (_, act, ends = { status: "unavailable" }) => {
    await open();
    const id = await midway(async (id) => {
      await act(id);
      await app.assignments.sweep();
    });
    const row = await app.given(id);
    expect(outcomeOf(row)).toBe(JSON.stringify(ends));
    expect(["canceled", "failed"]).toContain((await app.runOf(id)).run.status);
  });
});

test("the Building guide's own example keeps what the agent read of a lead, and leaves to a person what it couldn't", async () => {
  const guide = await Bun.file(new URL("../../app/skills/agents.md", import.meta.url)).text();
  const [, index = ""] = /```ts\n([\s\S]*?)```/.exec(guide) ?? [];
  const [, tables = ""] = /```sql\n([\s\S]*?)```/.exec(guide) ?? [];
  await open({ files: { "index.ts": index, "migrations/0001_leads.sql": tables } });
  app.answer(({ messages }) =>
    textOf(messages.at(-1)?.content ?? "").includes("forty lamps")
      ? handIn({ score: 90, why: "They ask for a price." })
      : { chunks: ["I can't tell."] },
  );
  await app.call("add", { text: "What do forty lamps cost?" });
  await app.call("add", { text: "Hello" });
  // What its page shows meanwhile.
  expect(await app.call("leads")).toMatchObject([{ state: "reading" }, { state: "reading" }]);
  await app.settle();
  expect(await app.call("leads")).toEqual([
    expect.objectContaining({ state: "read", score: 90, why: "They ask for a price." }),
    expect.objectContaining({ text: "Hello", state: "by_hand", score: null, why: "failed" }),
  ]);
});
