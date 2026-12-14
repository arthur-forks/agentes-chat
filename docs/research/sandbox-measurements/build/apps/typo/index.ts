import { z } from "zod";
import { defineApp, query } from "@agenteschat/app";
export default defineApp({
  name: "Typo",
  tools: { count: query({ input: z.object({ limit: z.number() }), run: (ctx, input) => ctx.db.all("select 1 limit ?1", [input.limt]) }) },
});
