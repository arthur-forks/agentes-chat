/** The app of the Building guide's example (`packages/app/skills/accounts.md`), which its test holds to be the same. */
export const PHONES = {
  "migrations/0001_phones.sql": `create table phones (
  id text primary key,
  code text,
  token text,
  phone text,
  changed_at timestamptz not null default now()
);`,
  index: `import { account, AppError, defineApp, held, listener, mutation, query, z } from "@agenteschat/app";

const API = "https://phones.example.com";

const phone = account({
  scope: "app",
  many: true,
  hosts: ["phones.example.com"],
  auth: held(),
  reconnectAt: "/phones",
  onChange: async (ctx, { key, state }) => {
    if (state === "connected" || state === "replaced") return ctx.listeners.line.start(key);
    await ctx.listeners.line.stop(key);
    if (state === "needs_reconnect") return;
    const { rows } = await ctx.sql.exec("select token from phones where id = $1", key);
    const token = rows[0]?.token;
    if (token) {
      const answer = await fetch(API + "/logout?token=" + token, { method: "POST" });
      // 401: it is signed out there already.
      if (!answer.ok && answer.status !== 401) throw new AppError("still_signed_in", "The service answered " + answer.status);
    }
    await ctx.sql.exec("delete from phones where id = $1", key);
  },
});

export default defineApp({
  name: "Phones",
  description: "The team's phones",
  language: "en",
  accounts: { phone },
  tools: {
    numbers: query({ description: "The phones there are", input: z.object({}) }, async (ctx) => {
      const { rows } = await ctx.sql.exec("select id, code, phone from phones order by id");
      return rows;
    }),
    pair: mutation({ description: "Pairs a phone", input: z.object({ id: z.string().min(1).max(100) }) }, async (ctx, { id }) => {
      await ctx.sql.exec("insert into phones (id) values ($1) on conflict (id) do update set code = null", id);
      await ctx.listeners.line.start(id);
    }),
  },
  listeners: {
    line: listener({ keyed: true }, async (ctx, run) => {
      const { rows } = await ctx.sql.exec("select token from phones where id = $1", run.key);
      let token = rows[0]?.token as string | null | undefined;
      while (!token && !run.signal.aborted) {
        const { id, code } = await (await fetch(API + "/pairings", { method: "POST" })).json();
        await ctx.sql.exec("update phones set code = $1 where id = $2", code, run.key);
        run.status("Waiting for the phone");
        for (let looks = 0; looks < 60 && !token && !run.signal.aborted; looks++) {
          const now = await (await fetch(API + "/pairings/" + id)).json();
          if (now.paired) {
            token = now.token as string;
            await ctx.sql.exec("update phones set token = $1, phone = $2, code = null where id = $3", token, now.phone, run.key);
            await ctx.accounts.phone.connected(run.key, { as: now.phone });
          } else await new Promise((done) => setTimeout(done, 1000));
        }
      }
      run.status("Connected");
      while (!run.signal.aborted) {
        const answer = await fetch(API + "/messages?token=" + token);
        if (answer.status === 401) {
          await ctx.sql.exec("update phones set token = null where id = $1", run.key);
          await ctx.accounts.phone.needsReconnect(run.key, "The phone was removed from the service");
          return run.stop("The phone was removed from the service");
        }
        await answer.json();
        await new Promise((done) => setTimeout(done, 1000));
      }
    }),
  },
});
`,
};
