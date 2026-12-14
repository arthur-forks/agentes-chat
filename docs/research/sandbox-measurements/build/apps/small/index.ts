import { z } from "zod";
import { account, defineApp, mutation, query, schedule } from "@agenteschat/app";

const Note = z.object({ id: z.string(), title: z.string().min(1).max(200), body: z.string(), tags: z.array(z.string()).default([]), pinned: z.boolean().optional() });
export type Note = z.infer<typeof Note>;

export default defineApp({
  name: "Notes",
  description: "Short notes a team keeps and searches.",
  accounts: { tracker: account({ scope: "app", hosts: ["api.example.com"], auth: { kind: "secrets", fields: ["token"] } }) },
  tools: {
    list: query({
      description: "Lists notes, newest first.",
      input: z.object({ tag: z.string().optional(), limit: z.number().int().min(1).max(100).default(20) }),
      run: (ctx, input) => ctx.db.all<Note>("select * from notes where ?1 is null or tags like ?1 order by id desc limit ?2", [input.tag ?? null, input.limit]),
    }),
    save: mutation({
      description: "Saves a note.",
      input: Note,
      run: async (ctx, note) => (await ctx.db.run("insert into notes (id, title, body) values (?1, ?2, ?3)", [note.id, note.title, note.body])).changes,
    }),
    push: mutation({
      description: "Sends a note to the tracker.",
      input: z.object({ id: z.string() }),
      run: async (ctx, input) => (await ctx.accounts.tracker.fetch("https://api.example.com/notes", { method: "POST", body: JSON.stringify(input) })).status,
    }),
  },
  schedules: { tidy: schedule({ every: "1d", run: (ctx) => ctx.db.run("delete from notes where title = ''") }) },
});
