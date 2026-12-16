import { z } from "zod";
import { google } from "googleapis";
import { account, defineApp, query } from "@agenteschat/app";

export default defineApp({
  name: "Drive",
  description: "Lists the files of a shared drive.",
  accounts: { drive: account({ scope: "person", hosts: ["*.googleapis.com"], auth: { kind: "secrets", fields: ["token"] } }) },
  tools: {
    list: query({
      description: "Lists files in a folder.",
      input: z.object({ folder: z.string(), limit: z.number().int().max(100).default(20) }),
      run: async (_ctx, input) => {
        const drive = google.drive({ version: "v3" });
        const page = await drive.files.list({ q: `'${input.folder}' in parents`, pageSize: input.limit, fields: "files(id, name, mimeType)" });
        return (page.data.files ?? []).map((f) => ({ id: f.id ?? "", name: f.name ?? "" }));
      },
    }),
  },
});
