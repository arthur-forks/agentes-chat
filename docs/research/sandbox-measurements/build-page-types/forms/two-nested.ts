// The two-argument form with its tools in a plain nested group instead of router(): what a group inside a group knows
import { defineApp, mutation, need, query, z } from "@agenteschat/app/two";
import { known } from "./parts";
export default defineApp({ name: "x", description: "x", language: "en", needs: { analyst: need.agent({ label: "x" }) }, accounts: {} }, {
  tools: { group: { list: query({ description: "x", input: z.object({ id: z.string() }), output: z.array(z.string()) }, async (ctx) => { known(ctx.needs.analyst.assign); return []; }),
    save: mutation({ description: "x", input: z.object({ id: z.string() }) }, async (ctx) => { known(ctx.tools.group.list({ id: "1" })); }) } },
});
