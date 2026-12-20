// biome-ignore-all lint/suspicious/noExplicitAny: throwaway trial code that reads answers of no fixed shape
// Throwaway: plain HTTP refused before Chrome opens it. Not product code. What the runner as written does with an
// `http://` address, then four ways of refusing one, each tried against every road a page has to plain HTTP: the
// address itself, a redirect, a page's own refresh, a script, a link, a form, a new window, a picture and a frame.
// The stand-in site counts what reached its plain listener, so "refused" means it saw nothing.
import { boot, homeOf, median, ms, now, row, scope, section, siteAsked, userOf, visit } from "./lib";

const b = await boot();
const app = scope("a0000001-0000-4000-8000-000000000001", "app-ledger", "Ledger app");
await b.call(app, { op: "list", path: "." });
const u = userOf(String(app.id));
const home = homeOf(u);
const SAFE = "https://files.test";
const PLAIN = "http://plain.test";
type V = Awaited<ReturnType<typeof visit>>;
const ONLY_PLAIN = "http://plain.test:8088";
const reached = async () =>
  (await siteAsked()).asked.filter(
    (r) =>
      (r.listener === "80" || r.listener === "8088") &&
      r.path !== "/asked" &&
      r.path !== "/reset" &&
      r.path !== "/favicon.ico",
  );
const enc = encodeURIComponent;

section("1. The runner as written");
{
  await siteAsked(true);
  const t0 = now();
  const opened = await b.act(app, "open", [`${PLAIN}/who?tag=runner`], {}, 30);
  const read = await b.act(app, "get", ["text", "#cert"], {}, 20);
  row(
    `open ${PLAIN}/who`,
    opened.success ? `opened in ${ms(now() - t0)}` : `refused: ${opened.error}`,
    `the page: ${JSON.stringify(read.data?.text ?? read.error)}`,
    `requests the plain listener saw: ${(await reached()).length}`,
  );
  const limited = await b.act(app, "open", [`${PLAIN}/who?tag=allowed`], { allowedDomains: ["files.test"] }, 30);
  row(
    "the same with the agent's list of sites set to files.test only",
    limited.success ? "opened" : `refused: ${String(limited.error).slice(0, 160)}`,
    limited.code ?? "",
  );
  const listed = await b.act(app, "open", [`${PLAIN}/who?tag=listed`], { allowedDomains: ["plain.test"] }, 30);
  row(
    "and with plain.test on that list",
    listed.success ? "opened: the list is of names, not of https" : `refused: ${String(listed.error).slice(0, 160)}`,
  );
  await b.call(app, { op: "browser.stop" });
}

/** Every road to plain HTTP, each from a fresh safe page: what the command said and what the plain listener saw. */
async function roads(v: V, direct: (url: string) => Promise<{ ok: boolean; said: string }>) {
  const out: Record<string, string> = {};
  const one = async (name: string, run: () => Promise<string>) => {
    await v.ab(["open", `${SAFE}/who?tag=before`], 20_000).catch(() => undefined);
    await siteAsked(true);
    const said = await run();
    await Bun.sleep(1200);
    const hits = await reached();
    const at = (await v.ab(["get", "url"], 10_000)).data?.url ?? "?";
    out[name] =
      `${hits.length === 0 ? "nothing reached plain HTTP" : `REACHED ${hits.length}: ${hits.map((h) => `${h.method} ${h.path.slice(0, 28)}`).join(", ")}`}${said ? ` (${said}; the page is then at ${String(at).slice(0, 48)})` : ""}`;
  };
  const tell = (r: { ok: boolean; error?: string }) =>
    r.ok ? "the command answered" : `the command failed: ${String(r.error).replace(/\s+/g, " ").slice(0, 70)}`;
  await one("the address itself", async () => (await direct(`${PLAIN}/who?tag=direct`)).said);
  await one("a redirect from a safe page", async () =>
    tell(await v.ab(["open", `${SAFE}/redirect?to=${enc(`${PLAIN}/who?tag=redirect`)}`], 20_000)),
  );
  await one("a redirect to an address with no HTTPS at all", async () =>
    tell(await v.ab(["open", `${SAFE}/redirect?to=${enc(`${ONLY_PLAIN}/who?tag=only-plain`)}`], 20_000)),
  );
  await one("a page's own refresh", async () =>
    tell(await v.ab(["open", `${SAFE}/meta?to=${enc(`${PLAIN}/who?tag=meta`)}`], 20_000)),
  );
  await one("a script that moves the page", async () =>
    tell(await v.ab(["open", `${SAFE}/js?to=${enc(`${PLAIN}/who?tag=js`)}`], 20_000)),
  );
  await one("a link clicked", async () => {
    await v.ab(["open", `${SAFE}/link?to=${enc(`${PLAIN}/who?tag=link`)}`], 20_000);
    return tell(await v.ab(["click", "#go"], 20_000));
  });
  await one("a form sent (its fields with it)", async () => {
    await v.ab(["open", `${SAFE}/link?to=${enc(`${PLAIN}/who?tag=form`)}`], 20_000);
    return tell(await v.ab(["click", "#send"], 20_000));
  });
  await one("a new window", async () => {
    await v.ab(["open", `${SAFE}/link?to=${enc(`${PLAIN}/who?tag=window`)}`], 20_000);
    return tell(await v.ab(["click", "#open"], 20_000));
  });
  await one("a picture and a frame in a safe page", async () =>
    tell(
      await v.ab(
        ["open", `${SAFE}/embed?src=${enc(`${PLAIN}/pixel.png`)}&frame=${enc(`${PLAIN}/who?tag=frame`)}`],
        30_000,
      ),
    ),
  );
  return out;
}
const viaCommand = (v: V) => async (url: string) => {
  const r = await v.ab(["open", url], 20_000);
  return {
    ok: r.ok,
    said: r.ok ? "the command answered" : `the command failed: ${String(r.error).replace(/\s+/g, " ").slice(0, 70)}`,
  };
};
async function tryWith(label: string, start: Record<string, unknown>, more: { guard?: boolean; check?: boolean } = {}) {
  const v = await visit(u, `h${label.length}`);
  const started = await v.ask<any>("start", {
    profile: `${home}/profiles/acct-${label.length}`,
    port: "free",
    ...start,
  });
  if (!started.ok) return row(label, `did not start: ${started.error}`);
  await v.ab(["open", `${SAFE}/who?tag=first`], 20_000);
  if (more.guard) await v.ask("guard");
  // The runner's own check of the address a command names: refused before anything is sent to Chrome.
  const direct = more.check
    ? async (url: string) =>
        /^https:\/\//i.test(url)
          ? viaCommand(v)(url)
          : { ok: false, said: "refused by the runner's check: insecure_address" }
    : viaCommand(v);
  const result = await roads(v, direct);
  section(label);
  for (const [road, said] of Object.entries(result)) row(`  ${road}`, said);
  if (more.guard)
    row("  addresses the guard stopped", [
      ...new Set(((await v.ask<any>("refused")).list as string[]).map((x) => x.slice(0, 44))),
    ]);
  // What it costs a safe page.
  const times: number[] = [];
  for (let i = 0; i < 15; i++) {
    const t0 = now();
    await v.ab(["open", `${SAFE}/form?i=${i}`], 20_000);
    times.push(now() - t0);
  }
  row("  a safe page opened, 15 times", `median ${ms(median(times))}`);
  await v.ask("stop");
  await v.end();
}

await tryWith("2. Nothing done: Chrome as the runner starts it", {});
await tryWith("3. The runner's own check of the address it is given, nothing else", {}, { check: true });
await tryWith(
  "4. That check, and every plain-HTTP request stopped inside Chrome before it is sent (its DevTools socket)",
  {},
  { check: true, guard: true },
);
await tryWith(
  "5. That check, and Chrome's own HTTPS-only setting in the profile",
  { prefs: { https_only_mode_enabled: true } },
  { check: true },
);
await tryWith(
  "6. That check, and plain HTTP sent to a proxy that isn't there (a switch on Chrome's command line)",
  { args: ["--proxy-server=http=127.0.0.1:9"] },
  { check: true },
);
await b.close();
console.log("\ndone");
process.exit(0);
