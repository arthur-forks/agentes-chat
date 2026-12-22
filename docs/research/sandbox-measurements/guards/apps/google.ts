import { google } from "googleapis";
import { serve } from "./work.js";
export default serve({
  // one page of a made-up drive, through the library, from the stand-in
  async drive(q: Record<string, string>) {
    const page = await google.drive({ version: "v3" }).files.list({ q: "'folder' in parents", pageSize: 100, fields: "files(id, name)", key: "made-up" } as never);
    return "files " + (page as any).data.files.length + " id=" + q.id;
  },
});
