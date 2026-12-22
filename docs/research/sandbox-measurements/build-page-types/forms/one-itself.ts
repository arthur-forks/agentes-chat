// Form 1, with ctx.tools and ctx.needs read from the app's own type instead of a written file: a circle.
import { type Tool, type ToolCalls, defineApp, need, query, router, z } from "@agenteschat/app";
const app = defineApp({
  name: "x", description: "x", language: "en",
  needs: { analyst: need.agent({ label: "x" }) },
  tools: router({
    list: query({ description: "x", input: z.object({ id: z.string() }), output: z.array(z.string()) }, async (_ctx, input) => [input.id]),
    first: query({ description: "x", input: z.object({ id: z.string() }), output: z.string() }, async (ctx, input) => (await ctx.tools.list({ id: input.id }))[0]!.nope),
  }),
});
export default app;
declare module "@agenteschat/app" { interface DeclaredTools extends ToolCalls<(typeof app)["tools"]> {} }
export type { Tool };
