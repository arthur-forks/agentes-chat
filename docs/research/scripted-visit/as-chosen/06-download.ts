// biome-ignore-all lint/suspicious/noExplicitAny: throwaway trial code that reads answers of no fixed shape
// Throwaway: a download's answer from Chrome's own download events. Not product code. Five ways a page hands a file
// over, without and behind a certificate; the file sent on (the runner's route as written, and as a stream); its
// removal; and a file sent the other way into a page's upload field.
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { sealSecret } from "../../../../packages/adapters/src/secret-box";
import {
  asUser,
  BUN,
  boot,
  CERTS,
  HERE,
  homeOf,
  launch,
  mb,
  memoryOf,
  ms,
  now,
  resetPeak,
  row,
  scope,
  section,
  sh,
  siteAsked,
  userOf,
  visit,
} from "./lib";

const b = await boot();
const app = scope("a0000001-0000-4000-8000-000000000001", "app-ledger", "Ledger app");
await b.call(app, { op: "list", path: "." });
const u = userOf(String(app.id));
const home = homeOf(u);
const folder = `${home}/app-ledger-a0000001`;
const PORTAL = "https://portal.test:8443";
const FILES = "https://files.test";
const rule = {
  profile: {
    content_settings: {
      exceptions: {
        auto_select_certificate: {
          [`${PORTAL},*`]: { last_modified: "13400000000000000", setting: { filters: [{}] } },
        },
      },
    },
  },
};
type V = Awaited<ReturnType<typeof visit>>;
type Event = { at: number; method: string; params: any };
async function store(v: V, dir: string) {
  const key = await v.ask<{ keyId: string; publicKey: string }>("key", { id: String(app.id) });
  const aad = `trial-visit-certificate|${key.keyId}|${app.id}|${PORTAL}`;
  const box = await sealSecret(key.publicKey, readFileSync(`${CERTS}/client-a.pfx`).toString("base64"), aad);
  return v.ask<any>("store", { home: dir, id: String(app.id), keyId: key.keyId, box, aad, password: "trial" });
}
const tabs = async (v: V) =>
  ((await v.ask<any>("cdp", { method: "Target.getTargets" })).result.targetInfos as any[])
    .filter((t) => t.type === "page")
    .map((t) => t.url);
/** Does something, then waits for the download it starts to end: what Chrome's events said of it. */
async function download(v: V, start: () => Promise<unknown>, waitMs = 120_000) {
  await v.ask("events");
  const before = await tabs(v);
  const t0 = now();
  const started = start();
  let begin: Event | undefined;
  let end: Event | undefined;
  const all: Event[] = [];
  while (now() - t0 < waitMs && !end) {
    await Bun.sleep(25);
    const got = ((await v.ask<any>("events", { match: "Browser.download" })).list ?? []) as Event[];
    all.push(...got);
    begin ??= all.find((e) => e.method === "Browser.downloadWillBegin");
    end = all.find((e) => e.method === "Browser.downloadProgress" && e.params.state !== "inProgress");
    if (!begin && now() - t0 > 6000) break;
  }
  const took = now() - t0;
  await Promise.race([started, Bun.sleep(3000)]);
  const after = await tabs(v);
  if (!begin) return { event: "none in 6 s", tabs: after };
  const file = end?.params.filePath as string | undefined;
  return {
    name: begin.params.suggestedFilename,
    from: String(begin.params.url).slice(0, 60),
    end: end?.params.state ?? "no end",
    size: end?.params.totalBytes,
    received: end?.params.receivedBytes,
    file: file ?? "not said",
    "on disk": file && existsSync(file) ? statSync(file).size : "?",
    "progress events": all.filter((e) => e.method === "Browser.downloadProgress").length,
    took: ms(took),
    ...(after.length !== before.length
      ? { "tabs before and after": `${before.length} and ${after.length} (${after.at(-1)})` }
      : {}),
    guid: begin.params.guid,
  };
}
const click = (v: V, selector: string) => () => v.ab(["click", selector], 30_000);

section("1. Chrome's download events, five ways, a page that asks for no certificate");
const downloads = `${folder}/visit-downloads`;
{
  const v = await visit(u, "plain");
  await v.ask<any>("start", { profile: `${home}/profiles/acct-north`, port: "free", downloads });
  await v.ab(["open", `${FILES}/files`]);
  // As the runner starts Chrome today: the folder the profile's settings name, the site's own file names.
  const asToday = await v.ask<any>("cdp", {
    method: "Browser.setDownloadBehavior",
    params: { behavior: "default", eventsEnabled: true },
  });
  row("events asked for, the rest as the runner starts Chrome today", asToday.ok ? "ok" : asToday.error);
  row("  a link", await download(v, click(v, "#link")));
  row("  the same link again", await download(v, click(v, "#link")));
  // A folder for this Visit, each file named by the id Chrome gives the download.
  const named = await v.ask<any>("cdp", {
    method: "Browser.setDownloadBehavior",
    params: { behavior: "allowAndName", downloadPath: downloads, eventsEnabled: true },
  });
  row("a folder for the Visit, files named by the download's id", named.ok ? "ok" : named.error);
  row("  a link", await download(v, click(v, "#link")));
  row("  a form's post", await download(v, click(v, "#post-go")));
  row("  a script (a file made in the page)", await download(v, click(v, "#script")));
  row("  a new tab", await download(v, click(v, "#tab")));
  const inline = await download(v, click(v, "#pdf"));
  row("  a PDF shown in the page", inline, `the page now: ${(await v.ab(["get", "url"])).data?.url}`);
  // The same PDF asked for as a file by the runner's own script in the page: a link with `download`, clicked.
  const page = await v.ask<any>("page");
  row(
    "    the same PDF, by a link the runner's own script makes and clicks",
    await download(v, () =>
      v.ask("cdp", {
        method: "Runtime.evaluate",
        params: {
          expression:
            "(() => { const a = document.createElement('a'); a.href = location.href; a.download = ''; document.documentElement.append(a); a.click(); a.remove(); })()",
        },
        sessionId: page.sessionId,
      }),
    ),
  );
  await v.ab(["open", `${FILES}/files`]);
  row("  a PDF in a new tab", await download(v, click(v, "#pdf-tab")));
  row(
    "what the folder holds",
    sh(["sh", "-c", `ls -la ${downloads} | awk 'NR>1 {print $5, $9}' | grep -v ' \\.\\.\\?$' | tr '\\n' ';'`]).out,
  );
  await v.ask("stop");
  await v.end();

  const w = await visit(u, "pdf");
  await w.ask<any>("start", {
    profile: `${home}/profiles/acct-pdf`,
    port: "free",
    downloads,
    prefs: { plugins: { always_open_pdf_externally: true } },
  });
  await w.ab(["open", `${FILES}/files`]);
  await w.ask<any>("cdp", {
    method: "Browser.setDownloadBehavior",
    params: { behavior: "allowAndName", downloadPath: downloads, eventsEnabled: true },
  });
  row("with the profile set to save PDFs instead of showing them: the PDF link", await download(w, click(w, "#pdf")));
  await w.ask("stop");
  await w.end();
}

section("2. The same behind a certificate");
{
  const v = await visit(u, "cert");
  await store(v, "/tmp/visit-cert");
  await v.ask<any>("start", {
    profile: `${home}/profiles/acct-south`,
    port: "free",
    downloads,
    env: { HOME: "/tmp/visit-cert", TMPDIR: "/tmp/visit-cert" },
    prefs: rule,
  });
  await siteAsked(true);
  row("the page", (await v.ab(["open", `${PORTAL}/files`])).ok ? "opened" : "did not open");
  await v.ask<any>("cdp", {
    method: "Browser.setDownloadBehavior",
    params: { behavior: "allowAndName", downloadPath: downloads, eventsEnabled: true },
  });
  row("  a link", await download(v, click(v, "#link")));
  row("  a form's post", await download(v, click(v, "#post-go")));
  row("  a script (a file made in the page)", await download(v, click(v, "#script")));
  row("  a new tab", await download(v, click(v, "#tab")));
  const seen = await siteAsked();
  const fileRequests = seen.asked.filter((r) => r.path.startsWith("/file?"));
  row("who the site saw on the file's own requests", `${fileRequests.length} requests`, [
    ...new Set(fileRequests.map((r) => r.cert ?? "no certificate")),
  ]);
  await v.ask("stop", { remove: ["/tmp/visit-cert"] });
  await v.end();
}

section("3. 1 MB, 50 MB and 100 MB: the download, the file sent on, its removal");
{
  const v = await visit(u, "sizes");
  await v.ask<any>("start", { profile: `${home}/profiles/acct-north`, port: "free", downloads });
  await v.ab(["open", `${FILES}/files`]);
  await v.ask<any>("cdp", {
    method: "Browser.setDownloadBehavior",
    params: { behavior: "allowAndName", downloadPath: downloads, eventsEnabled: true },
  });
  const worker = Number(sh(["sh", "-c", `pgrep -u ${u.user} -f 'agentes-runner' | head -1`]).out);
  const root = b.runnerPid();
  row("the processes measured", {
    "the app user's worker": worker,
    "root's runner": root,
    "the server (this process, with its database in memory)": process.pid,
  });
  for (const size of [1, 50, 100]) {
    const got: any = await download(v, click(v, `#f${size}`), 180_000);
    row(`${size} MB: the download`, {
      name: got.name,
      size: got.size,
      end: got.end,
      took: got.took,
      "on disk": got["on disk"],
    });
    const file = got.file as string;
    const rel = `visit-downloads/${got.guid}`;
    // The route as written: `push`, the bytes to the server's upload address with the computer's token.
    for (const pid of [worker, root, process.pid]) resetPeak(pid);
    const before = { worker: memoryOf(worker).now, root: memoryOf(root).now, server: memoryOf(process.pid).now };
    const id = randomUUID();
    const t0 = now();
    const pushed = await b
      .call(
        app,
        {
          op: "push",
          path: rel,
          url: `${b.http}/api/machines/uploads/${id}`,
          uploadId: id,
          maxBytes: 200 * 1024 * 1024,
        },
        300_000,
      )
      .then(
        (r) => `sent: ${JSON.stringify(r).slice(0, 120)}`,
        (e) => `the server's answer: ${String(e.message ?? e).slice(0, 120)}`,
      );
    const took = now() - t0;
    const peak = { worker: memoryOf(worker).peak, root: memoryOf(root).peak, server: memoryOf(process.pid).peak };
    row(
      `${size} MB: the route as written (push)`,
      pushed,
      ms(took),
      `memory at its highest, over what each held before: the worker +${mb(peak.worker - before.worker)}, root's runner +${mb(peak.root - before.root)}, the server +${mb(peak.server - before.server)}`,
    );
    // As a stream: the file read as its owner, piece by piece through a pipe to a process of root's, one PUT.
    await siteAsked(true);
    const l = launch(u, ["/bin/cat", file]);
    const t1 = now();
    const streamed = sh(
      [BUN, `${HERE}/stream.ts`, "put", `${FILES}/sink?name=${got.name}`, JSON.stringify({ argv: l.argv, env: l.env })],
      { timeout: 300_000 },
    );
    const s = JSON.parse(streamed.out.split("\n").at(-1) || "{}");
    const sha = sh(["sha256sum", file]).out.split(" ")[0];
    row(
      `${size} MB: as a stream`,
      `${ms(now() - t1)} (the send itself ${ms(s.ms ?? 0)})`,
      `bytes ${s.bytes}`,
      `the sender's memory at its highest ${mb(s.peak ?? 0)} (the whole process)`,
      `the receiver's at its highest ${mb(s.answer?.peak ?? 0)}, ${mb(s.answer?.rss ?? 0)} when done`,
      `the same bytes arrived: ${s.answer?.sha256 === sha}`,
    );
    const t2 = now();
    const removed = asUser(u, ["/bin/rm", "-f", file]);
    row(
      `${size} MB: removed`,
      removed.code === 0 ? ms(now() - t2) : removed.err,
      "(with the launcher's own start; the removal itself is under a millisecond)",
      `still there: ${existsSync(file)}`,
    );
  }
  row(
    "what the profile still says of the files",
    sh([
      "sh",
      "-c",
      `grep -laE 'report-(1|50|100)mb' -r ${home}/profiles/acct-north 2>/dev/null | sed 's#.*/acct-north/##' | tr '\\n' ' '`,
    ]).out || "nothing",
    "(Chrome's own list of downloads: names, addresses and paths)",
  );
  row(
    "  its cache of pages after the three downloads",
    `${sh(["sh", "-c", `du -sb ${home}/profiles/acct-north/Default/Cache | cut -f1`]).out} bytes`,
    `the whole profile ${sh(["sh", "-c", `du -sb ${home}/profiles/acct-north | cut -f1`]).out} bytes`,
  );
  await v.ask("stop");
  await v.end();
}

section("4. The other way: a file from the app's files into a page's upload field");
{
  const v = await visit(u, "up");
  await v.ask<any>("start", { profile: `${home}/profiles/acct-north`, port: "free", downloads });
  await v.ab(["open", `${FILES}/files`]);
  for (const size of [1, 50, 100]) {
    const file = `${downloads}/to-send-${size}mb.bin`;
    const fetched = asUser(u, [BUN, `${HERE}/stream.ts`, "get", `${FILES}/file?mb=${size}&name=x`, file], {
      timeout: 300_000,
    });
    const f = JSON.parse(fetched.out.split("\n").at(-1) || "{}");
    const sha = sh(["sha256sum", file]).out.split(" ")[0];
    await v.ab(["open", `${FILES}/files`]);
    const t0 = now();
    const set = await v.ab(["upload", "#up", file], 120_000);
    let sent: any = null;
    for (let i = 0; i < 1200 && !sent; i++) {
      const text = (await v.ab(["get", "text", "#sent"])).data?.text;
      if (text) sent = JSON.parse(text);
      else await Bun.sleep(50);
    }
    row(
      `${size} MB`,
      `to the computer as a stream ${ms(f.ms ?? 0)} (memory at its highest ${mb(f.peak ?? 0)}, the whole process)`,
      `into the field ${set.ok ? ms(set.ms) : set.error}`,
      `the page sent it in ${sent?.ms} ms`,
      `from the field to the site's answer ${ms(now() - t0)}`,
      `the same bytes arrived: ${sent?.sha256 === sha} (${sent?.bytes})`,
    );
    asUser(u, ["/bin/rm", "-f", file]);
  }
  row(
    "a file outside the folder the Visit was given",
    (await v.ab(["upload", "#up", "/etc/hostname"], 30_000)).ok
      ? "taken: the command reads any file its OS user can read"
      : "refused",
  );
  await v.ask("stop");
  await v.end();
}
await b.close();
console.log("\ndone");
process.exit(0);
