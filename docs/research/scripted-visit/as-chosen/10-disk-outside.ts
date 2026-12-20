// biome-ignore-all lint/suspicious/noExplicitAny: throwaway trial code that reads answers of no fixed shape
// Throwaway: what Chrome downloads into a new profile by itself, and which switch stops it. Not product code.
// The one probe that needs a way out of the internal network: Chrome fetches this from its maker's servers on its
// own, minutes after it starts. It opens no page (every Chrome here sits on a page made of a `data:` address, which reaches no site), signs in nowhere and
// sends nothing of ours. Run only with OUTSIDE=1.
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { asUser, BUN, boot, duBytes, HERE, homeOf, mb, now, row, scope, section, sh, userOf, visit } from "./lib";

const b = await boot();
const app = scope("a0000001-0000-4000-8000-000000000001", "app-ledger", "Ledger app");
await b.call(app, { op: "list", path: "." });
const u = userOf(String(app.id));
const home = homeOf(u);
const WAIT_S = Number(process.env.WAIT_S ?? 150);
const STORE = "optimization_guide_model_store";
const PAGE =
  "data:text/html,<h1>Made Up Accounting</h1><form><input name=user><input type=password name=p><button>Enter</button></form><p>A paragraph of plain words in English, long enough for a browser to take it for a page someone reads.</p>";
// Names for the agents' users: see dns.ts (a container's matter, not the runner's).
const names = spawn(BUN, [`${HERE}/dns.ts`], { stdio: "ignore", detached: true });
names.unref();
await Bun.sleep(500);
writeFileSync("/etc/resolv.conf", "nameserver 127.0.0.53\n");
row(
  "names looked up as the app's OS user",
  asUser(u, ["getent", "ahostsv4", "dl.google.com"]).out.split("\n")[0]
    ? "yes"
    : "NO: nothing below can be read as Chrome's choice",
);
row(
  "the computer's way out (its route to an outside address; nothing is sent to it)",
  sh(["sh", "-c", "ip route get 192.0.2.1 | head -1"]).out,
);

type Variant = { label: string; features?: string[]; args?: string[] };
async function watch(batch: Variant[], tag: string) {
  const started = await Promise.all(
    batch.map(async (variant, i) => {
      const profile = `${home}/profiles/new-${tag}${i}`;
      const v = await visit(u, `${tag}${i}`);
      const r = await v.ask<any>("start", {
        profile,
        port: "free",
        ...(variant.features ? { features: variant.features } : {}),
        ...(variant.args ? { args: variant.args } : {}),
      });
      // A page of its own making (no site): a heading, a form with a password field, a paragraph.
      await v.ab(["open", PAGE], 20_000);
      return { variant, profile, v, r, first: null as number | null, at: now() };
    }),
  );
  for (let s = 0; s < WAIT_S; s += 5) {
    await Bun.sleep(5000);
    for (const x of started)
      if (x.first === null && duBytes(`${x.profile}/${STORE}`) > 1024 * 1024)
        x.first = Math.round((now() - x.at) / 1000);
  }
  for (const x of started) {
    const store = duBytes(`${x.profile}/${STORE}`);
    row(
      x.variant.label,
      `the profile after ${WAIT_S} s on a page with no site: ${mb(duBytes(x.profile))}`,
      `of it ${STORE}: ${mb(store)}`,
      x.first === null ? "never past 1 MB" : `past 1 MB after ${x.first} s`,
      `Safe Browsing: ${mb(duBytes(`${x.profile}/Safe Browsing`))}`,
      x.r.ok ? "" : `did not start: ${x.r.error}`,
    );
  }
  return started;
}

section("1. A new profile left alone on a page with no site");
const first = await watch(
  [
    { label: "as the runner starts Chrome today" },
    {
      label: "with the model download off (--disable-features=OptimizationGuideModelDownloading)",
      features: ["OptimizationGuideModelDownloading"],
    },
    {
      label: "with Chrome's background requests off (--disable-background-networking)",
      args: ["--disable-background-networking"],
    },
  ],
  "a",
);
const base = first[0];
if (base) {
  section("2. What the downloaded folder holds");
  row(
    "its files, largest first",
    sh([
      "sh",
      "-c",
      `cd ${base.profile}/${STORE} 2>/dev/null && find . -type f -printf '%s %p\\n' | sort -rn | head -14 | awk '{printf "%s %.1f MB; ", $2, $1/1048576}'`,
    ]).out || "nothing",
  );
  row(
    "how many models",
    sh(["sh", "-c", `ls ${base.profile}/${STORE} 2>/dev/null | wc -l`]).out,
    "(one folder a model, named by the number Chrome gives its purpose)",
  );
  row(
    "the files of each",
    sh([
      "sh",
      "-c",
      `cd ${base.profile}/${STORE} 2>/dev/null && for d in *; do printf '%s (%s bytes): %s | ' "$d" "$(du -sb "$d" | cut -f1)" "$(find "$d" -type f -printf '%f ' | head -c 160)"; done`,
    ]).out || "nothing",
  );
  row(
    "the whole profile, largest first",
    sh([
      "sh",
      "-c",
      `cd ${base.profile} && du -b -d 2 . | sort -rn | sed -n '2,10p' | awk '{printf "%s %.1f MB; ", $2, $1/1048576}'`,
    ]).out,
  );
}
for (const x of first) {
  await x.v.ask("stop");
  await x.v.end();
}

section("3. Other switches");
const second = await watch(
  [
    {
      label: "with the model predictions off (--disable-features=OptimizationTargetPrediction)",
      features: ["OptimizationTargetPrediction"],
    },
    { label: "with the hints off (--disable-features=OptimizationHints)", features: ["OptimizationHints"] },
    {
      label: "with all three features off, and Chrome's background requests off",
      features: ["OptimizationGuideModelDownloading", "OptimizationTargetPrediction", "OptimizationHints"],
      args: ["--disable-background-networking"],
    },
  ],
  "b",
);
for (const x of second) {
  await x.v.ask("stop");
  await x.v.end();
}
const off = second[2];
if (off) {
  section("4. With the download off: the runner's own switches still there, a profile started again");
  const v = await visit(u, "again");
  const r = await v.ask<any>("start", {
    profile: off.profile,
    port: "free",
    features: ["OptimizationGuideModelDownloading", "OptimizationTargetPrediction", "OptimizationHints"],
    args: ["--disable-background-networking"],
  });
  row(
    "the one switch Chrome was started with",
    (r.args as string[] | undefined)?.find((a) => a.startsWith("--disable-features=")) ?? r.error,
  );
  await Bun.sleep(30_000);
  row(
    "the profile 30 s into its second start",
    mb(duBytes(off.profile)),
    `${STORE}: ${mb(duBytes(`${off.profile}/${STORE}`))}`,
  );
  await v.ask("stop");
  await v.end();
}
await b.close();
console.log("\ndone");
process.exit(0);
