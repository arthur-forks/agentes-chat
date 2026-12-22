import { account, certificate, defineApp, durable, listener, mutation, need, query, router, secret, secrets, z } from "@agenteschat/app/two-identity";
import { known } from "./parts";
export default defineApp({
  name: "x", description: "x", language: "en",
  needs: { analyst: need.agent({ label: "x" }) },
  // onChange has to leave the account: a handler in the first argument knows nothing yet
  accounts: { portal: account({ scope: "app", many: true, hosts: [], auth: secrets({ password: secret(), cert: certificate() }) }) },
}, {
  listeners: { line: listener({ keyed: true }, async (ctx, run) => { /* listener→accounts */ known(ctx.accounts.portal.get(run.key)); }) },
  durable: { collect: durable({ input: z.object({ id: z.string() }) }, async (step, input) => { await step.do("a", async (ctx) => { /* step→needs */ known(ctx.needs.analyst.assign({ brief: input.id, answer: z.object({ ok: z.boolean() }) })); }); }) },
  tools: router({
    list: query({ description: "x", input: z.object({ id: z.string() }), output: z.array(z.string()) }, async (ctx, input) => { /* tool→accounts */ known(ctx.accounts.portal.get(input.id)); return []; }),
    save: mutation({ description: "x", input: z.object({ id: z.string() }) }, async (ctx, input) => { /* tool→durable */ known(ctx.durable.collect.start(input, { key: "k" })); /* tool→tools */ known(ctx.tools.list({ id: "1" })); /* tool→needs */ known(ctx.needs.analyst.assign); }),
  }),
});
