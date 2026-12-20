// biome-ignore-all lint/suspicious/noExplicitAny: throwaway trial code that reads answers of no fixed shape
// Throwaway: two at once. Not product code. Two Visits of two apps, each with its own certificate, and an agent's
// browser use through the runner as written, all on one computer at the same moment: what each sees of the others'
// pages, files and certificate, and what each costs in memory.
import { readFileSync } from "node:fs";
import { sealSecret } from "../../../../packages/adapters/src/secret-box";
import {
  asUser,
  boot,
  CERTS,
  homeOf,
  mb,
  memoryOf,
  memoryOfUser,
  ms,
  now,
  portsOf,
  row,
  scope,
  section,
  sh,
  siteAsked,
  treeMemory,
  trustStandIns,
  userOf,
  visit,
} from "./lib";

const b = await boot();
const appA = scope("a0000001-0000-4000-8000-000000000001", "app-ledger", "Ledger app");
const appB = scope("b0000002-0000-4000-8000-000000000002", "app-payroll", "Payroll app");
const agent = scope("c0000003-0000-4000-8000-000000000003", "dev", "Dev agent");
for (const s of [appA, appB, agent]) await b.call(s, { op: "list", path: "." });
const [ua, ub, ug] = [userOf(String(appA.id)), userOf(String(appB.id)), userOf(String(agent.id))];
trustStandIns(ug);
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
const total = () => Number(readFileSync("/sys/fs/cgroup/memory.current", "utf8"));
const users = { [ua.user]: "the first app", [ub.user]: "the second app", [ug.user]: "the agent" };
row(
  "the three OS users and their DevTools ports",
  Object.entries(users).map(([name, what]) => `${what}: ${name}`),
  [ua, ub, ug].map((u) => portsOf(u).cdp),
);
const idle = { all: total(), a: memoryOfUser(ua.user), b: memoryOfUser(ub.user), g: memoryOfUser(ug.user) };
row(
  "before any browser",
  `the computer ${mb(idle.all)} in use`,
  `each user's worker: ${mb(idle.a.pss)}, ${mb(idle.b.pss)}, ${mb(idle.g.pss)}`,
);

async function open(u: typeof ua, app: typeof appA, pfx: string, tag: string) {
  const t0 = now();
  const v = await visit(u, tag);
  const folder = `/tmp/visit-${tag}`;
  const key = await v.ask<{ keyId: string; publicKey: string }>("key", { id: String(app.id) });
  const aad = `trial-visit-certificate|${key.keyId}|${app.id}|${PORTAL}`;
  const box = await sealSecret(key.publicKey, readFileSync(`${CERTS}/${pfx}.pfx`).toString("base64"), aad);
  await v.ask<any>("store", { home: folder, id: String(app.id), keyId: key.keyId, box, aad, password: "trial" });
  const started = await v.ask<any>("start", {
    profile: `${homeOf(u)}/profiles/client-${tag}`,
    port: "fixed",
    downloads: `${homeOf(u)}/visit-downloads-${tag}`,
    env: { HOME: folder, TMPDIR: folder },
    prefs: rule,
  });
  const who = (await v.ab(["open", `${PORTAL}/who?tag=${tag}`], 20_000)).ok
    ? (await v.ab(["get", "text", "#cert"])).data?.text
    : "did not open";
  return { v, folder, started, who, took: now() - t0 };
}

section("1. All three at the same moment");
await siteAsked(true);
const t0 = now();
const [a, bb, g] = await Promise.all([
  open(ua, appA, "client-a", "a"),
  open(ub, appB, "client-b", "b"),
  (async () => {
    const t = now();
    const opened = await b.act(agent, "open", [`${PORTAL}/who?tag=agent`], {}, 60);
    const who = opened.success
      ? (await b.act(agent, "get", ["text", "#cert"])).data?.text
      : `did not open: ${opened.error}`;
    return { who, took: now() - t };
  })(),
]);
row("the first app's Visit", `the site saw: ${a.who}`, ms(a.took), `its Chrome on port ${a.started.port}`);
row("the second app's Visit", `the site saw: ${bb.who}`, ms(bb.took), `its Chrome on port ${bb.started.port}`);
row("the agent's browser (the runner as written, no certificate of its own)", `the site saw: ${g.who}`, ms(g.took));
row("all three up", ms(now() - t0));

section("2. Each signs in, downloads a file and keeps working while the others do");
{
  const sign = async (v: typeof a.v, name: string, downloads: string) => {
    await v.ab(["open", `${FILES}/signin?as=${name}`]);
    await v.ask<any>("cdp", {
      method: "Browser.setDownloadBehavior",
      params: { behavior: "allowAndName", downloadPath: downloads, eventsEnabled: true },
    });
  };
  await Promise.all([
    sign(a.v, "first-app", `${homeOf(ua)}/visit-downloads-a`),
    sign(bb.v, "second-app", `${homeOf(ub)}/visit-downloads-b`),
    b.act(agent, "open", [`${FILES}/signin?as=agent`], {}, 30),
  ]);
  const wrong: string[] = [];
  for (let round = 0; round < 10; round++) {
    const [x, y, z] = await Promise.all([
      a.v.ab(["open", `${PORTAL}/who?tag=a`]).then(() => a.v.ab(["get", "text", "#cert"])),
      bb.v.ab(["open", `${PORTAL}/who?tag=b`]).then(() => bb.v.ab(["get", "text", "#cert"])),
      b.act(agent, "open", [`${PORTAL}/who?tag=agent`], {}, 30).then(() => b.act(agent, "get", ["text", "#cert"])),
    ]);
    if (x.data?.text !== "Client A") wrong.push(`round ${round}: the first app saw ${x.data?.text}`);
    if (y.data?.text !== "Client B") wrong.push(`round ${round}: the second app saw ${y.data?.text}`);
    if (z.data?.text !== "no certificate") wrong.push(`round ${round}: the agent saw ${z.data?.text ?? z.error}`);
  }
  const seen = await siteAsked();
  const by = (tag: string) => [
    ...new Set(seen.asked.filter((r) => r.path === `/who?tag=${tag}`).map((r) => r.cert ?? "no certificate")),
  ];
  row(
    "ten rounds, all three reloading the certificate page together",
    `the site saw, by whose request: the first app ${JSON.stringify(by("a"))}, the second ${JSON.stringify(by("b"))}, the agent ${JSON.stringify(by("agent"))}`,
    wrong.length ? wrong : "nothing crossed",
  );
  const account = async (v: typeof a.v) => {
    await v.ab(["open", `${FILES}/account`]);
    return (await v.ab(["get", "text", "#account"])).data?.text;
  };
  await b.act(agent, "open", [`${FILES}/account`], {}, 30);
  row("who each is signed in as on the same site", {
    "the first app": await account(a.v),
    "the second app": await account(bb.v),
    "the agent": (await b.act(agent, "get", ["text", "#account"])).data?.text,
  });
  const tabs = async (v: typeof a.v) =>
    ((await v.ask<any>("cdp", { method: "Target.getTargets" })).result.targetInfos as any[])
      .filter((t) => t.type === "page")
      .map((t) => t.url);
  row("the pages each browser lists", {
    "the first app": await tabs(a.v),
    "the second app": await tabs(bb.v),
    "the agent": ((await b.act(agent, "tab", ["list"])).data?.tabs ?? []).map((t: any) => t.url),
  });
  for (const v of [a.v, bb.v]) {
    await v.ab(["open", `${FILES}/files`]);
    await v.ab(["click", "#link"]);
  }
  await Bun.sleep(1500);
}

section("3. What each can reach of the others'");
{
  const tryAs = (u: typeof ua, cmd: string) => {
    const r = asUser(u, ["/bin/sh", "-c", cmd]);
    return (r.out || r.err || `exit ${r.code}`).replace(/\n/g, " ; ").slice(0, 150);
  };
  const portB = portsOf(ub).cdp;
  const portG = portsOf(ug).cdp;
  const homeB = homeOf(ub);
  row(
    "the first app's user asks the second app's Chrome for its pages (DevTools)",
    tryAs(ua, `curl -s -m 3 -o /dev/null -w '%{http_code} exit:%{exitcode}' http://127.0.0.1:${portB}/json/list`),
  );
  row(
    "the first app's user asks the agent's Chrome",
    tryAs(ua, `curl -s -m 3 -o /dev/null -w '%{http_code} exit:%{exitcode}' http://127.0.0.1:${portG}/json/list`),
  );
  row(
    "the agent's user asks the first app's Chrome",
    tryAs(
      ug,
      `curl -s -m 3 -o /dev/null -w '%{http_code} exit:%{exitcode}' http://127.0.0.1:${portsOf(ua).cdp}/json/list`,
    ),
  );
  row(
    "each asks its own",
    `${tryAs(ua, `curl -s -m 3 -o /dev/null -w '%{http_code}' http://127.0.0.1:${portsOf(ua).cdp}/json/list`)}, ${tryAs(ub, `curl -s -m 3 -o /dev/null -w '%{http_code}' http://127.0.0.1:${portB}/json/list`)}`,
  );
  row("the first app's user reads the second app's profile", tryAs(ua, `ls ${homeB}/profiles/client-b`));
  row("  its downloaded file", tryAs(ua, `ls ${homeB}/visit-downloads-b`));
  row(
    "  its certificate's key, by the path the second app sees (/tmp/visit-b)",
    tryAs(ua, `cat /tmp/visit-b/.pki/nssdb/key4.db > /dev/null`),
  );
  row(
    "  the same, by where root sees it",
    tryAs(ua, `cat /run/agentes-runner-tmp/${ub.uid}/tmp/visit-b/.pki/nssdb/key4.db > /dev/null`),
  );
  row(
    "  the second app's Chrome through /proc (its files, its memory, its environment)",
    tryAs(
      ua,
      `p=$(pgrep -u ${ub.user} -f 'chrome.*remote-debugging-port' | head -1); ls /proc/$p/root/tmp 2>&1 | head -1; cat /proc/$p/environ 2>&1 | head -c 60; head -c 10 /proc/$p/mem 2>&1`,
    ),
  );
  row(
    "  what it does see: the other's command line in the process list",
    tryAs(ua, `ps -u ${ub.user} -o args= | grep -c -- --user-data-dir`),
    "(lines that name the other's profile folder)",
  );
  row(
    "the agent's user reads the first app's profile and key",
    tryAs(
      ug,
      `ls ${homeOf(ua)}/profiles/client-a; cat /run/agentes-runner-tmp/${ua.uid}/tmp/visit-a/.pki/nssdb/key4.db > /dev/null`,
    ),
  );
  row(
    "the downloads each has",
    `the first app: ${sh(["sh", "-c", `ls ${homeOf(ua)}/visit-downloads-a | wc -l`]).out} file, the second: ${sh(["sh", "-c", `ls ${homeB}/visit-downloads-b | wc -l`]).out} file`,
  );
}

section("4. What each costs in memory, all three open");
{
  const [pa, pb] = await Promise.all([a.v.ask<any>("who"), bb.v.ask<any>("who")]);
  const ca = treeMemory(pa.chrome);
  const cb = treeMemory(pb.chrome);
  const agentChrome = Number(sh(["sh", "-c", `pgrep -u ${ug.user} -f 'chrome.*remote-debugging-port' | head -1`]).out);
  const cg = treeMemory(agentChrome);
  const daemons = (user: string) =>
    sh(["pgrep", "-u", user, "-f", "agent-browser-"])
      .out.split("\n")
      .filter(Boolean)
      .reduce((sum, pid) => {
        try {
          return sum + Number(/^Pss:\s+(\d+) kB/m.exec(readFileSync(`/proc/${pid}/smaps_rollup`, "utf8"))?.[1] ?? 0);
        } catch {
          return sum;
        }
      }, 0);
  row(
    "the first app's Chrome, its page open",
    `${mb(ca.pss)} in ${ca.processes} processes`,
    `the command's own process for the session: ${(daemons(ua.user) / 1024).toFixed(1)} MB`,
  );
  row(
    "the second app's Chrome",
    `${mb(cb.pss)} in ${cb.processes} processes`,
    `the command's own process: ${(daemons(ub.user) / 1024).toFixed(1)} MB`,
  );
  row(
    "the agent's Chrome (the runner as written)",
    `${mb(cg.pss)} in ${cg.processes} processes`,
    `the command's own process: ${(daemons(ug.user) / 1024).toFixed(1)} MB`,
  );
  row(
    "everything of each OS user (its worker included; the trial's own helper too for the apps, about 40 MB that a real Visit would not have)",
    `${mb(memoryOfUser(ua.user).pss)}, ${mb(memoryOfUser(ub.user).pss)}, ${mb(memoryOfUser(ug.user).pss)}`,
  );
  row(
    "the computer",
    `${mb(total())} in use now, ${mb(total() - idle.all)} more than before any browser`,
    `root's runner ${mb(memoryOf(b.runnerPid()).now)}`,
  );
  row(
    "the key folders (in memory, not on disk)",
    `${sh(["sh", "-c", `du -sb /run/agentes-runner-tmp/${ua.uid}/tmp/visit-a | cut -f1`]).out} and ${sh(["sh", "-c", `du -sb /run/agentes-runner-tmp/${ub.uid}/tmp/visit-b | cut -f1`]).out} bytes`,
  );
}

section("5. One ends, the others go on");
{
  const t1 = now();
  await a.v.ask("stop", { remove: [a.folder] });
  await a.v.end();
  const still = (await bb.v.ab(["open", `${PORTAL}/who?tag=b`])).ok
    ? (await bb.v.ab(["get", "text", "#cert"])).data?.text
    : "did not open";
  const agentStill = (await b.act(agent, "open", [`${FILES}/account`], {}, 30)).success
    ? (await b.act(agent, "get", ["text", "#account"])).data?.text
    : "did not open";
  row(
    "the first app's Visit ended",
    ms(now() - t1),
    `the second app's still says ${still}`,
    `the agent's still says ${agentStill}`,
    `the computer ${mb(total())} in use`,
  );
  await bb.v.ask("stop", { remove: [bb.folder] });
  await bb.v.end();
  await b.call(agent, { op: "browser.stop" });
  await Bun.sleep(1000);
  row(
    "all three ended",
    `the computer ${mb(total())} in use`,
    `Chrome processes left: ${sh(["sh", "-c", "pgrep -f '[c]hrome.*remote-debugging-port' | wc -l"]).out}`,
  );
}
await b.close();
console.log("\ndone");
process.exit(0);
