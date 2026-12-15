// Throwaway: a file a page offers, brought from the computer to the server and removed there. Not product code.
import { existsSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { createUpload, getUpload } from "../../../packages/engine/src/uploads";
import { boot, MODE, ms, now, row, section, sh, SITE, tried } from "./lib";

const b = await boot();
row("mode", MODE);
// The files' page is opened at localhost: over plain HTTP at any other name Chrome holds a clicked download back
// (section 4), and the trial's own HTTPS pages only say who presented a certificate.
const LOCAL = "http://localhost:8080";
await b.act("open", [`${LOCAL}/files`]);
const agentDir = readdirSync(b.workspace).find((n) => n.startsWith("dev-") && n.endsWith(b.org.agentId.slice(0, 8))) ?? "";
const downloads = path.join(b.workspace, agentDir, "downloads");
row("where Chrome is told to save", downloads.replace(b.workspace, "<workspace>"));

section("1. The verbs");
row("download #f1 out.bin", await tried(() => b.act("download", ["#f1", "out.bin"])).then((r: any) => r.failed ?? r));
{
  const waiting = tried(() => b.act("wait", ["--download"], {}, 20));
  await Bun.sleep(200);
  const clicked = await b.act("find", ["first", "#f1", "click"]);
  const waited: any = await waiting;
  row("wait --download, with a click meanwhile", `the click: ${clicked.success ? "ok" : clicked.error}`, `the wait: ${waited.failed ?? JSON.stringify({ success: waited.success, error: waited.error, path: waited.data?.path, file: waited.data?.filename ?? waited.data?.suggestedFilename })}`.slice(0, 300));
  row("the downloads folder after it", existsSync(downloads) ? readdirSync(downloads) : "no folder");
  await Bun.sleep(3000);
  row("three seconds after the wait gave up", readdirSync(downloads), "as the computer lists it", await tried(() => b.call({ op: "list", path: "downloads" })));
  sh(["sh", "-c", `rm -rf ${downloads}/* ${downloads}/.??*`]);
}

/** Wait for `name` whole in the downloads folder, asking the computer through the server as the engine would. */
const arrived = async (name: string, bytes: number) => {
  for (let i = 0; i < 2400; i++) {
    const listed: any = await tried(() => b.call({ op: "list", path: "downloads" }));
    const entry = (listed.entries ?? []).find((e: any) => e.path === `downloads/${name}`);
    if (entry && Number(entry.size) === bytes) return true;
    await Bun.sleep(25);
  }
  return false;
};

section("2. Click, then the file from the computer to the server (the route a file takes today: the computer PUTs it)");
for (const size of [1, 20, 100]) {
  const name = `report-${size}mb.bin`;
  const bytes = size * 1024 * 1024;
  let t0 = now();
  const clicked = await b.act("find", ["first", `#f${size}`, "click"]);
  const ok = clicked.success && (await arrived(name, bytes));
  const chrome = now() - t0;
  if (!ok) {
    row(`${size} MB`, `did not arrive: ${clicked.error ?? "timed out"}`, existsSync(downloads) ? readdirSync(downloads) : "no folder");
    continue;
  }
  const rel = `downloads/${name}`; // a path is the agent's own folder's
  // The inline read (base64 in a frame of the socket).
  t0 = now();
  const inline: any = await tried(() => b.call({ op: "read", path: rel, maxBytes: 5 * 1024 * 1024 }));
  const inlineMs = now() - t0;
  // The push: the server opens an upload, the computer sends the bytes to it over HTTP with its own token.
  const upload = await createUpload(b.t.db, {
    orgId: b.org.orgId,
    agentId: b.org.agentId,
    channelId: b.org.channelId,
    computer: `machine:${b.machine.machineId}`,
    machineId: b.machine.machineId,
    path: rel,
  });
  t0 = now();
  const pushed: any = await tried(() =>
    b.call({ op: "push", path: rel, url: `${b.http}/api/machines/uploads/${upload.id}`, uploadId: upload.id, maxBytes: upload.maxBytes }, 300_000),
  );
  let state = await getUpload(b.t.db, upload.id);
  for (let i = 0; i < 200 && state && (state.status === "pending" || state.status === "storing") && !pushed.failed; i++) {
    await Bun.sleep(25);
    state = await getUpload(b.t.db, upload.id);
  }
  const pushMs = now() - t0;
  // What the wire itself takes: the same file streamed to a plain sink.
  t0 = now();
  const raw = sh(["curl", "-s", "-T", path.join(downloads, name), `${LOCAL}/sink`]);
  const rawMs = now() - t0;
  row(
    `${size} MB`,
    `Chrome saved it ${ms(chrome)} after the click`,
    `inline read: ${inline.failed ? `refused (${inline.failed})` : `${ms(inlineMs)}, ${inline.size} bytes`}`,
    `push: ${pushed.failed ? `refused (${pushed.failed})` : `${ms(pushMs)}, the upload is ${state?.status}`}`,
    `a plain streamed PUT of it: ${ms(rawMs)} ${raw.out}`,
  );
  // Removal: no file op removes; a command does, where the computer allows commands.
  t0 = now();
  const removed: any = await tried(() => b.call({ op: "exec", command: `rm -f ${JSON.stringify(path.join(downloads, name))}` }));
  row(`  removed with a shell command (no file op removes)`, removed.failed ?? `exit ${removed.exitCode ?? removed.code ?? JSON.stringify(removed).slice(0, 80)}`, ms(now() - t0), `still there: ${existsSync(path.join(downloads, name))}`);
}

section("3. Over plain HTTP at a name that is not local: Chrome holds a clicked download back");
{
  await b.act("open", [`${SITE}/files`]);
  for (const id of ["f1", "pdf", "csv", "xml", "zip"]) {
    await b.act("find", ["first", `#${id}`, "click"]);
    await Bun.sleep(1500);
  }
  row("five links clicked (.bin, .pdf, .csv, .xml, .zip), what the folder holds", readdirSync(downloads));
  await Bun.sleep(5000);
  row("five seconds later", readdirSync(downloads));
}

section("4. What is left on the computer");
row("the downloads folder", existsSync(downloads) ? readdirSync(downloads) : "no folder");
row("Chrome's own record of downloads in the profile (History)", (() => {
  const history = path.join(b.workspace, agentDir, ".agentes/browser/Default/History");
  if (!existsSync(history)) return "no History file";
  const found = sh(["sh", "-c", `strings ${JSON.stringify(history)} | grep -c "report-.*mb.bin"`]).out;
  return `${statSync(history).size} bytes, mentions of the files' names: ${found}`;
})());
await b.close();
console.log("\ndone");
process.exit(0);
