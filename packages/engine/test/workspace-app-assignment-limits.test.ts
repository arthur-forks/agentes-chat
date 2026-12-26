/** What an app may spend of an agent's month, and what a stop in the middle does to its work (ADR 0409 §12, §13). */
import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { eq, schema } from "@agenteschat/db";
import {
  agentAppWorks,
  changeAppState,
  createAppAssignments,
  deleteAgent,
  deleteWorkspaceApp,
  endLatePausedRuns,
  pauseAgents,
  postPersonMessage,
  purgeDeletedArtifacts,
  resumeAgents,
  setOrgStanding,
} from "../src/index";
import { assignmentsApp, handIn, use } from "./assignments-app";
import { workOffDeletion } from "./deletion-work";
import { executionsSandbox, MINUTE } from "./executions-app";

const sandbox = executionsSandbox();
let app: Awaited<ReturnType<typeof assignmentsApp>>;
const open = async (options?: Parameters<typeof assignmentsApp>[1]) => {
  app = await assignmentsApp(sandbox, options);
  return app;
};
afterEach(() => app?.close());
afterAll(() => sandbox.close());

const look = use("list_artifacts", {});
const DOLLAR = 1_000_000_000;
const works = () =>
  agentAppWorks(app.f.db, { orgId: app.f.org.id, userId: app.f.owner.id, agentId: app.f.agent.id }).then(
    ({ apps }) => apps[0],
  );
/** One of its executions, whose work the agent began. */
const begun = async (input: object = {}) => {
  const id = await app.start("ask", input);
  await app.executions.tick();
  await app.work();
  await app.assignments.sweep();
  return id;
};
const standing = (state: "hold" | "active") =>
  setOrgStanding({ db: app.f.db, pubsub: app.f.pubsub }, app.f.org.id, { state, reason: null, notice: "silent" });

describe("the share", () => {
  test("ends an agent that goes on past it, and leaves the rest of its month to people", async () => {
    await open({ budgetNanoUsd: DOLLAR / 5 });
    app.answer(() => look);
    const id = await app.start("ask", {});
    await app.settle();
    expect((await app.row(id)).result).toEqual({ status: "out_of_budget" });
    const work = await works();
    // A tenth of twenty cents, unless its manager says otherwise.
    expect(work?.cost?.limitNanoUsd).toBe(DOLLAR / 50);
    expect(work?.cost?.spentNanoUsd).toBeGreaterThan(0);
    expect(work?.cost?.spentNanoUsd).toBeLessThanOrEqual(DOLLAR / 50);
    // Nothing more is left for the app, and the agent still answers whoever writes to it.
    const second = await app.start("ask", {});
    await app.settle();
    expect((await app.row(second)).result).toEqual({ status: "out_of_budget" });
    app.answer(() => ({ chunks: ["Here."] }));
    await postPersonMessage(app.f.jobDeps, app.f.owner.id, app.f.org.id, app.f.general.id, { body: "@dev there?" });
    await app.settle();
    expect(await app.f.db.$count(schema.messages, eq(schema.messages.body, "Here."))).toBe(1);
    // More of it is given: the app goes on.
    await app.share({ share: 50 });
    app.answer(() => handIn("Done."));
    const third = await app.start("ask", {});
    await app.settle();
    expect((await app.row(third)).result).toMatchObject({ status: "answered" });
  });

  test("a smaller cap that the app states for one holds for that one", async () => {
    await open({ budgetNanoUsd: 100 * DOLLAR });
    app.answer(() => look);
    const id = await app.start("ask", { work: { maxCostUsd: 0.02 } });
    await app.settle();
    expect((await app.row(id)).result).toEqual({ status: "out_of_budget" });
    expect((await app.given(id)).spentNanoUsd).toBeLessThanOrEqual(DOLLAR / 50);
    app.answer(() => handIn("Done."));
    const other = await app.start("ask", {});
    await app.settle();
    expect((await app.row(other)).result).toMatchObject({ status: "answered" });
  });
});

describe("a stop in the middle", () => {
  test("of the workspace: the work is given again once it goes on, told that it began before", async () => {
    await open();
    const id = await begun({ timeout: "5 minutes" });
    await standing("hold");
    app.answer(() => handIn("Too soon."));
    await app.settle();
    expect(await app.given(id)).toMatchObject({ state: "waiting", begun: 1 });
    expect(app.f.provider.calls).toHaveLength(0);
    // However long that lasts, its body waits.
    app.later(60 * MINUTE);
    await app.settle();
    expect((await app.row(id)).state).toBe("waiting");
    await standing("active");
    app.answer(() => handIn("Now."));
    await app.assignments.sweep();
    await app.settle();
    expect((await app.row(id)).result).toMatchObject({ status: "answered", answer: "Now." });
    expect(JSON.stringify(app.f.provider.calls.at(-1)?.request.messages)).toContain("You began this before");
  });

  test("of every agent, by an administrator: what one works on waits, nothing begins, and a long pause loses none", async () => {
    await open();
    const { db, org, owner, pubsub } = app.f;
    const pausing = { db, pubsub };
    const id = await begun();
    await pauseAgents(pausing, owner.id, org.id);
    const later = await app.start("ask", {});
    app.answer(() => handIn("Too soon."));
    await app.settle();
    expect(await app.given(id)).toMatchObject({ state: "running", begun: 1 });
    expect(await app.given(later)).toMatchObject({ state: "waiting", begun: 0 });
    // Held past what a run may be: it goes back in line, where nothing begins it.
    await endLatePausedRuns(pausing, { now: new Date(Date.now() + 8 * 24 * 60 * MINUTE) });
    await app.assignments.sweep();
    await app.settle();
    expect(await app.given(id)).toMatchObject({ state: "waiting", begun: 1 });
    expect(app.f.provider.calls).toHaveLength(0);
    await resumeAgents(pausing, owner.id, org.id);
    app.answer(() => handIn("Now."));
    await app.assignments.sweep();
    await app.settle();
    expect((await app.row(id)).result).toMatchObject({ status: "answered", answer: "Now." });
    expect((await app.row(later)).result).toMatchObject({ status: "answered", answer: "Now." });
  });

  test("of the app: what an agent works on goes on and its answer is kept, and nothing more begins", async () => {
    await open();
    const id = await begun();
    const { deps, asking } = app;
    await changeAppState(deps, asking, "pause");
    app.answer(() => handIn("While it was paused."));
    await app.settle();
    expect(await app.given(id)).toMatchObject({ state: "answered" });
    expect((await app.row(id)).result).toBeNull();
    await changeAppState(deps, asking, "resume");
    await app.settle();
    expect((await app.row(id)).result).toMatchObject({ answer: "While it was paused." });
  });

  test("of the server, right after the agent's run ended: the app hears of it on the next look, once", async () => {
    await open();
    const id = await begun();
    const { runId } = await app.given(id);
    // Its last words went with the process.
    await app.f.db
      .update(schema.agentRuns)
      .set({ status: "failed", error: "interrupted_by_restart", finishedAt: new Date() })
      .where(eq(schema.agentRuns.id, runId as string));
    const again = createAppAssignments(app.assignments.deps);
    await again.sweep();
    await again.sweep();
    await app.settle();
    expect((await app.row(id)).result).toEqual({ status: "failed", reason: expect.stringMatching(/^run_failed: /) });
  });

  test("the agent is deleted while it works", async () => {
    await open();
    const id = await begun();
    await deleteAgent({ db: app.f.db, pubsub: app.f.pubsub }, app.f.owner.id, app.f.org.id, app.f.agent.id);
    await app.assignments.sweep();
    await app.settle();
    expect((await app.row(id)).result).toEqual({ status: "unavailable" });
  });

  test("the app is deleted: the agent's run is stopped, and its room is closed with what it was lent", async () => {
    await open();
    const id = await begun({ write: { "in/a.txt": "Hi" }, work: { files: ["in/a.txt"] } });
    const { runId } = await app.given(id);
    await deleteWorkspaceApp(app.deps as never, app.asking);
    await workOffDeletion({ ...app.f, appSandbox: app.appSandbox, blobs: app.deps.blobs });
    expect(app.f.provider.calls).toHaveLength(0);
    const [run] = await app.f.db
      .select()
      .from(schema.agentRuns)
      .where(eq(schema.agentRuns.id, runId as string));
    expect(run).toMatchObject({ status: "canceled" });
    const [room] = await app.f.db
      .select()
      .from(schema.channels)
      .where(eq(schema.channels.id, run?.channelId as string));
    expect(room?.archivedAt).not.toBeNull();
    await purgeDeletedArtifacts(app.f.artifactDeps);
    expect(await app.f.db.$count(schema.artifactVersions)).toBe(0);
    expect(await app.f.db.$count(schema.workspaceAppAssignments)).toBe(0);
  });

  test("a Step that is repeated gives its work once", async () => {
    await open();
    // The first try gives it and fails before it is written down.
    const id = await app.start("ask", { twice: true });
    await app.settle();
    app.later(MINUTE);
    await app.settle();
    expect((await app.row(id)).result).toMatchObject({ status: "answered" });
    expect(await app.f.db.$count(schema.workspaceAppAssignments)).toBe(1);
    expect(app.f.provider.calls).toHaveLength(1);
  });
});
