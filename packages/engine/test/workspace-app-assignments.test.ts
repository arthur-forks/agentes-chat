/** What a Workspace app gives an agent to do (ADR 0409 §12, §13), end to end on the fakes: its own code, a real run. */
import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { schema } from "@agenteschat/db";
import { systemText, textOf } from "@agenteschat/providers";
import { assignmentsApp, handIn } from "./assignments-app";
import { executionsSandbox } from "./executions-app";

const sandbox = executionsSandbox();
let app: Awaited<ReturnType<typeof assignmentsApp>>;
const open = async (options?: Parameters<typeof assignmentsApp>[1]) => {
  app = await assignmentsApp(sandbox, options);
  return app;
};
afterEach(() => app?.close());
afterAll(() => sandbox.close());

describe("an app gives an agent work", () => {
  test("the agent reads the brief, hands in an answer that fits, and the body goes on with it", async () => {
    await open();
    app.answer(() => handIn({ score: 80, why: "They asked for a price." }));
    const id = await app.start("ask", { work: { brief: "Score the lead from Porto." }, answer: "score" });
    await app.settle();
    expect(await app.row(id)).toMatchObject({
      state: "completed",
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
});
