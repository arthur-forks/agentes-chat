// Throwaway: the delay per command of a fifty-command script, one at a time and in batches, and a profile's start
// and size. Not product code.
import { randomUUID } from "node:crypto";
import { PROFILES_SYSTEM_MODE } from "../runner/handlers";
import { boot, duBytes, mb, median, MODE, ms, now, row, section, SITE, tried } from "./lib";

const b = await boot();
row("mode", MODE);
type Cmd = { kind: string; command: string; args: string[] };
/** Ten commands a round, five rounds: open, fill, fill, select, check, click, wait, and three reads. */
const script = (): Cmd[] =>
  Array.from({ length: 5 }, (_, round) => [
    { kind: "open", command: "open", args: [`${SITE}/form?round=${round}`] },
    { kind: "fill", command: "fill", args: ["#name", `Client ${round}`] },
    { kind: "fill", command: "fill", args: ["#tax", `00.000.00${round}/0001-00`] },
    { kind: "select", command: "select", args: ["#kind", "b"] },
    { kind: "check", command: "check", args: ["#agree"] },
    { kind: "click", command: "click", args: ["#save"] },
    { kind: "wait", command: "wait", args: ["#late"] },
    { kind: "read", command: "get", args: ["text", "#out"] },
    { kind: "read", command: "get", args: ["attr", `li.row:nth-child(${round + 1})`, "data-state"] },
    { kind: "read", command: "get", args: ["count", "li.row"] },
  ]).flat();

section("1. Fifty commands sent one at a time, each a request of its own from the server");
await b.act("open", [`${SITE}/form`]); // the browser is up before the clock starts
for (let pass = 1; pass <= 3; pass++) {
  const kinds = new Map<string, number[]>();
  let failed = 0;
  const t0 = now();
  for (const c of script()) {
    const t1 = now();
    const r = await b.act(c.command, c.args);
    if (!r.success) failed++;
    kinds.set(c.kind, [...(kinds.get(c.kind) ?? []), now() - t1]);
  }
  const total = now() - t0;
  row(`pass ${pass}`, `the Visit ${ms(total)}`, `a command ${ms(total / 50)}`, `failed ${failed}`);
  if (pass === 3) for (const [kind, times] of kinds) row(`  ${kind}`, `${times.length} of them`, `median ${ms(median(times))}`, `slowest ${ms(Math.max(...times))}`);
}

section("2. The same fifty as batches (a batch takes at most 40 commands)");
for (const sizes of [[40, 10], [10, 10, 10, 10, 10], [25, 25]]) {
  const all = script();
  let at = 0;
  let failed = 0;
  const t0 = now();
  for (const size of sizes) {
    const part = all.slice(at, at + size);
    at += size;
    const r = await b.batch(part.map(({ command, args }) => ({ command, args })));
    failed += r.answers.filter((a) => !a.success).length + (part.length - r.answers.length);
  }
  const total = now() - t0;
  row(`batches of ${sizes.join(" + ")}`, `the Visit ${ms(total)}`, `a command ${ms(total / 50)}`, `failed or not run ${failed}`);
}
row("a batch of 41", await tried(() => b.batch(Array.from({ length: 41 }, () => ({ command: "get", args: ["url"] })))).then((r: any) => r.failed ?? `${r.answers.length} answers`));

section("3. A request that does nothing in the page: the path's own delay (100 of each)");
{
  const times: number[] = [];
  for (let i = 0; i < 100; i++) {
    const t0 = now();
    await b.act("get", ["url"]);
    times.push(now() - t0);
  }
  row("get url through the server", `median ${ms(median(times))}`, `99th ${ms([...times].sort((x, y) => x - y)[98] ?? 0)}`);
  const list: number[] = [];
  for (let i = 0; i < 100; i++) {
    const t0 = now();
    await b.call({ op: "list", path: "." });
    list.push(now() - t0);
  }
  row("a request the runner answers itself (list a folder): the socket's share", `median ${ms(median(list))}`);
}
await b.stop();

section("4. A profile's start: fresh against kept (single mode; in system mode the runner refuses a profile)");
const fresh: number[] = [];
const kept: number[] = [];
let sizeFresh = 0;
let sizeUsed = 0;
let lastFolder = "";
if (MODE === "system") row("a named profile in system mode: the runner refuses it before it reaches a worker", PROFILES_SYSTEM_MODE);
for (let i = 0; i < (MODE === "system" ? 0 : 3); i++) {
  const profile = { id: randomUUID() };
  const folder = b.manager.profileFolder(profile.id);
  let t0 = now();
  const first: any = await tried(() => b.act("open", [`${SITE}/form`], { profile }));
  if (first.failed) {
    row("a named profile", `FAILED: ${first.failed}`);
    break;
  }
  fresh.push(now() - t0);
  if (i === 0) row("a fresh profile's first open", ms(fresh[0] ?? 0), "the runner's own count of it", first.setup);
  sizeFresh = duBytes(folder);
  for (const c of script()) await b.act(c.command, c.args, { profile });
  await b.stop({ profile });
  sizeUsed = duBytes(folder);
  t0 = now();
  const again = await b.act("open", [`${SITE}/form`], { profile });
  kept.push(now() - t0);
  if (i === 0) row("the kept profile's next open", ms(kept[0] ?? 0), "the runner's own count of it", (again as any).setup);
  await b.stop({ profile });
  lastFolder = folder;
  if (i < 2) await b.call({ op: "browser.profile.delete", profile });
}
if (fresh.length > 0) {
  row("first open of a fresh profile, three times", fresh.map(ms).join(", "));
  row("first open of a kept profile, three times", kept.map(ms).join(", "));
  row("a profile's folder after one page", mb(sizeFresh), "after the fifty-command script and a stop", mb(sizeUsed));
  row("where it is", lastFolder.replace(/[0-9a-f-]{36}/, "<id>"));
}

section("5. The agent's own browser, for comparison (its profile is kept in its folder)");
{
  let t0 = now();
  const first = await b.act("open", [`${SITE}/form`]);
  row("open after a stop (profile kept)", ms(now() - t0), (first as any).setup);
  await b.stop();
  t0 = now();
  await b.act("open", [`${SITE}/form`]);
  row("again", ms(now() - t0));
}
await b.close();
console.log("\ndone");
process.exit(0);
