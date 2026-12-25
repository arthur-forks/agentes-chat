/** A Workspace app that asks people for a Lent view, for the tests of what it reads in their name (ADR 0409 §7). */
import { schema } from "@agenteschat/db";
import { changeAppAccess, decideReachRequest, lendView, type ViewLends } from "../src/index";
import type { executionsSandbox } from "./executions-app";
import { addMember } from "./fixtures";
import { HEARS, hearingApp } from "./posts-app";
import { file, join, page, task } from "./places-app";

export const LENT = `lentView: { label: "Finds what waits on you" },`;
export type ViewsApp = Awaited<ReturnType<typeof viewsApp>>;
export const IN_USE: ViewLends = { away: false, history: true };
export const AWAY: ViewLends = { away: true, history: true };

/** It has no place of its own. `bia` and `caio` use it, and `bia` is in the channel `team`. */
export async function viewsApp(
  sandbox: ReturnType<typeof executionsSandbox>,
  { needs = "", more = `${HEARS} ${LENT}` }: { needs?: string; more?: string } = {},
) {
  const p = await hearingApp(sandbox, { needs, more });
  const { a, f } = p;
  const [bia, caio] = [
    (await addMember(f.db, f.org.id, "member", "Bia")).id,
    (await addMember(f.db, f.org.id, "member", "Caio")).id,
  ];
  const as = (userId: string) => ({ ...a.asking, userId });
  const openTo = async (people: string[], level: "use" | null = "use") => {
    const changes = people.map((id) => ({ who: { type: "person" as const, id }, level }));
    const { request } = await changeAppAccess(a.deps, a.asking, { changes });
    if (level && request)
      await decideReachRequest(
        a.deps,
        { ...a.asking, request: request.id },
        request.pieces.map(({ id }) => ({ id })),
      );
    await p.settle();
  };
  await openTo([bia, caio]);
  const team = await p.channel({ name: "team" });
  await join(f.db, f, team.id, bia);
  const caught = (code: string) => `try { return { gave: await (async () => { ${code} })() }; }
    catch (error) { return { name: error.name, code: error.code, what: error.what, reason: error.reason, message: error.message }; }`;
  return {
    ...{ ...p, bia, caio, as, openTo, team: team.id },
    lend: (userId: string, lends: ViewLends = IN_USE) => lendView(a.deps, as(userId), lends),
    /** What the code gave, or was told, run by whoever has its page open. */
    by: (userId: string, code: string, tool: "look" | "act" = "act") =>
      a.call(tool, { code: tool === "act" ? caught(code) : code }, userId),
    /** The same with nobody there: a Step of an execution that somebody started, the app's owner unless said. */
    async away(code: string, userId = f.owner.id) {
      const { id } = await a.call("start", { name: "steps", input: caught(code) }, userId);
      await a.settle();
      const { result, state } = await a.row(id);
      if (state !== "done") throw new Error(`the execution is ${state}`);
      return { ...result, execution: id };
    },
    join: (channelId: string, userId: string) => join(f.db, f, channelId, userId),
    file: (over: Parameters<typeof file>[1] = {}) => file(f, over),
    page: (over: Parameters<typeof page>[1] = {}) => page(f, over),
    task: (over: Parameters<typeof task>[1] = {}) => task(f, over),
    reads: () => f.db.select().from(schema.workspaceAppViewReads),
  };
}
/** The code's way to a person's view. */
export const VIEW_OF = (userId: string) => `ctx.workspace.as(${JSON.stringify(userId)})`;
