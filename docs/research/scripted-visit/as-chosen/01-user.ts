// biome-ignore-all lint/suspicious/noExplicitAny: throwaway trial code that reads answers of no fixed shape
// Throwaway: an app's own OS user, made by root as an agent's is. Not product code.
// What making it costs, its profiles as folders in its home, whether another OS user gets in, two at once, removal.
import { existsSync, statSync } from "node:fs";
import { agentSlice, agentTmp } from "../../../../apps/server/runner/service";
import {
  asUser,
  boot,
  homeOf,
  mb,
  memoryOfUser,
  ms,
  now,
  portsOf,
  row,
  scope,
  section,
  sh,
  treeMemory,
  tried,
  userOf,
  users,
  visit,
} from "./lib";

const b = await boot();
const APPS = [1, 2, 3, 4, 5].map((n) =>
  scope(`a000000${n}-0000-4000-8000-00000000000${n}`, `app-ledger-${n}`, `Ledger app ${n}`),
);
const [app, other] = APPS as [(typeof APPS)[0], (typeof APPS)[0]];

section("1. Making the user: the first request for an id nobody on this computer has seen");
for (const a of APPS) {
  const since = Date.now();
  let t = now();
  const first = await tried(() => b.call(a, { op: "list", path: "." }));
  const firstMs = now() - t;
  t = now();
  await b.call(a, { op: "list", path: "." });
  const secondMs = now() - t;
  const u = userOf(String(a.id));
  // The journal's own times for this user's lines: when useradd wrote it, when its worker said its first line.
  const log = sh(["journalctl", "--utc", "-o", "short-iso-precise", "--no-pager", "-n", "400"])
    .out.split("\n")
    .filter((l) => l.includes(u.user));
  const at = (re: RegExp) => {
    const line = log.find(
      (l) => re.test(l) && Date.parse((l.split(" ")[0] as string).replace(/([+-]\d\d)(\d\d)$/, "$1:$2")) >= since - 50,
    );
    return line ? Date.parse((line.split(" ")[0] as string).replace(/([+-]\d\d)(\d\d)$/, "$1:$2")) - since : Number.NaN;
  };
  row(
    u.user,
    `uid ${u.uid}`,
    `first request ${ms(firstMs)}`,
    `the next ${ms(secondMs)}`,
    `in the first: useradd wrote the user at ${ms(at(/new user: name=/))}, the worker's first line at ${ms(at(/worker of agent/))}, its hello at ${ms(at(/connected as ag-/))}`,
    (first as any).failed ?? "ok",
  );
}
const u = userOf(String(app.id));
const o = userOf(String(other.id));
row("what root made for it", {
  passwd: sh(["getent", "passwd", u.user]).out,
  home: `${homeOf(u)} ${sh(["stat", "-c", "%U %a", homeOf(u)]).out}`,
  groups: sh(["id", u.user]).out,
  subuid: sh(["grep", u.user, "/etc/subuid"]).out,
  cronDeny: sh(["grep", "-c", u.user, "/etc/cron.deny"]).out,
  slice: sh(["systemctl", "is-active", agentSlice(u.uid)]).out,
  bindPolicy: sh(["systemctl", "show", agentSlice(u.uid), "-p", "SocketBindAllow", "-p", "SocketBindDeny"]).out.replace(
    /\n/g,
    " ",
  ),
  workerHome: sh(["stat", "-c", "%n %U %a", `/var/lib/agentes-runner-agents/${u.user}`]).out,
  tmp: `${agentTmp(u.uid)} ${existsSync(agentTmp(u.uid)) ? sh(["stat", "-f", "-c", "%T", agentTmp(u.uid)]).out : "not there yet"}`,
});
row("its idle worker", memoryOfUser(u.user).processes, "process(es)", mb(memoryOfUser(u.user).pss));
row("the list root keeps (agents.json)", users());

section("2. Its profiles as folders in its home: each opens");
const home = homeOf(u);
const v1 = await visit(u, "one");
for (const key of ["acct-north", "acct-south", "acct-east"]) {
  const started = await v1.ask("start", { profile: `${home}/profiles/${key}`, port: "fixed" });
  const opened = await v1.ab(["open", `https://files.test/form?who=${key}`]);
  const title = await v1.ab(["get", "text", "#title"]);
  const stopped = await v1.ask("stop");
  row(
    key,
    started.ok ? `Chrome up in ${ms(started.took)} on port ${(started as any).port}` : started.error,
    `first page ${opened.ok ? ms(opened.ms) : opened.error}`,
    title.data?.text,
    `closed in ${ms(stopped.took)}`,
    `on disk ${sh(["du", "-sh", `${home}/profiles/${key}`]).out.split("\t")[0]}`,
  );
}
row(
  "the folders",
  sh(["sh", "-c", `stat -c '%n %U %a' ${home}/profiles ${home}/profiles/*`]).out.replace(/\n/g, " ; "),
);

section("3. Closed to every other OS user");
{
  const started = await v1.ask("start", { profile: `${home}/profiles/acct-north`, port: "fixed" });
  await v1.ab(["open", "https://files.test/form"]);
  const port = (started as any).port as number;
  const pid = (started as any).pid as number;
  const as = (cmd: string) => {
    const r = asUser(o, ["/bin/sh", "-c", cmd]);
    return `exit ${r.code}: ${(r.out || r.err).slice(0, 160)}`;
  };
  row(`${o.user} lists ${u.user}'s home`, as(`ls ${home}`));
  row(`${o.user} lists a profile`, as(`ls ${home}/profiles/acct-north`));
  row(`${o.user} reads the cookies file`, as(`cat ${home}/profiles/acct-north/Default/Cookies > /dev/null`));
  row(
    `${o.user} reads the profile through the running Chrome's /proc`,
    as(`ls /proc/${pid}/root/${home}/profiles 2>&1; ls /proc/${pid}/cwd 2>&1 | head -2`),
  );
  row(`${o.user} reads that Chrome's environment`, as(`cat /proc/${pid}/environ > /dev/null`));
  row(`${o.user} sees that Chrome's command line (ps)`, as(`ps -o args= -p ${pid} | cut -c1-80`));
  row(
    `${o.user} asks its DevTools port ${port}`,
    as(`curl -s -m 3 -o /dev/null -w '%{http_code} in %{time_total}s' http://127.0.0.1:${port}/json/version`),
  );
  row(
    `${u.user} itself asks its DevTools port`,
    (() => {
      const r = asUser(u, [
        "/bin/sh",
        "-c",
        `curl -s -m 3 -o /dev/null -w '%{http_code} in %{time_total}s' http://127.0.0.1:${port}/json/version`,
      ]);
      return `exit ${r.code}: ${r.out}`;
    })(),
  );
  row("root lists the profile", sh(["sh", "-c", `ls ${home}/profiles/acct-north | head -4 | tr '\\n' ' '`]).out);

  section("4. Two of its profiles at once");
  const one = treeMemory(pid);
  const v2 = await visit(u, "two");
  // The runner's way in system mode: the user's one fixed debugging port.
  const second = await v2.ask("start", { profile: `${home}/profiles/acct-south`, port: "fixed" });
  row(
    "a second Chrome on the user's fixed port, the runner's way",
    second.ok ? `it answers on port ${(second as any).port}, pid ${(second as any).pid}` : `refused: ${second.error}`,
  );
  if (second.ok) {
    const where = await v2.ab(["get", "url"]);
    const alive = sh(["sh", "-c", `kill -0 ${(second as any).pid} 2>&1 && echo alive || echo gone`]).out;
    row(
      "  what answers there",
      `the page ${where.data?.url ?? where.error}`,
      `the second Chrome's own process is ${alive}`,
      `Chromes of ${u.user} running: ${sh(["sh", "-c", `pgrep -u ${u.user} -f -- '--user-data-dir' | xargs -r ps -o args= -p | grep -c -- '--type=' ; pgrep -u ${u.user} -fc -- '--remote-debugging-port'`]).out.replace(/\n/g, " renderer-or-helper lines, ")}`,
    );
    await v2.ask("stop");
  }
  // Inside the band, a port that is not its own: the bind policy.
  const stolen = await v2.ask("start", { profile: `${home}/profiles/acct-south`, port: portsOf(o).cdp });
  row(
    `on ${o.user}'s port ${portsOf(o).cdp}`,
    stolen.ok ? `started: pid ${(stolen as any).pid}` : `refused: ${stolen.error?.slice(0, 200)}`,
  );
  if (stolen.ok) await v2.ask("stop");
  // A port Chrome picks itself (0): outside the band.
  const free = await v2.ask("start", { profile: `${home}/profiles/acct-south`, port: "free" });
  row(
    "on a port Chrome picks (0)",
    free.ok ? `up in ${ms(free.took)} on port ${(free as any).port}` : `refused: ${free.error}`,
  );
  if (free.ok) {
    const p2 = (free as any).port as number;
    await v2.ab(["open", "https://files.test/form?who=south"]);
    await v1.ab(["fill", "#name", "North"]);
    await v2.ab(["fill", "#name", "South"]);
    row(
      "each its own page",
      (await v1.ab(["get", "value", "#name"])).data?.value,
      (await v2.ab(["get", "value", "#name"])).data?.value,
    );
    row(
      `${o.user} asks the picked port ${p2}`,
      as(`curl -s -m 3 -o /dev/null -w '%{http_code} in %{time_total}s' http://127.0.0.1:${p2}/json/version`),
    );
    const two = treeMemory((free as any).pid);
    row(
      "memory, shared pages counted once",
      `the first ${one.processes} processes ${mb(treeMemory(pid).pss)}`,
      `the second ${two.processes} processes ${mb(two.pss)}`,
      `all of ${u.user} ${mb(memoryOfUser(u.user).pss)}`,
    );
  }
  await v2.ask("stop");
  await v2.end();
  await v1.ask("stop");
}
await v1.end();

section("5. Removing the user (the runner never does: by hand, as root)");
{
  const before = { home: sh(["du", "-sh", home]).out.split("\t")[0], users: users().length };
  let t = now();
  const stopped = sh(["systemctl", "stop", agentSlice(u.uid)]);
  const stopMs = now() - t;
  t = now();
  const removed = sh(["userdel", "--remove", u.user]);
  const delMs = now() - t;
  row("stop its slice (its worker and everything it runs)", `exit ${stopped.code}`, ms(stopMs));
  row(
    "userdel --remove",
    `exit ${removed.code} ${removed.err.slice(0, 120)}`,
    ms(delMs),
    `its home held ${before.home}`,
  );
  row("what is left", {
    home: existsSync(home),
    passwd: sh(["getent", "passwd", u.user]).out || "gone",
    agentsJson: users().some((x) => x.user === u.user) ? `still listed with uid ${u.uid}` : "gone",
    subuid: sh(["grep", "-c", u.user, "/etc/subuid"]).out,
    cronDeny: sh(["grep", "-c", u.user, "/etc/cron.deny"]).out,
    workerHome: existsSync(`/var/lib/agentes-runner-agents/${u.user}`)
      ? `there, owned by uid ${statSync(`/var/lib/agentes-runner-agents/${u.user}`).uid}`
      : "gone",
    tmp: existsSync(agentTmp(u.uid)) ? "there" : "gone",
    sliceUnit: sh(["systemctl", "is-active", agentSlice(u.uid)]).out,
    sharedGroup: sh(["getent", "group", "agentes-shared"]).out,
  });
  t = now();
  const again = await tried(() => b.call(app, { op: "list", path: "." }));
  row("the next request for the same id, the runner still running", (again as any).failed ?? "answers", ms(now() - t));
  // The running runner remembers the user it made. Started again, it reads the computer's users anew.
  sh(["systemctl", "restart", "agentes-runner"]);
  let after: any = { failed: "not tried" };
  t = now();
  for (let i = 0; i < 150 && after.failed; i++) {
    after = await tried(() => b.call(app, { op: "list", path: "." }, 15_000));
    if (after.failed) await Bun.sleep(200);
  }
  row(
    "after the runner starts again",
    after.failed ?? "answers",
    `${ms(now() - t)} with the restart`,
    `uid ${users().find((x) => x.id === app.id)?.uid} (the same: a listed uid is never given to another)`,
    sh(["getent", "passwd", u.user]).out,
    `its old worker folder is its own again: ${sh(["stat", "-c", "%U", `/var/lib/agentes-runner-agents/${u.user}`]).out}`,
  );
}
await b.close();
console.log("\ndone");
process.exit(0);
