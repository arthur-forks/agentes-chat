import { account, certificate, declare, need, secret, secrets, z } from "@agenteschat/app/builder";
import { known } from "./parts";
const base = declare({
  name: "x", description: "x", language: "en",
  needs: { analyst: need.agent({ label: "x" }) },
  // onChange has to leave the account: it would need the listeners, which are declared after it
  accounts: { portal: account({ scope: "app", many: true, hosts: [], auth: secrets({ password: secret(), cert: certificate() }) }) },
});
const heard = base.withListeners({ line: base.listener({ keyed: true }, async (ctx, run) => { /* listener→accounts */ known(ctx.accounts.portal.get(run.key)); }) });
const lasting = heard.withDurable({ collect: heard.durable({ input: z.object({ id: z.string() }) }, async (step, input) => { await step.do("a", async (ctx) => { /* step→needs */ known(ctx.needs.analyst.assign({ brief: input.id, answer: z.object({ ok: z.boolean() }) })); }); }) });
export default lasting.withTools({
  list: lasting.query({ description: "x", input: z.object({ id: z.string() }), output: z.array(z.string()) }, async (ctx, input) => { /* tool→accounts */ known(ctx.accounts.portal.get(input.id)); return []; }),
  save: lasting.mutation({ description: "x", input: z.object({ id: z.string() }) }, async (ctx, input) => { /* tool→durable */ known(ctx.durable.collect.start(input, { key: "k" })); /* tool→tools */ known(ctx.tools.list({ id: "1" })); /* tool→needs */ known(ctx.needs.analyst.assign); }),
});
