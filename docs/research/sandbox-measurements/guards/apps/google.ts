import { google } from "googleapis";
import { serve } from "./work.js";
export default serve({
  // one page of a made-up drive, through the library, from the stand-in
  async drive(q: Record<string, string>) {
    const page = await google.drive({ version: "v3" }).files.list({ q: "'folder' in parents", pageSize: 100, fields: "files(id, name)", key: "made-up" } as never);
    const data = typeof page.data === "string" ? JSON.parse(page.data) : page.data; // the library hands the text over unparsed here, whatever the filter
    return "files " + (data as any).files.length + " id=" + q.id;
  },
});
