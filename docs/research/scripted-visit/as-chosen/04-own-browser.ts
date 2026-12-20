// biome-ignore-all lint/suspicious/noExplicitAny: throwaway trial code that reads answers of no fixed shape
// Throwaway: a certificate Visit's own browser. Not product code. From nothing to the first page that says who the
// certificate is, step by step; what its end removes and what an end that goes wrong leaves; and the runner's own
// browser manager at its idle limit with a person watching.
import { readFileSync } from "node:fs";
import { sealSecret } from "../../../../packages/adapters/src/secret-box";
import {
  boot,
  CERTS,
  helperProcess,
  homeOf,
  mb,
  median,
  ms,
  now,
  row,
  scope,
  section,
  sh,
  treeMemory,
  userOf,
  visit,
} from "./lib";

const b = await boot();
const app = scope("a0000001-0000-4000-8000-000000000001", "app-ledger", "Ledger app");
await b.call(app, { op: "list", path: "." });
const u = userOf(String(app.id));
const home = homeOf(u);
const tmp = `/run/agentes-runner-tmp/${u.uid}/tmp`;
const PORTAL = "https://portal.test:8443";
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
async function store(v: V, folder: string, pfx = "client-a") {
  const key = await v.ask<{ keyId: string; publicKey: string }>("key", { id: String(app.id) });
  const aad = `trial-visit-certificate|${key.keyId}|${app.id}|${PORTAL}`;
  const box = await sealSecret(key.publicKey, readFileSync(`${CERTS}/${pfx}.pfx`).toString("base64"), aad);
  return v.ask<any>("store", { home: folder, id: String(app.id), keyId: key.keyId, box, aad, password: "trial" });
}
const chromes = () => sh(["sh", "-c", `pgrep -u ${u.user} -f /opt/google/chrome/chrome | wc -l`]).out;

section("1. From nothing to the first page, ten Visits one after another");
{
  const N = 10;
  const steps: Record<string, number[]> = { helper: [], store: [], chrome: [], page: [], read: [], all: [], end: [] };
  const plain: number[] = [];
  let wrong = 0;
  for (let i = 1; i <= N; i++) {
    const folder = `/tmp/visit-${i}`;
    const t0 = now();
    const v = await visit(u, `v${i}`);
    const t1 = now();
    await store(v, folder);
    const t2 = now();
    const started = await v.ask<any>("start", {
      profile: `${home}/profiles/acct-north`,
      port: "fixed",
      env: { HOME: folder, TMPDIR: folder },
      prefs: rule,
    });
    const t3 = now();
    const opened = await v.ab(["open", `${PORTAL}/who?tag=v${i}`], 20_000);
    const t4 = now();
    const said = (await v.ab(["get", "text", "#cert"])).data?.text;
    const t5 = now();
    if (!started.ok || !opened.ok || said !== "Client A") wrong++;
    const ended = now();
    await v.ask("stop", { remove: [folder] });
    steps.end?.push(now() - ended);
    await v.end();
    steps.helper?.push(t1 - t0);
    steps.store?.push(t2 - t1);
    steps.chrome?.push(t3 - t2);
    steps.page?.push(t4 - t3);
    steps.read?.push(t5 - t4);
    steps.all?.push(t5 - t1);
  }
  const line = (name: string, what: string) =>
    row(
      what,
      `median ${ms(median(steps[name] ?? []))}`,
      `fastest ${ms(Math.min(...(steps[name] ?? [])))}`,
      `slowest ${ms(Math.max(...(steps[name] ?? [])))}`,
      name === "all" ? `first of the ten ${ms(steps.all?.[0] ?? 0)}` : "",
    );
  line("store", "the folder, the one-use key, the sealed file opened and put in the store");
  line("chrome", "the rule written, Chrome started on the profile, its DevTools socket open");
  line("page", "the address opened: the handshake with the certificate, the page loaded");
  line("read", "one read of the page");
  line("all", "all of it, from the folder to the read");
  line("end", "the end: the browser closed, the folder removed");
  row("Visits that did not say Client A", wrong);
  // The same without a certificate: a new Chrome on the profile, a page that asks for none.
  for (let i = 1; i <= 5; i++) {
    const v = await visit(u, `p${i}`);
    const t0 = now();
    await v.ask<any>("start", { profile: `${home}/profiles/acct-north`, port: "fixed" });
    await v.ab(["open", "https://files.test/who"], 20_000);
    await v.ab(["get", "text", "#cert"]);
    plain.push(now() - t0);
    await v.ask("stop");
    await v.end();
  }
  row("the same without a certificate (a new Chrome, a page that asks for none)", `median ${ms(median(plain))}`);
  // And in a browser that is already up, as an agent's is between commands.
  const v = await visit(u, "warm");
  await store(v, "/tmp/visit-warm");
  await v.ask<any>("start", {
    profile: `${home}/profiles/acct-north`,
    port: "fixed",
    env: { HOME: "/tmp/visit-warm", TMPDIR: "/tmp/visit-warm" },
    prefs: rule,
  });
  await v.ab(["open", `${PORTAL}/who?tag=warm`], 20_000);
  const again: number[] = [];
  for (let i = 0; i < 5; i++) {
    const t0 = now();
    await v.ab(["open", `${PORTAL}/who?tag=warm${i}`], 20_000);
    await v.ab(["get", "text", "#cert"]);
    again.push(now() - t0);
  }
  row(
    "a page and a read in a browser kept from the Step before",
    `median ${ms(median(again))}`,
    `its Chrome meanwhile: ${mb(treeMemory((await v.ask<any>("who")).chrome).pss)} in ${treeMemory((await v.ask<any>("who")).chrome).processes} processes`,
  );

  section("2. The end");
  row(
    "before",
    `Chrome processes of ${u.user}: ${chromes()}`,
    `the folder: ${sh(["sh", "-c", `ls -A ${tmp}/visit-warm | tr '\\n' ' '`]).out}`,
    `${sh(["sh", "-c", `du -sb ${tmp}/visit-warm | cut -f1`]).out} bytes`,
  );
  const t0 = now();
  const stopped = await v.ask<any>("stop", { remove: ["/tmp/visit-warm"] });
  row(
    "the browser closed and the folder removed",
    ms(now() - t0),
    `(Chrome ${ms(stopped.stopMs)}, the folder ${ms(stopped.removeMs)})`,
  );
  await v.end();
  row(
    "after",
    `Chrome processes of ${u.user}: ${chromes()}`,
    `in its /tmp: ${sh(["sh", "-c", `ls -A ${tmp} | tr '\\n' ' '`]).out || "nothing"}`,
    `key files anywhere it can write: ${sh(["sh", "-c", `find ${home} ${tmp} /var/lib/agentes-runner-agents/${u.user} -name key4.db 2>/dev/null | tr '\\n' ' '`]).out || "none"}`,
  );
  row(
    "what stays in the profile",
    `${sh(["sh", "-c", `du -sb ${home}/profiles/acct-north | cut -f1`]).out} bytes`,
    "(cookies, history, the rule: it is the profile the person keeps)",
  );
  row(
    "  the rule in its settings file after the end",
    JSON.stringify(
      JSON.parse(readFileSync(`${home}/profiles/acct-north/Default/Preferences`, "utf8")).profile?.content_settings
        ?.exceptions?.auto_select_certificate ?? null,
    ).slice(0, 200),
  );
}

section("3. An end that goes wrong: the process that started the browser is killed");
{
  const v = await visit(u, "killed");
  await store(v, "/tmp/visit-killed");
  await v.ask<any>("start", {
    profile: `${home}/profiles/acct-north`,
    port: "fixed",
    env: { HOME: "/tmp/visit-killed", TMPDIR: "/tmp/visit-killed" },
    prefs: rule,
  });
  await v.ab(["open", `${PORTAL}/who?tag=killed`], 20_000);
  const who = await v.ask<any>("who");
  // The helper itself (not the launcher around it), as a worker that is killed or runs out of memory.
  sh(["kill", "-9", String(who.pid)]);
  await Bun.sleep(1500);
  row(
    "its starter killed",
    `Chrome processes of ${u.user} still up: ${chromes()}`,
    `the folder with the key: ${sh(["sh", "-c", `ls -A ${tmp}/visit-killed 2>&1 | tr '\\n' ' '`]).out}`,
  );
  // What takes both away: the user's slice stopped (root's, as when the runner stops), and its /tmp emptied.
  const t0 = now();
  sh(["systemctl", "stop", `agents-${u.uid}.slice`]);
  row(
    "root stops the user's slice",
    ms(now() - t0),
    `Chrome processes: ${chromes()}`,
    `the folder: ${sh(["sh", "-c", `ls -A ${tmp}/visit-killed 2>&1 | tr '\\n' ' '`]).out || "gone"}`,
  );
  const t1 = now();
  sh(["sh", "-c", `rm -rf ${tmp}/visit-killed`]);
  row(
    "root removes the folder",
    ms(now() - t1),
    "(nothing of the runner's removes it by itself: its /tmp lasts until the computer restarts)",
  );
  await v.end().catch(() => undefined);
  // The runner restarted: what it does with what is left.
  await store(await visit(u, "left"), "/tmp/visit-left").catch(() => undefined);
  sh(["systemctl", "restart", "agentes-runner"]);
  await Bun.sleep(4000);
  for (let i = 0; i < 100; i++) {
    const r = await b.call(app, { op: "list", path: "." }, 5000).then(
      () => true,
      () => false,
    );
    if (r) break;
    await Bun.sleep(300);
  }
  row(
    "a folder with a key left in its /tmp, after the runner restarts",
    sh(["sh", "-c", `ls -A ${tmp} 2>&1 | tr '\\n' ' '`]).out || "gone",
  );
}

section("4. The runner's own browser manager at its idle limit");
{
  const workerHome = `/var/lib/agentes-runner-agents/${u.user}`;
  const m = helperProcess(u, "manager", { home: `${home}/trial-manager`, workspace: home });
  await m.next(30_000);
  const ask = <T = any>(what: string, more: Record<string, unknown> = {}, timeoutMs = 120_000) =>
    m.ask<T & { ok: boolean; error?: string }>({ do: what, agent: app, ...more }, timeoutMs);
  row(
    "its idle limit",
    `${(await ask<any>("limits")).idleMs / 60_000} minutes (the same for every browser; the sweep runs once a minute)`,
    `worker home ${workerHome}`,
  );
  const opened = await ask<any>("act", { command: "open", args: ["https://files.test/form"], timeoutSeconds: 60 });
  row(
    "a page opened through it",
    opened.success === true ? `yes (${ms(opened.took)})` : JSON.stringify(opened).slice(0, 300),
  );
  const at = async (label: string) => row(label, await ask<any>("state"));
  await at("just after");
  await ask("forward", { minutes: 14 });
  row("14 minutes later, the sweep", await ask<any>("sweep"));
  await ask("forward", { minutes: 2 });
  row("16 minutes after the last command, nobody watching, the sweep", await ask<any>("sweep"));

  const again = await ask<any>("act", { command: "open", args: ["https://files.test/form"], timeoutSeconds: 60 });
  row(
    "the next command after that",
    again.success === true ? `a new Chrome, the page opened (${ms(again.took)})` : JSON.stringify(again).slice(0, 300),
  );
  const watching = await ask<any>("stream", { mode: "watch" });
  row("a person starts watching", watching.ok ? watching : watching.error);
  await ask("forward", { minutes: 16 });
  row("16 minutes with no input from anyone, the person still watching, the sweep", await ask<any>("sweep"));
  await ask("forward", { minutes: 60 * 8 });
  row("8 hours more, still watching, the sweep", await ask<any>("sweep"));
  row("frames the manager sent meanwhile", (await ask<any>("frames")).frames);
  // The rule the decision asks for, as the runner could apply it: counted from the last input, a watcher or not.
  const t0 = now();
  const stopped = await ask<any>("stop");
  row(
    "closed by its limit all the same (`stop`), while watched",
    stopped.ok ? `${JSON.stringify({ stopped: stopped.stopped })} in ${ms(now() - t0)}` : stopped.error,
    await ask<any>("state"),
    (await ask<any>("frames")).frames,
  );
  const after = await tried(() => ask<any>("stream", { mode: "watch" }));
  row("what the watcher's next request is told", (after as any).error ?? after, (after as any).code ?? "");

  // What counts as use: a command, a person's watching, a person's own command.
  const one = await ask<any>("act", { command: "open", args: ["https://files.test/form"], timeoutSeconds: 60 });
  await ask("forward", { minutes: 10 });
  const before = (await ask<any>("state")).idleFor;
  await ask<any>("act", { command: "get", args: ["url"], timeoutSeconds: 30 });
  const afterCommand = (await ask<any>("state")).idleFor;
  await ask("forward", { minutes: 10 });
  await ask<any>("stream", { mode: "watch" });
  const afterWatch = (await ask<any>("state")).idleFor;
  await ask("forward", { minutes: 10 });
  await ask<any>("act", { command: "get", args: ["url"], timeoutSeconds: 30, person: true });
  const afterPerson = (await ask<any>("state")).idleFor;
  row("seconds idle", {
    opened: one.success,
    "after 10 minutes": before,
    "after a command": afterCommand,
    "10 minutes on, after a person starts watching": afterWatch,
    "10 minutes on, after a person's own command": afterPerson,
  });
  await ask("stop");
  row("the manager's log", (await ask<any>("logs")).logs.slice(-6));
  await m.end();
}
async function tried<T>(run: () => Promise<T>) {
  try {
    return await run();
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}
await b.close();
console.log("\ndone");
process.exit(0);
