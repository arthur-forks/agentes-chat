// Meant to fail: what the plain form says when one handler has one mistake, and when a tool lives in a module of its own
import { defineApp, need, z } from "@agenteschat/app/plain";
export const wrongNeed = defineApp({ name: "x", description: "x", language: "en", needs: { analyst: need.agent({ label: "x" }) },
  tools: { list: { kind: "read", description: "x", input: z.object({ id: z.string() }), output: z.array(z.string()), run: async (ctx) => { void ctx.needs.analist; return []; } } } });
export const wrongAnswer = defineApp({ name: "x", description: "x", language: "en",
  tools: { list: { kind: "read", description: "x", input: z.object({ id: z.string() }), output: z.array(z.string()), run: async () => [1] } } });
export const wrongOption = defineApp({ name: "x", description: "x", language: "en",
  tools: { list: { kind: "read", descripton: "x", input: z.object({ id: z.string() }), output: z.array(z.string()), run: async (_ctx, input) => [input.id] } } });
// a tool kept in its own file is an object like this one: nothing types its handler
export const list = { kind: "read" as const, description: "x", input: z.object({ id: z.string() }), run: async (ctx, input) => ctx.needs.analyst };
