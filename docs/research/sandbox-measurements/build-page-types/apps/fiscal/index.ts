// The whole index.ts of the names decision, in the form it was written: one object, handlers inside the builders.
// The four places marked FIX did not compile as sketched; everything else is the sketch.
import { defineApp, router, query, mutation, durable, schedule, webhook, listener, account, secrets, secret, plain, certificate, oauth2, held, hmac, need, publicWeb, z, AppError } from "@agenteschat/app";

const Statement = z.object({ id: z.string(), clientId: z.string(), month: z.string(), total: z.number(), filedAt: z.iso.datetime().nullable() });

export default defineApp({
  name: "Fiscal desk",
  description: "Collects each client's statements and files them.",
  language: "en",
  mark: { color: "teal" },
  needs: {
    analyst: need.agent({ label: "Reviews a statement" }),
    results: need.channel({ label: "Where results go", post: true, read: "from_now" }),
    desk: need.person({ label: "Takes over a stuck Visit" }),
    portal: need.browser({ label: "Opens the portal", sites: ["portal.example.com"] }),
    library: need.folder({ label: "Contracts to read" }),
  },
  accounts: {
    meta: account({ scope: "app", hosts: ["graph.example.com"], auth: secrets({ token: secret(), appSecret: secret({ readable: true }) }) }),
    drive: account({ scope: "person", hosts: ["*.files.example.com"], auth: oauth2({ authorizationUrl: "https://a.example.com/auth", tokenUrl: "https://a.example.com/token", scopes: ["read"] }) }),
    portal: account({
      scope: "app", many: true, hosts: ["portal.example.com"],
      auth: secrets({ user: plain({ label: "User" }), password: secret(), cert: certificate() }),
      check: async (ctx, key) => { const fields = await ctx.accounts.portal.get(key); return { as: fields.user }; },
    }),
    whatsapp: account({
      scope: "app", many: true, hosts: ["web.example.com"], auth: held(), reconnectAt: "/numbers",
      onChange: async (ctx, { key, state }) => { if (state === "connected") await ctx.listeners.whatsapp.start(key); },
    }),
  },
  hosts: ["api.example.com", { host: "search.example.com", postReads: true }, publicWeb()],
  tools: router({
    statements: router({
      list: query(
        { description: "A client's statements.", input: z.object({ clientId: z.string() }), output: z.array(Statement) },
        async (ctx, input) =>
          // FIX 1: the row's type is named; without it a column is `unknown` and the output refuses it
          (await ctx.sql.exec<z.infer<typeof Statement>>("select * from statements where client_id = $1", input.clientId)).rows,
      ),
      collect: mutation(
        // FIX 2: the output is declared, because a page reads the answer
        { description: "Fetch a client's statement now.", input: z.object({ clientId: z.string() }), output: z.object({ id: z.string(), started: z.boolean() }) },
        async (ctx, input) => {
          if (ctx.caller.person?.level !== "edit") throw new AppError("not_an_editor", "Only editors start a collection.");
          return ctx.durable.collect.start(input, { key: `collect:${input.clientId}`, title: "Collecting", link: `/clients/${input.clientId}` });
        },
      ),
      count: query(
        { description: "How many statements a client has.", input: z.object({ clientId: z.string(), month: z.string().optional() }), output: z.object({ count: z.number() }) },
        async (ctx, input) => ({ count: (await ctx.tools.statements.list({ clientId: input.clientId })).filter((s) => !input.month || s.month === input.month).length }),
      ),
    }),
  }),
  durable: {
    collect: durable(
      { input: z.object({ clientId: z.string() }), atOnce: { total: 3, per: (input) => input.clientId }, moves: false, cleanup: async (ctx, input) => { await ctx.needs.portal.deleteProfile(input.clientId); } },
      async (step, input) => {
        const got = await step.do("download", { retries: { limit: 3, delay: "1 minute", backoff: "exponential" }, timeout: "10 minutes" }, async (ctx) => {
          const fields = await ctx.accounts.portal.get(input.clientId);
          const visit = await ctx.needs.portal.open({ profile: input.clientId, account: ["portal", input.clientId] });
          await visit.goto("https://portal.example.com/login");
          await visit.fill("#user", fields.user);
          await visit.fillSecret("#password", "password");
          await visit.click({ role: "button", name: "Enter" });
          return visit.download("a.statement");
        });
        await step.sleep("let it settle", "30 seconds");
        const asked = await step.do("ask the analyst", (ctx) => ctx.needs.analyst.assign({ brief: "Check this statement.", files: [got.file], answer: z.object({ ok: z.boolean() }) }));
        const outcome = await step.waitFor(asked, { timeout: "2 days" });
        if (outcome?.status !== "answered") return;
        await step.waitFor("payment", { timeout: "7 days" });
        await step.do("tell", async (ctx) => {
          await ctx.needs.results.post({ text: outcome.answer.ok ? "Statement filed." : "Statement refused.", link: `/clients/${input.clientId}` });
          await ctx.notifications.raise({ key: `statement:${input.clientId}`, to: "audience", title: "Statement filed", line: "Client 7, November", link: "/", waits: false });
          await ctx.execution.describe({ title: "Filed" });
        });
      },
    ),
  },
  schedules: {
    nightly: schedule({ cron: "0 3 * * *", timezone: "America/Sao_Paulo" }, async (ctx, firing) => {
      // FIX 3: the same as FIX 1, for a column that goes on into an input
      const { rows } = await ctx.sql.exec<{ id: string }>("select id from clients where active");
      await ctx.durable.collect.startMany(rows.map((c) => ({ input: { clientId: c.id }, key: `${firing.slot}:${c.id}` })));
    }),
  },
  webhooks: {
    meta: webhook({
      methods: ["GET", "POST"],
      signature: hmac({ header: "X-Hub-Signature-256", prefix: "sha256=", secret: "meta.appSecret" }),
      deliveryId: { header: "X-Delivery" }, maxBody: "1 MiB",
      respond: { GET: async (_ctx, call) => ({ status: 200, body: call.query["hub.challenge"] }) },
      handle: async (ctx, call) => { await ctx.durable.collect.send({ key: "collect:7" }, "payment", call.json()); },
    }),
  },
  listeners: {
    whatsapp: listener({ keyed: true }, async (ctx, run) => {
      const socket = await ctx.openSocket("wss://web.example.com/ws", { headers: {}, protocols: [] });
      // FIX 4: what another call sends is `unknown`, so it is read before it is used
      run.onMessage(async (message) => { socket.send(z.object({ text: z.string() }).parse(message).text); return { sent: true }; });
      run.status("Connected");
      await ctx.accounts.whatsapp.needsReconnect(run.key, "logged out");
      run.stop("logged out");
    }),
  },
  on: {
    message: async (ctx, message) => { if (message.change !== "deleted") await ctx.needs.results.reply(message.id, { text: "Noted." }); },
    takenBack: async (_ctx, _what) => {},
  },
});
