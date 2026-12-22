import { certificate, defineApp, need, secret, secrets, z } from "@agenteschat/app/plain";
import { known } from "./parts";
// the handlers come first and what they use comes last: the order of the keys does not matter
export const app = defineApp({
  tools: {
    save: { kind: "change", description: "x", run: async (ctx, input) => { /* tool→durable */ known(ctx.durable.collect.start(input, { key: "k" })); /* tool→tools */ known(ctx.tools.list({ id: "1" })); /* tool→needs */ known(ctx.needs.analyst.assign); return { ok: true }; }, input: z.object({ id: z.string() }), output: z.object({ ok: z.boolean() }) },
    list: { kind: "read", description: "x", input: z.object({ id: z.string() }), output: z.array(z.string()), run: async (ctx, input) => { /* tool→accounts */ known(ctx.accounts.portal.get(input.id)); return []; } },
  },
  durable: { collect: { input: z.object({ id: z.string() }), body: async (step, input) => { await step.do("a", async (ctx) => { /* step→needs */ known(ctx.needs.analyst.assign({ brief: input.id, answer: z.object({ ok: z.boolean() }) })); }); } } },
  listeners: { line: { keyed: true, run: async (ctx, run) => { /* listener→accounts */ known(ctx.accounts.portal.get(run.key)); } } },
  accounts: { portal: { scope: "app", many: true, hosts: [], auth: secrets({ password: secret(), cert: certificate() }), onChange: async (ctx, { key }) => { /* onChange→listeners */ known(ctx.listeners.line.start(key)); } } },
  needs: { analyst: need.agent({ label: "x" }) },
  name: "x", description: "x", language: "en",
});
export default app;
