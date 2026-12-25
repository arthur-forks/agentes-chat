/** A Workspace app that makes files, wiki pages and tasks in the workspace, for the tests of what it makes (ADR 0409 §9). */
import { asc, eq, schema } from "@agenteschat/db";
import { changeAppAccess, decideReachRequest, drainOutbox } from "../src/index";
import type { AppLevel, ReachSubject } from "../src/workspace-apps/requests";
import { appChanged } from "../src/workspace-apps/states";
import type { executionsSandbox } from "./executions-app";
import { addMember } from "./fixtures";
import { postsApp } from "./posts-app";

export const MAKES = `makes: {
    files: { label: "The month's report" },
    pages: { label: "What was decided" },
    tasks: { label: "An invoice to check" },
  },`;

export type MakesApp = Awaited<ReturnType<typeof makesApp>>;

/** It posts in the channel `results`, too. */
export async function makesApp(
  sandbox: ReturnType<typeof executionsSandbox>,
  more: Parameters<typeof postsApp>[1] = {},
) {
  const p = await postsApp(sandbox, { ...more, more: MAKES });
  const { a, f } = p;
  const app = { id: a.app.id, orgId: f.org.id };
  const { artifacts, issues, wikiPages, workspaceAppMade } = schema;
  const one = async <T>(rows: Promise<T[]>): Promise<T> => {
    const [row] = await rows;
    if (!row) throw new Error("no such row");
    return row;
  };
  return {
    ...{ ...p, app },
    write: (path: string, body: string) =>
      p.act(`await ctx.files.write(${JSON.stringify(path)}, ${JSON.stringify(body)}, { type: "text/plain" })`),
    /** `ctx.makes.<what>.create`, and what it gave. */
    make: (what: "files" | "pages" | "tasks", given: object): Promise<{ id: string; number?: number }> =>
      p.act(`return ctx.makes.${what}.create(${JSON.stringify(given)})`),
    member: async (handle: string) => (await addMember(f.db, f.org.id, "member", handle)).id,
    /** Its audience is another from now on, and whatever follows from that was done. Null: closed to them. */
    async open(who: ReachSubject, level: AppLevel | null = "use") {
      const { request } = await changeAppAccess(a.deps, a.asking, { changes: [{ who, level }] });
      if (request)
        await decideReachRequest(
          a.deps,
          { ...a.asking, request: request.id },
          request.pieces.map(({ id }) => ({ id })),
        );
      await appChanged({ db: f.db, pubsub: f.pubsub, now: a.now } as Parameters<typeof appChanged>[0], app, {});
    },
    settle: () => appChanged({ db: f.db, pubsub: f.pubsub, now: a.now } as Parameters<typeof appChanged>[0], app, {}),
    file: (id: string) => one(f.db.select().from(artifacts).where(eq(artifacts.id, id))),
    page: (id: string) => one(f.db.select().from(wikiPages).where(eq(wikiPages.id, id))),
    task: (id: string) => one(f.db.select().from(issues).where(eq(issues.id, id))),
    rows: () => f.db.select().from(workspaceAppMade).orderBy(asc(workspaceAppMade.id)),
    /** Whatever the workspace does with what waits, until nothing does. */
    async drain() {
      for (let i = 0; i < 20; i++) if ((await drainOutbox(f.db, f.handlers)) === 0) return;
    },
  };
}
