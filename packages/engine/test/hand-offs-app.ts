/** A Workspace app whose Durable function leaves a page of its browser to a person (ADR 0411 §10), on the stand-in computer. */
import { eq, schema } from "@agenteschat/db";
import { createAppHandOffs, drainOutbox, HAND_OFF_JOB, type HandOffShown } from "../src/index";
import { type executionsSandbox, MINUTE, PRELUDE, TABLES } from "./executions-app";
import { addMember } from "./fixtures";
import { channel, join } from "./places-app";
import { accountOf, SHOP, type StandIn, SYSTEM, standInComputer, visitsApp } from "./visits-app";

export const DOING = "Solve the captcha on the sign-in page";

/** `shows`: its page is opened with an account that holds a certificate. `fills` opens a page, leaves it to `to` and waits; once somebody was there it reads the total. */
const filesOf = (shows = false) => ({
  "index.ts": `${PRELUDE.replace("import { ", "import { account, certificate, need, plain, secret, secrets, ").replace(
    'language: "en",',
    `language: "en", ${shows ? accountOf("app", { certificate: true }) : ""} needs: {
      shop: need.browser({ label: "Reads the orders", sites: ["${SHOP}"] }),
      desk: need.channel({ label: "The desk", post: true }),
      quiet: need.channel({ label: "Only read", read: "from_now" }),
      helper: need.person({ label: "Who helps" }),
    },`,
  )}
const g: Any = globalThis;
export default app({
  fills: durable({ input: any }, async (step, { to = "desk", timeout, fails, doing = "${DOING}" }: Any) => {
    const handed = await step.do("sign in", { retries: { limit: 1, delay: 1 } }, async (ctx: Any) => {
      const visit = await ctx.needs.shop.open(${shows ? '{ account: "portal" }' : ""});
      await visit.goto("https://${SHOP}/sign-in");
      const given = await visit.handTo(to, { doing });
      const after = await visit.text("#total").catch((error: Any) => error.reason);
      if (fails && !g[fails]) {
        g[fails] = true;
        throw new Error("the page changed");
      }
      return { ...given, after };
    });
    const how = await step.waitFor(handed, timeout ? { timeout } : undefined);
    const total = await step.do("go on", { retries: { limit: 0 } }, async (ctx: Any) => {
      try {
        return await (await ctx.needs.shop.resume(handed.visit)).text("#total");
      } catch (error: Any) {
        return error.code;
      }
    });
    return { after: handed.after, how, total };
  }),
  steals: durable({ input: any }, async (step, { handOff }: Any) => step.waitFor({ handOff, visit: "" } as Any)),
});
`,
  ...TABLES,
});

export type HandOffsApp = Awaited<ReturnType<typeof handOffsApp>>;

/** The channel has the owner, Ana and Rui in it; Ana is who the person's Need stands for, and Leo is in neither. */
export async function handOffsApp(
  sandbox: ReturnType<typeof executionsSandbox>,
  computer: StandIn = standInComputer(),
  { files, shows }: { files?: Record<string, string>; shows?: boolean } = {},
) {
  computer.does = ({ verb }) => ({ value: verb === "text" ? "R$ 912,00" : null });
  const bound = { desk: "", quiet: "", ana: "" };
  const a = await visitsApp(sandbox, {
    files: files ?? filesOf(shows),
    computer,
    on: shows ? SYSTEM : undefined,
    binds: async (f, { id, kind }) => {
      bound.ana ||= (await addMember(f.db, f.org.id, "member", "Ana")).id;
      if (kind === "person") return { person: bound.ana };
      if (kind !== "place") return {};
      const its = id === "place:desk" ? "desk" : "quiet";
      bound[its] = (await channel(f, { name: its })).id;
      return { place: { channel: bound[its] } };
    },
  });
  const { f } = a;
  const [rui, leo] = [
    (await addMember(f.db, f.org.id, "member", "Rui")).id,
    (await addMember(f.db, f.org.id, "member", "Leo")).id,
  ];
  for (const id of [f.owner.id, bound.ana, rui]) await join(f.db, f, bound.desk, id);
  /** As a server has it: another, made with the same database, knows no more than its rows say. */
  const server = () => createAppHandOffs({ ...a.executions.deps, pubsub: f.pubsub, machines: computer, now: a.now });
  const people = server();
  const { workspaceAppHandOffs: handOffs, messages } = schema;
  const its = {
    ...{ a, f, computer, people, server },
    ...{ desk: bound.desk, ana: bound.ana, rui, leo },
    async settle() {
      for (let i = 0; i < 50; i++) {
        await a.executions.tick();
        // What follows a change is put there by the database's clock, which this app's may be behind.
        const at = new Date(Math.max(a.now().getTime(), Date.now() + 1000));
        const followed = await drainOutbox(f.db, { [HAND_OFF_JOB]: people.run }, { now: at });
        const did = followed + (await a.work());
        await a.visits.settled();
        if (did === 0) return;
      }
      throw new Error("it never came to rest");
    },
    /** The workers' second and minute, this much later. */
    async later(ms: number) {
      a.later(ms);
      await a.tick();
      await its.settle();
    },
    async fills(input: object = {}) {
      const execution = await a.start("fills", input);
      await its.settle();
      return execution;
    },
    row: async (execution: string) => {
      const [row] = await f.db.select().from(handOffs).where(eq(handOffs.executionId, execution));
      if (!row) throw new Error("it handed nothing over");
      return row;
    },
    rows: () => f.db.select().from(handOffs),
    cards: async () => {
      const said = await f.db
        .select()
        .from(messages)
        .where(eq(messages.channelId, bound.desk))
        .orderBy(messages.createdAt);
      return said.map(({ id, body, meta }) => ({ id, body, card: meta.handOff as HandOffShown }));
    },
    by: async (execution: string, userId: string) => ({
      ...{ orgId: f.org.id, userId, handOff: (await its.row(execution)).id },
    }),
    /** Who has it in their inbox as something that waits. */
    asked: async () => {
      const { notifications } = schema;
      const rows = await f.db.select().from(notifications).where(eq(notifications.kind, "workspace_app_hand_off"));
      return rows.filter(({ doneAt }) => !doneAt).map(({ userId }) => userId);
    },
    taken: () => f.db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "workspace_app.hand_off_taken")),
  };
  return its;
}
export const LONG = 25 * 60 * MINUTE;
