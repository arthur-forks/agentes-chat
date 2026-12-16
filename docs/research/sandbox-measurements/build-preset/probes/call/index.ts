// One real use of googleapis, start to end: a key file's sign-in (a token request signed here with RSA), then Drive
// calls that list two pages, download a file as a stream, meet an error and upload. The library is not told about
// the stand-in: it calls Google's own addresses, and the sandbox's outbound sends every call to the stand-in.
import { google } from "googleapis";
import http from "node:http";
const lines: string[] = [];
const t = async (name: string, f: () => unknown) => { try { lines.push(`${name}: ${await f()}`); } catch (e: any) { lines.push(`${name}: THREW ${e?.name} ${e?.code ?? ""} ${String(e?.message).slice(0, 200)}`); } };
export default { async fetch() {
  lines.length = 0;
  const key = (await (await fetch("http://stand-in.example/key")).json()) as { client_email: string; private_key: string };
  const auth = new google.auth.JWT({ email: key.client_email, key: key.private_key, scopes: ["https://www.googleapis.com/auth/drive"] });
  const drive = google.drive({ version: "v3", auth });
  let next: string | undefined;
  await t("list, first page", async () => { const r = await drive.files.list({ q: "'made-up-folder' in parents", pageSize: 2, fields: "nextPageToken, files(id, name, mimeType)" }); next = r.data.nextPageToken ?? undefined; return typeof r.data === "object" ? `status ${r.status}, ${(r.data.files ?? []).map((f) => f.name).join(" | ")}, more: ${!!next}` : `status ${r.status}, but the answer came back as a ${typeof r.data}, not read as JSON; headers the library saw: ${[...((r.headers as any)?.keys?.() ?? [])].length}`; });
  await t("list, second page", async () => { const r = await drive.files.list({ pageSize: 2, pageToken: next }); return `status ${r.status}, ${(r.data.files ?? []).map((f) => f.name).join(" | ")}, more: ${!!r.data.nextPageToken}`; });
  await t("download as a stream", async () => { const r = await drive.files.get({ fileId: "f2", alt: "media" }, { responseType: "stream" }); let bytes = 0, chunks = 0; for await (const c of r.data as AsyncIterable<Uint8Array>) { bytes += c.length; chunks++; } return `status ${r.status}, ${bytes} bytes in ${chunks > 1 ? "several chunks" : "one chunk"}`; });
  await t("a file that is not there", async () => { try { await drive.files.get({ fileId: "missing" }); return "no error"; } catch (e: any) { return `error ${e.constructor?.name}, status ${e.status ?? e.code}, "${e.message}"`; } });
  await t("upload", async () => { const r = await drive.files.create({ requestBody: { name: "made-up.txt" }, media: { mimeType: "text/plain", body: "made-up file body, ".repeat(50) }, fields: "id, name" }); return `status ${r.status}, id ${r.data.id}, name ${r.data.name}`; });
  await t("node:http, an answer's headers", () => new Promise((done) => http.get("http://stand-in.example/health", (res) => { res.resume(); done(`headers has ${Object.keys(res.headers).length} names, rawHeaders has ${res.rawHeaders.length / 2}`); })));
  await t("what the stand-in saw", async () => "\n  " + ((await (await fetch("http://stand-in.example/seen")).json()) as string[]).join("\n  "));
  return new Response(lines.join("\n") + "\n");
} };
