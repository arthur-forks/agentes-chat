// biome-ignore-all lint/suspicious/noExplicitAny: throwaway trial code that reads answers of no fixed shape
// Throwaway: the rule in a profile's own settings file that makes Chrome present a certificate. Not product code.
// That it holds to one address and one profile, what a pattern for a level of names covers, two hosts, and whether
// each Chrome the runner may drive takes it. Every case is a named profile under the app's OS user with the store
// in a folder of its own.
import { readFileSync } from "node:fs";
import { boot, homeOf, ms, row, scope, section, sh, siteAsked, userOf, visit } from "./lib";

const b = await boot();
const app = scope("a0000001-0000-4000-8000-000000000001", "app-ledger", "Ledger app");
await b.call(app, { op: "list", path: "." });
const u = userOf(String(app.id));
const home = homeOf(u);
type Rules = Record<string, unknown[]>;
const prefs = (rules: Rules) => ({
  profile: {
    content_settings: {
      exceptions: {
        auto_select_certificate: Object.fromEntries(
          Object.entries(rules).map(([pattern, filters]) => [
            pattern,
            { last_modified: "13400000000000000", setting: { filters } },
          ]),
        ),
      },
    },
  },
});
let n = 0;
/** A Visit's browser: a fresh store folder holding `certs`, a profile, the rules written before it starts. */
async function open(certs: string[], rules: Rules | null, profile = `rule-${++n}`, chrome?: string) {
  const v = await visit(u, `r${++n}`);
  const dir = `/tmp/store-${n}`;
  await v.ask("trust", { home: dir });
  for (const c of certs)
    await v.ask("sh", { cmd: ["pk12util", "-d", `sql:${dir}/.pki/nssdb`, "-i", `/certs/${c}.pfx`, "-W", "trial"] });
  const started = await v.ask<any>("start", {
    profile: `${home}/profiles/${profile}`,
    port: "free",
    env: { HOME: dir },
    ...(rules ? { prefs: prefs(rules) } : {}),
    ...(chrome ? { chrome } : {}),
  });
  /** Who the server at `url` saw, or that the page never loaded (Chrome waits for a choice nobody can make). */
  const who = async (url: string) => {
    await siteAsked(true);
    const opened = await v.ab(["open", `${url}/who`], 6000);
    const seen = await siteAsked();
    const shook = seen.shakes.map((s) => s.cert ?? "none").join(", ") || "no handshake finished";
    if (!opened.ok) return `never loaded (6 s); the server: ${shook}`;
    return `${(await v.ab(["get", "text", "#cert"])).data?.text} (${ms(opened.ms)})`;
  };
  const end = async () => {
    await v.ask("stop", { remove: [dir] });
    await v.end();
  };
  return { v, who, end, started, dir, profile: `${home}/profiles/${profile}` };
}
const PORTAL = "https://portal.test:8443";
const OTHER = "https://other.test:9443";

section("1. One address, one profile (the store holds Client A)");
{
  const one = await open(["client-a"], { [`${PORTAL},*`]: [{}] }, "held");
  row("the rule's address", PORTAL, await one.who(PORTAL));
  row("another address on the same profile (it asks too)", OTHER, await one.who(OTHER));
  row("the same host on another port", "https://portal.test:9443", await one.who("https://portal.test:9443"));
  row("a name under it", "https://a.portal.test:8443", await one.who("https://a.portal.test:8443"));
  row(
    "what Chrome kept of the rule in the file after running",
    JSON.stringify(
      JSON.parse(readFileSync(`${one.profile}/Default/Preferences`, "utf8")).profile?.content_settings?.exceptions
        ?.auto_select_certificate ?? "nothing",
    ),
  );
  await one.end();
  const bare = await open(["client-a"], null, "bare");
  row("the same address on another profile, same certificate in its store, no rule", PORTAL, await bare.who(PORTAL));
  await bare.end();
  const none = await open([], { [`${PORTAL},*`]: [{}] }, "empty-store");
  row("the rule with an empty store", PORTAL, await none.who(PORTAL));
  await none.end();
  const empty = await open(["client-a"], { [`${PORTAL},*`]: [] }, "empty-filter");
  row("the rule with an empty list of filters ([] and not [{}])", PORTAL, await empty.who(PORTAL));
  await empty.end();
}

section("2. A pattern for names under one (https://[*.]portal.test:8443)");
{
  const wide = await open(["client-a"], { "https://[*.]portal.test:8443,*": [{}] }, "wide");
  for (const url of [
    PORTAL,
    "https://a.portal.test:8443",
    "https://b.a.portal.test:8443",
    "https://second.test:8443",
    OTHER,
  ])
    row(url, await wide.who(url));
  await wide.end();
  const anyPort = await open(["client-a"], { "https://portal.test,*": [{}] }, "no-port");
  row(
    "a pattern with no port (https://portal.test)",
    `${PORTAL}: ${await anyPort.who(PORTAL)}`,
    `https://portal.test:9443: ${await anyPort.who("https://portal.test:9443")}`,
  );
  await anyPort.end();
  const all = await open(["client-a"], { "*,*": [{}] }, "star");
  row("the pattern * (every address)", `${PORTAL}: ${await all.who(PORTAL)}`, `${OTHER}: ${await all.who(OTHER)}`);
  await all.end();
}

section("3. Two hosts, two certificates in one store");
{
  const two = await open(
    ["client-a", "client-c"],
    {
      [`${PORTAL},*`]: [{ ISSUER: { CN: "Trial Authority" } }],
      [`${OTHER},*`]: [{ ISSUER: { CN: "Second Authority" } }],
    },
    "two-hosts",
  );
  row(
    "each host its own, chosen by who issued it",
    `${PORTAL}: ${await two.who(PORTAL)}`,
    `${OTHER}: ${await two.who(OTHER)}`,
  );
  await two.end();
  const bySubject = await open(
    ["client-a", "client-b"],
    { [`${PORTAL},*`]: [{ SUBJECT: { CN: "Client B" } }], [`${OTHER},*`]: [{ SUBJECT: { O: "Made Up Accounting" } }] },
    "by-subject",
  );
  row(
    "two from the same authority, chosen by subject",
    `${PORTAL}: ${await bySubject.who(PORTAL)}`,
    `${OTHER}: ${await bySubject.who(OTHER)}`,
  );
  await bySubject.end();
  const loose = await open(["client-a", "client-b"], { [`${PORTAL},*`]: [{}] }, "loose");
  const picks: string[] = [];
  for (let i = 0; i < 3; i++) picks.push(await loose.who(PORTAL));
  row("two that both match a filter that names nothing", picks.join(" ; "));
  await loose.end();
  const wrong = await open(["client-a"], { [`${PORTAL},*`]: [{ ISSUER: { CN: "Second Authority" } }] }, "no-match");
  row("a filter no certificate in the store matches", await wrong.who(PORTAL));
  await wrong.end();
}

section("4. Each Chrome the runner may drive");
const CHROMES: [string, string][] = [
  ["Google Chrome stable (what system mode installs and upgrades every 6 hours)", "/opt/google/chrome/chrome"],
  ["Google Chrome beta (the next version)", "/opt/google/chrome-beta/chrome"],
  ["Google Chrome dev (the one after)", "/opt/google/chrome-unstable/chrome"],
  ["Chrome for Testing, the runner's pin outside system mode", "/opt/chrome-for-testing/chrome-linux64/chrome"],
  ["Debian's Chromium (what Linux on ARM drives; here its x86-64 build)", "/usr/bin/chromium"],
];
for (const [label, exe] of CHROMES) {
  const version = sh([exe, "--version"]).out;
  const c = await open(["client-a"], { [`${PORTAL},*`]: [{}] }, undefined, exe);
  if (!c.started.ok) {
    row(label, version, `did not start: ${c.started.error}`);
    await c.end();
    continue;
  }
  row(
    label,
    version,
    `the rule's address: ${await c.who(PORTAL)}`,
    `another address: ${await c.who(OTHER)}`,
    `kept in the file: ${JSON.parse(readFileSync(`${c.profile}/Default/Preferences`, "utf8")).profile?.content_settings?.exceptions?.auto_select_certificate ? "yes" : "no"}`,
  );
  await c.end();
}
await b.close();
console.log("\ndone");
process.exit(0);
