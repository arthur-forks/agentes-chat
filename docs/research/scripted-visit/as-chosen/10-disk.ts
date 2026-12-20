// biome-ignore-all lint/suspicious/noExplicitAny: throwaway trial code that reads answers of no fixed shape
// Throwaway: what a kept profile costs on disk. Not product code. Its size after 1, 10 and 100 Visits to the same
// site, what the bytes are, and the profile used longest ago removed and signed in afresh. Everything here stays on
// the internal network, where Chrome's own background download can't happen: that one is `10-disk-outside.ts`.
import { existsSync, statSync } from "node:fs";
import { asUser, boot, duBytes, homeOf, kb, mb, median, ms, now, row, scope, section, sh, userOf, visit } from "./lib";

const b = await boot();
const app = scope("a0000001-0000-4000-8000-000000000001", "app-ledger", "Ledger app");
await b.call(app, { op: "list", path: "." });
const u = userOf(String(app.id));
const home = homeOf(u);
const SITE = "https://files.test";
const top = (dir: string, n = 6) =>
  sh([
    "sh",
    "-c",
    `cd ${dir} && du -b -d 2 . | sort -rn | sed -n '2,${n + 1}p' | awk '{printf "%s %.1f MB; ", $2, $1/1048576}'`,
  ]).out;
/** One Visit as a script would make it: a sign-in kept, a form filled and sent, a long list read, the browser ended. */
async function oneVisit(profile: string, name: string, more: Record<string, unknown> = {}) {
  const t0 = now();
  const v = await visit(u, name);
  await v.ask<any>("start", { profile, port: "free", ...more });
  const account = (await v.ab(["open", `${SITE}/account`])).ok
    ? (await v.ab(["get", "text", "#account"])).data?.text
    : "did not open";
  if (account === "signed out") await v.ab(["open", `${SITE}/signin?as=${name}`]);
  await v.ab(["open", `${SITE}/heavy?v=${name}`]);
  await v.ab(["open", `${SITE}/form?visit=${name}`]);
  await v.ab(["fill", "#name", "Made Up Bakery"]);
  await v.ab(["click", "#save"]);
  await v.ab(["open", `${SITE}/rows?n=500`]);
  await v.ab(["get", "count", "li.row"]);
  await v.ask("stop");
  await v.end();
  return { account, took: now() - t0 };
}

section("1. One profile after 1, 10 and 100 Visits to the same site");
{
  const profile = `${home}/profiles/acct-north`;
  const times: number[] = [];
  for (let i = 1; i <= 100; i++) {
    const r = await oneVisit(profile, `n${i}`);
    times.push(r.took);
    if (i === 1 || i === 10 || i === 100)
      row(
        `after ${i} Visit${i > 1 ? "s" : ""}`,
        mb(duBytes(profile)),
        `${sh(["sh", "-c", `find ${profile} -type f | wc -l`]).out} files`,
        `at the start of that one: ${r.account}`,
        top(profile),
      );
  }
  row(
    "a Visit, from its browser's start to its end",
    `median ${ms(median(times))}`,
    `the 100 took ${ms(times.reduce((a, c) => a + c, 0))}`,
  );
  row(
    "beside the profile, the folder the command keeps for the Visit",
    mb(duBytes(`${profile}.ab`)),
    `the downloads folder ${mb(duBytes(`${profile}.downloads`))}`,
  );
}

section("2. The same with the profile's caches kept small or off");
{
  for (const [label, args] of [
    ["a page cache capped at 10 MB (--disk-cache-size)", ["--disk-cache-size=10485760", "--media-cache-size=1048576"]],
    ["as the runner starts Chrome, for comparison (30 Visits)", []],
  ] as [string, string[]][]) {
    const profile = `${home}/profiles/acct-${args.length ? "capped" : "plain"}`;
    for (let i = 1; i <= 30; i++) await oneVisit(profile, `c${i}`, { args });
    row(label, `after 30 Visits ${mb(duBytes(profile))}`, top(profile, 4));
  }
}

section("3. A page that is heavy: what one Visit to it leaves");
{
  const profile = `${home}/profiles/acct-heavy`;
  const v = await visit(u, "heavy");
  await v.ask<any>("start", { profile, port: "free", downloads: `${home}/app-ledger-a0000001/visit-downloads` });
  await v.ab(["open", `${SITE}/rows?n=5000`]);
  // A large file fetched by the page itself (not a download): what the page cache keeps of it.
  await v.ab(["eval", `fetch("/file?mb=50&name=x").then((r) => r.arrayBuffer()).then((b) => b.byteLength)`], 120_000);
  await v.ask("stop");
  await v.end();
  row("a 5,000-row page and a 50 MB file the page read", mb(duBytes(profile)), top(profile, 4));
}

section("4. Several profiles of one app: the one used longest ago removed, then signed in afresh");
{
  const names = ["one", "two", "three", "four", "five"];
  const dir = (n: string) => `${home}/profiles/client-${n}`;
  for (const n of names) {
    await oneVisit(dir(n), n);
    await Bun.sleep(1100);
  }
  // Used again, out of order: two, then four.
  await oneVisit(dir("two"), "two");
  await Bun.sleep(1100);
  await oneVisit(dir("four"), "four");
  const used = ["one", "three", "five", "two", "four"];
  const t0 = now();
  const sizes = names.map((n) => ({ name: n, bytes: duBytes(dir(n)) }));
  const duMs = now() - t0;
  row(
    "the five profiles",
    sizes.map((s) => `${s.name} ${mb(s.bytes)}`).join(", "),
    `all of them ${mb(sizes.reduce((a, s) => a + s.bytes, 0))}`,
    `counting their bytes took ${ms(duMs)}`,
  );
  row("the order they were last used in, oldest first", used.join(", "));
  const byTime = (file: string) =>
    names
      .map((n) => ({ n, at: existsSync(`${dir(n)}/${file}`) ? statSync(`${dir(n)}/${file}`).mtimeMs : 0 }))
      .sort((a, c) => a.at - c.at)
      .map((x) => x.n)
      .join(", ");
  for (const file of ["", "Default/Preferences", "Default/History", "Local State", "Default/Network/Cookies"])
    row(
      `  the same order read off the disk: ${file || "the folder itself"}`,
      byTime(file),
      byTime(file) === used.join(", ") ? "right" : "WRONG",
    );
  const oldest = "one";
  const t1 = now();
  const removed = asUser(u, ["/bin/rm", "-rf", dir(oldest), `${dir(oldest)}.ab`, `${dir(oldest)}.downloads`]);
  row(
    `"${oldest}" removed (the cap is four)`,
    removed.code === 0 ? ms(now() - t1) : removed.err,
    `still there: ${existsSync(dir(oldest))}`,
  );
  const back = await oneVisit(dir(oldest), oldest);
  row(
    "the next Visit on that profile",
    `starts ${back.account}, signs in again`,
    ms(back.took),
    `the profile then ${mb(duBytes(dir(oldest)))}`,
  );
  const again = await oneVisit(dir(oldest), oldest);
  row("and the one after", `starts ${again.account}`, ms(again.took));
  const kept = await oneVisit(dir("two"), "two");
  row("a profile that was kept", `starts ${kept.account}`, ms(kept.took));
  // Removed while its browser is running: what the Visit then sees.
  const v = await visit(u, "live");
  await v.ask<any>("start", { profile: dir("three"), port: "free" });
  await v.ab(["open", `${SITE}/account`]);
  const rm = asUser(u, ["/bin/rm", "-rf", dir("three")]);
  const after = await v.ab(["open", `${SITE}/account`]);
  row(
    "a profile removed while its browser is open",
    `rm: ${rm.code === 0 ? "done" : rm.err.slice(0, 80)}`,
    `the browser's next page: ${after.ok ? (await v.ab(["get", "text", "#account"])).data?.text : after.error}`,
    `the folder afterwards: ${existsSync(dir("three")) ? `${kb(duBytes(dir("three")))} (Chrome wrote it again)` : "gone"}`,
  );
  await v.ask("stop");
  await v.end();
  row("  and after that browser ended", existsSync(dir("three")) ? `${kb(duBytes(dir("three")))} left behind` : "gone");
}
await b.close();
console.log("\ndone");
process.exit(0);
