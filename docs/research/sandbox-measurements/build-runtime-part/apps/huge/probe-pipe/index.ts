// A download the way Google's own samples write it: the answer's data used as a Node stream.
import { google } from "googleapis";
import { PassThrough } from "node:stream";
import { answer, t } from "../../../probes/t";
export default { async fetch() {
  const auth = new google.auth.OAuth2(); auth.setCredentials({ access_token: "made-up-access-token" }); const drive = google.drive({ version: "v3", auth });
  const get = async () => (await drive.files.get({ fileId: "f2", alt: "media" }, { responseType: "stream" })).data as any;
  await t("download, data.on('data')", async () => { const d = await get(); return new Promise((ok, no) => { let n = 0; d.on("data", (c: Uint8Array) => { n += c.length; }).on("end", () => ok(`${n} bytes`)).on("error", no); }); });
  await t("download, data.pipe(…)", async () => { const p = (await get()).pipe(new PassThrough()); let n = 0; for await (const c of p) n += c.length; return `${n} bytes`; });
  await t("download, for await", async () => { let n = 0; for await (const c of await get()) n += c.length; return `${n} bytes`; });
  await (await fetch("http://stand-in.example/seen")).body?.cancel(); // so the next run does not read of these
  return answer();
} };
