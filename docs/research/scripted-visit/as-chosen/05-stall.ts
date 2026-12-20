// biome-ignore-all lint/suspicious/noExplicitAny: throwaway trial code that reads answers of no fixed shape
// Throwaway: a page that asks for a certificate from an address outside the rule. Not product code. What the stall
// looks like to the runner's commands and on Chrome's own socket, whether the browser answers afterwards, and what a
// limit on the navigation would have to do.
import { readFileSync } from "node:fs";
import { sealSecret } from "../../../../packages/adapters/src/secret-box";
import { asUser, boot, brief, CERTS, homeOf, ms, now, row, scope, section, siteAsked, userOf, visit } from "./lib";

const b = await boot();
const app = scope("a0000001-0000-4000-8000-000000000001", "app-ledger", "Ledger app");
await b.call(app, { op: "list", path: "." });
const u = userOf(String(app.id));
const home = homeOf(u);
const PORTAL = "https://portal.test:8443";
const OUTSIDE = "https://other.test:9443";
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
async function store(v: V, folder: string) {
  const key = await v.ask<{ keyId: string; publicKey: string }>("key", { id: String(app.id) });
  const aad = `trial-visit-certificate|${key.keyId}|${app.id}|${PORTAL}`;
  const box = await sealSecret(key.publicKey, readFileSync(`${CERTS}/client-a.pfx`).toString("base64"), aad);
  return v.ask<any>("store", { home: folder, id: String(app.id), keyId: key.keyId, box, aad, password: "trial" });
}
const short = (v: unknown) => brief(v, 220);
async function fresh(name: string) {
  const v = await visit(u, name);
  const folder = `/tmp/visit-${name}`;
  await store(v, folder);
  const started = await v.ask<any>("start", {
    profile: `${home}/profiles/acct-${name}`,
    port: "free",
    env: { HOME: folder, TMPDIR: folder },
    prefs: rule,
  });
  if (!started.ok) throw new Error(started.error);
  const page = await v.ask<any>("page");
  for (const domain of ["Page", "Network"])
    await v.ask("cdp", { method: `${domain}.enable`, sessionId: page.sessionId });
  await v.ask("events");
  const end = async () => {
    const t0 = now();
    const stopped = await v.ask<any>("stop", { remove: [folder] });
    await v.end();
    return `${ms(now() - t0)} (the browser ${ms(stopped.stopMs)})`;
  };
  return { v, page, end, folder };
}
/** One command, with how long it took and what it said. */
const cmd = async (v: V, args: string[], timeoutMs = 20_000) => {
  const r = await v.ab(args, timeoutMs);
  return `${r.ok ? "answered" : "failed"} in ${ms(r.ms)}: ${short(r.ok ? r.data : r.error)}`;
};

section("1. The stall as the runner's commands see it");
{
  const { v, page, end } = await fresh("one");
  await siteAsked(true);
  row("a page inside the rule first", await cmd(v, ["open", `${PORTAL}/who?tag=in`]));
  await v.ask("events");
  const t0 = now();
  const opened = await v.ab(["open", `${OUTSIDE}/who?tag=out`], 90_000);
  row(
    `open ${OUTSIDE}/who (a 90 s limit on the command)`,
    `${opened.ok ? "answered" : "failed"} after ${ms(now() - t0)}`,
    short(opened.ok ? opened.data : opened.error),
  );
  const seen = await siteAsked();
  row(
    "what the site saw of it",
    `requests: ${seen.asked.filter((r) => r.path.includes("tag=out")).length}`,
    `handshakes finished on that listener: ${seen.shakes.filter((s) => s.listener === "9443").length}`,
  );
  const events = (await v.ask<any>("events", { keep: true })).list as { method: string; params: any }[];
  const counts: Record<string, number> = {};
  for (const e of events) counts[e.method] = (counts[e.method] ?? 0) + 1;
  row("events on Chrome's socket during it", counts);
  const named = events
    .filter((e) => JSON.stringify(e.params).includes("other.test"))
    .map(
      (e) =>
        `${e.method}${e.params.errorText ? ` (${e.params.errorText})` : ""}${e.params.canceled ? " canceled" : ""}`,
    );
  row("  those that name the address", [...new Set(named)]);
  row(
    "  one that says a certificate was asked for",
    events.some(
      (e) =>
        /certificate|clientCert|ssl/i.test(e.method) || /ERR_SSL_CLIENT|certificate/i.test(JSON.stringify(e.params)),
    )
      ? events
          .filter((e) => /ERR_SSL_CLIENT|certificate/i.test(JSON.stringify(e.params)))
          .map((e) => `${e.method}: ${e.params.errorText ?? ""}`)
          .slice(0, 3)
      : "none",
  );
  section("2. The browser after it, with nothing done to it");
  row("get url", await cmd(v, ["get", "url"]));
  row("get title", await cmd(v, ["get", "title"]));
  row("get text #cert", await cmd(v, ["get", "text", "#cert"]));
  row("snapshot", await cmd(v, ["snapshot", "-i"]));
  row("screenshot", await cmd(v, ["screenshot"]));
  const tree = await v.ask<any>("cdp", { method: "Page.getFrameTree", sessionId: page.sessionId, timeoutMs: 5000 });
  row(
    "the page's own address by Chrome's socket",
    tree.ok
      ? `${tree.result.frameTree.frame.url}${tree.result.frameTree.frame.unreachableUrl ? ` (unreachable: ${tree.result.frameTree.frame.unreachableUrl})` : ""}`
      : tree.error,
  );
  const history = await v.ask<any>("cdp", {
    method: "Page.getNavigationHistory",
    sessionId: page.sessionId,
    timeoutMs: 5000,
  });
  row("its history", history.ok ? history.result.entries.map((e: any) => e.url) : history.error);
  row("open a page inside the rule", await cmd(v, ["open", `${PORTAL}/who?tag=after`]));
  row("  and read it", await cmd(v, ["get", "text", "#cert"]));
  row("the end", await end());
}

section("3. A limit of our own on the navigation (10 s), then each way out");
for (const way of [
  "nothing: the next command",
  "Page.stopLoading",
  "open about:blank",
  "the tab closed and a new one opened",
] as const) {
  const { v, page, end } = await fresh(`w${way.length}`);
  await v.ab(["open", `${PORTAL}/who?tag=in`]);
  await v.ask("events");
  const LIMIT = 10_000;
  const t0 = now();
  // The navigation by Chrome's own socket, so nothing of agent-browser's waits on it.
  const nav = await v.ask<any>("cdp", {
    method: "Page.navigate",
    params: { url: `${OUTSIDE}/who?tag=limit` },
    sessionId: page.sessionId,
    timeoutMs: LIMIT,
  });
  const stalledAt = now() - t0;
  const events = (await v.ask<any>("events")).list as { method: string; params: any }[];
  const pending =
    events.find((e) => e.method === "Network.requestWillBeSent" && e.params.type === "Document")?.params.request?.url ??
    events.find((e) => e.method === "Page.frameRequestedNavigation")?.params.url;
  const out: string[] = [];
  const t1 = now();
  if (way === "Page.stopLoading")
    out.push(
      `stopLoading ${short(await v.ask<any>("cdp", { method: "Page.stopLoading", sessionId: page.sessionId, timeoutMs: 5000 }).then((r) => (r.ok ? ms(r.took) : r.error)))}`,
    );
  if (way === "open about:blank") out.push(`open about:blank ${await cmd(v, ["open", "about:blank"])}`);
  if (way === "the tab closed and a new one opened") {
    const made = await v.ask<any>("cdp", { method: "Target.createTarget", params: { url: "about:blank" } });
    const closed = await v.ask<any>("cdp", {
      method: "Target.closeTarget",
      params: { targetId: page.targetId },
      timeoutMs: 5000,
    });
    out.push(
      `new tab ${made.ok ? ms(made.took) : made.error}, old one closed ${closed.ok ? ms(closed.took) : closed.error}`,
    );
  }
  const wayMs = now() - t1;
  const next = await cmd(v, ["get", "url"]);
  const page2 = await cmd(v, ["open", `${PORTAL}/who?tag=next`]);
  const read = await cmd(v, ["get", "text", "#cert"]);
  row(way, {
    "the navigation": nav.ok ? `answered in ${ms(nav.took)}: ${short(nav.result)}` : `no answer in ${ms(stalledAt)}`,
    "the address it was on (from the socket's events)": pending ?? "not said",
    "the way out": out.join("; ") || "none",
    took: ms(wayMs),
    "get url": next,
    "the next page": page2,
    read: read,
    "the end": await end(),
  });
}

section("4. Asked for inside a page that is inside the rule");
{
  const { v, end } = await fresh("embed");
  row(
    "a picture from the other address",
    await cmd(
      v,
      ["open", `${PORTAL}/embed?src=${encodeURIComponent(`${OUTSIDE}/pixel.png`)}&frame=about:blank`],
      60_000,
    ),
  );
  row("  the page meanwhile", await cmd(v, ["get", "text", "#here"]));
  row(
    "a frame from the other address",
    await cmd(v, ["open", `${PORTAL}/embed?src=/pixel.png&frame=${encodeURIComponent(`${OUTSIDE}/who`)}`], 60_000),
  );
  row("  the page meanwhile", await cmd(v, ["get", "text", "#here"]));
  row(
    "a redirect from inside the rule to the other address",
    await cmd(v, ["open", `${PORTAL}/redirect?to=${encodeURIComponent(`${OUTSIDE}/who?tag=redirected`)}`], 60_000),
  );
  row("  get url after it", await cmd(v, ["get", "url"]));
  row("the end", await end());
}

section("5. Through the runner as written: the server's request, the worker's browser");
{
  // The app's OS user with a certificate in its own store and no rule for the address, so Chrome has one to ask about.
  const made = asUser(u, [
    "/bin/sh",
    "-c",
    `mkdir -p ~/.pki/nssdb && (certutil -d sql:$HOME/.pki/nssdb -L >/dev/null 2>&1 || certutil -d sql:$HOME/.pki/nssdb -N --empty-password) && pk12util -d sql:$HOME/.pki/nssdb -i ${CERTS}/client-a.pfx -W trial && certutil -d sql:$HOME/.pki/nssdb -A -n trial-authority -t C,, -i ${CERTS}/ca.crt`,
  ]);
  row("a certificate in the user's own store", made.out.split("\n").at(-1) ?? made.err);
  const say = (r: any, t0: number) =>
    `${r.success ? "answered" : "failed"} in ${ms(now() - t0)}: ${short(r.success ? r.data : { error: r.error, code: r.code })}`;
  let t0 = now();
  row("open a page that asks for none", say(await b.act(app, "open", ["https://files.test/who"], {}, 60), t0));
  for (const limit of [20, 60]) {
    t0 = now();
    row(
      `open ${OUTSIDE}/who with the command's limit at ${limit} s`,
      say(await b.act(app, "open", [`${OUTSIDE}/who?tag=runner${limit}`], {}, limit), t0),
    );
    t0 = now();
    row("  the next command (get url)", say(await b.act(app, "get", ["url"], {}, 20), t0));
    t0 = now();
    row("  a page that asks for none", say(await b.act(app, "open", ["https://files.test/who"], {}, 30), t0));
    t0 = now();
    row("  read it", say(await b.act(app, "get", ["text", "#cert"], {}, 20), t0));
  }
  t0 = now();
  const stopped = await b.call(app, { op: "browser.stop" }).catch((e) => ({ failed: String(e.message ?? e) }));
  row("the browser stopped", short(stopped), ms(now() - t0));
}
await b.close();
console.log("\ndone");
process.exit(0);
