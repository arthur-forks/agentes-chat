/** One client's month, from the first document to the draft. It waits as long as something is missing. */
import { type Ctx, durable, PlatformError, z } from "@agenteschat/app";
import { now } from "./clock";
import { folderOf } from "./collecting";
import { ATTACHED_BYTES } from "./limits";
import { makeDraft } from "./mail";
import { calm } from "./risk";

const Its = z.object({ client: z.string(), month: z.string() });
type Its = z.infer<typeof Its>;

/** The documents the app is at, how many wait for a person, and how long there is until the date. */
async function see(ctx: Ctx, { client, month }: Its) {
  const [papers, months] = await ctx.sql.batch([
    ["select paper, turn, state from papers where client = $1 and month = $2 order by paper", client, month],
    ["select due from months where month = $1", month],
  ]);
  const rows = (papers?.rows ?? []) as { paper: "revenue" | "city" | "fund"; turn: number; state: string }[];
  const due = new Date(String(months?.rows[0]?.due));
  return {
    open: rows.filter(({ state }) => state === "open").map(({ paper, turn }) => ({ paper, turn })),
    hand: rows.filter(({ state }) => state === "hand").length,
    ms: Math.round(due.getTime() - (await now(ctx)).getTime()),
  };
}

/** All of the client's files of that month in one zip. Null: every one was left out. */
async function pack(ctx: Ctx, { client, month }: Its) {
  const { rows } = await ctx.sql.exec<{ path: string }>(
    "select path from papers where client = $1 and month = $2 and state = 'got' order by paper",
    ...[client, month],
  );
  if (rows.length === 0) return null;
  const to = `${folderOf(client, month)}${client}-${month}.zip`;
  const { path, size } = await ctx.files.pack({ to, from: rows.map((row) => row.path) });
  await ctx.sql.exec(
    "update cases set zip = $3, zip_size = $4, is_attached = $5 where client = $1 and month = $2",
    ...[client, month, path, size, size <= ATTACHED_BYTES],
  );
  return path;
}

/** Lets go of the month. False: something is open again, so it isn't over. */
async function leave(ctx: Ctx, { client, month }: Its) {
  const { count } = await ctx.sql.exec(
    `update cases set is_running = false where client = $1 and month = $2
      and not exists (select 1 from papers where client = $1 and month = $2 and state = 'open')`,
    ...[client, month],
  );
  if (count > 0) await calm(ctx);
  return count > 0;
}

export const client = durable({ input: Its, moves: true }, async (step, its) => {
  const begun = new Set<string>();
  for (;;) {
    const left = await step.do("see what is left", (ctx) => see(ctx, its));
    const fresh = left.open.filter(({ paper, turn }) => !begun.has(`${paper} ${turn}`));
    if (fresh.length > 0) {
      await step.do("set out for the documents", (ctx) =>
        ctx.durable.paper.startMany(
          fresh.map(({ paper, turn }) => {
            const name = `${its.client} ${its.month} ${paper} ${turn}`;
            return { input: { ...its, paper, turn }, key: name, title: `${its.client}: ${paper}` };
          }),
        ),
      );
      for (const { paper, turn } of fresh) begun.add(`${paper} ${turn}`);
    } else if (left.open.length === 0) {
      if (left.hand === 0) break;
      // Its date has come and a person hasn't: whoever adds what is missing starts it again.
      if (left.ms <= 0 && (await step.do("stop waiting", (ctx) => leave(ctx, its)))) return "late";
    }
    await step.waitFor("moved", { timeout: left.ms > 0 ? left.ms : "1 day" });
  }
  const zip = await step.do("pack the files", { timeout: "10 minutes" }, (ctx) => pack(ctx, its));
  if (zip !== null) {
    try {
      await step.do("make the draft", { timeout: "10 minutes" }, (ctx) => makeDraft(ctx, its));
    } catch (error) {
      if (!(error instanceof PlatformError) || error.code !== "step_failed") throw error;
      await step.do("say that there is no draft", (ctx) =>
        ctx.sql.exec(
          "update cases set mail_why = 'refused' where client = $1 and month = $2 and draft is null",
          ...[its.client, its.month],
        ),
      );
    }
  }
  await step.do("finish", (ctx) => leave(ctx, its));
  return "done";
});
