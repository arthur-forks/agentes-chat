import { afterAll, afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { AgentScope, MachineRequest, RunnerAccess } from "@agenteschat/adapters/machine-protocol";
import { sealSecret, visitSecretAad } from "@agenteschat/adapters/secret-box";
import type { VisitCommand, VisitProfile } from "@agenteschat/adapters/visits";
import { BrowserManager, type OwnChrome } from "../../runner/browser";
import { handleRequest } from "../../runner/handlers";
import { agentWorkspace } from "../../runner/paths";
import { Visits, type VisitsOptions } from "../../runner/visits";
import { errorCode, removeDirs, tempDir, waitFor } from "./helpers";
import { CHROME, canVisit, html, serveSites } from "./visit-sites";

setDefaultTimeout(60_000);

const FAKE_BROWSER = path.join(import.meta.dir, "fake-agent-browser.mjs");
const HOME = "https://shop.example.com";
const PLAIN = "http://shop.example.com/plain";
const APP = "0199c0de-0000-7000-8000-000000000001";
const visitId = () => crypto.randomUUID();
/** As the server names the profile of a client. */
const client = (n: number) => new Bun.CryptoHasher("sha256").update(String(n)).digest("hex");

const rows = (n: number) =>
  Array.from({ length: n }, (_, i) => `<tr data-id="${i}"><td>Order ${i}</td><td>R$ ${i},00</td></tr>`).join("");
let orders = 3;
/** To this computer itself, which Chrome holds as safe as `wss`: no rule against mixed content is in the way. */
const SOCKETS = `for (const to of ["ws://shop.example.com/a", "ws://127.0.0.1:80/b", "ws://localhost:80/c", "ws://[::1]:80/d", "ws://my.localhost:80/e"])
  try { new WebSocket(to); } catch {}`;
const sites = canVisit
  ? serveSites({
      "/": () =>
        html(`<h1>Orders</h1>
          <form action="/orders"><label>Name <input name="name" aria-label="Name"></label>
          <input type="date" name="day"><select name="state"><option value="">Any<option value="paid">Paid</select>
          <button>Search</button></form>`),
      "/orders": (request) => {
        const asked = Object.fromEntries(new URL(request.url).searchParams);
        return html(`<p id="asked">${JSON.stringify(asked)}</p><table><tbody>${rows(orders)}</tbody></table>`);
      },
      "/covered": () =>
        html(`<div id="over" style="position:fixed;inset:0"></div><button id="under" onclick="document.title='pressed'">Go</button>
          <button hidden id="unseen">Go</button>`),
      "/late": () => html(`<script>setTimeout(()=>{document.body.innerHTML='<b id="late">here</b>'},400)</script>`),
      "/frame": () => html(`<iframe src="/covered-not"></iframe>`),
      "/covered-not": () => html(`<button onclick="this.textContent='done'">Inside</button>`),
      "/asks": () =>
        html(`<button onclick="this.textContent = confirm('Delete all?') ? 'deleted' : 'kept'">Delete</button>`),
      "/markup": () =>
        html(
          `<div id="m" onclick="steal()"><a href="javascript:steal()">a</a><script>1</script><iframe></iframe></div>`,
        ),
      "/slow": () => new Promise<Response>(() => {}),
      "/sign-in": () =>
        new Response("<p>in</p>", {
          headers: [
            ["content-type", "text/html"],
            ["set-cookie", "kept=yes; Max-Age=86400; Secure"],
            ["set-cookie", "session=yes; Secure; HttpOnly; Path=/"],
          ],
        }),
      "/who": (request) => html(`<p>${request.headers.get("cookie") ?? "nobody"}</p>`),
      // A page that says back all it is told, each its own way.
      "/log-in": () =>
        html(`<form id="f" action="/orders"><input id="user" name="name"><input id="pass" type="password">
          <textarea id="note"></textarea><div id="rich" contenteditable></div><input id="day" type="date"><input id="pin" type="number">
          <input id="tax" oninput="this.value = this.value.replace(/^(...)(...)(...)(..)$/, '$1.$2.$3-$4')">
          <input id="short" maxlength="6"><select id="list"><option>a</select><button>In</button></form>
          <p id="echo"></p><p id="loud" style="text-transform:uppercase"></p><p id="coded"></p><a id="to">to</a><input id="copy">
          <script>addEventListener("input", ({ target }) => {
            const v = target.value ?? target.textContent;
            if (!v) return;
            echo.textContent = "you typed " + v + "."; loud.textContent = v; coded.textContent = encodeURIComponent(v);
            to.href = "/orders?name=" + encodeURIComponent(v); copy.value = v; target.setAttribute("value", v);
            document.title = "typed";
          })</script>`),
      "/moves": () => html(`<input id="pass"><script>setTimeout(() => location.href = "/log-in", 300)</script>`),
      "/links": () =>
        html(`<a id="link" href="${PLAIN}">1</a><a id="blank" target="_blank" href="${PLAIN}">2</a>
          <button id="open" onclick="window.open('${PLAIN}')">3</button>
          <form action="${PLAIN}" method="post"><button id="form">4</button></form>
          <a id="elsewhere" href="https://elsewhere.example.org/">5</a>
          <a id="popup" target="_blank" href="https://elsewhere.example.org/">6</a>
          <a id="ours" target="_blank" href="/orders">7</a>`),
      "/redirects": () => new Response(null, { status: 302, headers: { location: PLAIN } }),
      "/refreshes": () => html(`<meta http-equiv="refresh" content="0;url=${PLAIN}">`),
      "/scripted": () => html(`<script>location.href=${JSON.stringify(PLAIN)}</script>`),
      "/sockets.js": () => new Response(SOCKETS, { headers: { "content-type": "text/javascript" } }),
      "/sockets": () => html(`<script src="/sockets.js"></script><script>new Worker("/sockets.js")</script>`),
      "/parts": () =>
        html(`<p id="p">p</p><iframe src="/sockets"></iframe><iframe src="https://frames.example.org/sockets"></iframe>
          <iframe src="${PLAIN}?frame"></iframe><img src="http://pics.example.org/a.png">
          <script>fetch('${PLAIN}?fetch').catch(()=>{});navigator.sendBeacon('${PLAIN}?beacon');
          try{new WebSocket('ws://shop.example.com/ws')}catch{}</script>`),
    })
  : null;

const dirs: string[] = [];
const running: { visits: Visits; manager: BrowserManager }[] = [];
afterEach(async () => {
  for (const { visits, manager } of running.splice(0)) await Promise.all([visits.shutDown(), manager.close()]);
  removeDirs(dirs);
  sites?.plain.splice(0);
  sites?.others.splice(0);
});
afterAll(() => sites?.stop());

interface Setup extends Partial<VisitsOptions> {
  atOnce?: number;
  withoutProxy?: boolean;
  home?: string;
}
function computer({ atOnce = 4, withoutProxy, home = tempDir("runner-home-"), ...over }: Setup = {}) {
  const ws = tempDir();
  dirs.push(ws, home);
  process.env.FAKE_AB_LOG = path.join(home, "ab.log");
  process.env.FAKE_AB_STATE = path.join(home, "ab-state.json");
  const chromes: OwnChrome[] = [];
  const start = sites?.startChrome({ withoutProxy });
  const manager = new BrowserManager({
    home,
    log: () => {},
    send: () => true,
    secret: async () => null,
    command: [process.execPath, FAKE_BROWSER],
    chrome: () => CHROME,
    maxSessions: atOnce,
    async startChrome(exe, args, profile) {
      if (/[\\/]visit(s|-profiles)[\\/]/.test(profile.slice(home.length)) && start) {
        const chrome = await start(exe, args, profile);
        chromes.push(chrome);
        return chrome;
      }
      // An agent's, which these tests only count.
      const { promise, resolve } = Promise.withResolvers<void>();
      return { pid: 4_000_000 + chromes.length, port: 9, exited: promise, kill: resolve };
    },
  });
  void manager.closeAll();
  const visits = new Visits({
    ...{ home, log: () => {}, browsers: manager },
    lookup: async (host) => (host.startsWith("inside.") ? ["10.0.0.7"] : ["203.0.113.7"]),
    // What answers here is this computer, which stands for the outside.
    isPublic: (address) => address !== "10.0.0.7",
    ...over,
  });
  manager.visits = visits;
  running.push({ visits, manager });
  const access: RunnerAccess = {
    tools: { claude: false, codex: false, commands: false, browser: true, apps: true },
    folders: [],
  } as unknown as RunnerAccess;
  let isPaused = false;
  const context = {
    ...{ workspaceReal: ws, exec: true, token: "agm_x", secretsDir: path.join(home, "secrets") },
    ...{ browser: manager, visits, access: () => access, paused: () => isPaused },
  };
  const ask = (request: unknown) =>
    handleRequest(context, request as MachineRequest, { signal: new AbortController().signal, output: () => {} });
  const open = async (on = ["shop.example.com"], app = APP, key?: string) => {
    const visit = visitId();
    const asked = { op: "visit.open", visit, app, sites: on, ...(key === undefined ? {} : { key }) };
    const opened = (await ask(asked)) as { opened?: true; busy?: true; why?: string };
    const run = (command: VisitCommand) => ask({ op: "visit.do", visit, command });
    return { visit, ...opened, run, close: () => ask({ op: "visit.close", visit }) };
  };
  /** As the server does: sealed to a key that the Visit's computer made for it, for these hosts of the account. */
  const typeSecret = async (visit: string, target: string, value: string, hosts = ["shop.example.com"]) => {
    const { vaultKey } = (await ask({ op: "visit.key", visit })) as { vaultKey: { keyId: string; publicKey: string } };
    const { keyId, publicKey } = vaultKey;
    const box = await sealSecret(publicKey, value, visitSecretAad({ keyId, visit, hosts }));
    const command = { verb: "fillSecret", target, hosts, keyId, box };
    return { answer: await ask({ op: "visit.do", visit, command }), command };
  };
  const agent = async (n: number) => {
    const dev: AgentScope = { id: `01a142cb-489d-7000-87a3-efb5adb382c${n}`, handle: `dev${n}` };
    return manager.act(dev, await agentWorkspace(ws, dev), {
      ...{ op: "browser.act", command: "open", args: ["https://shop.example.com/"], timeoutSeconds: 10 },
    });
  };
  return { home, ws, manager, visits, chromes, access, ask, open, typeSecret, agent, pause: () => (isPaused = true) };
}
const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const refused = (code: string, rest = {}) => ({ refused: expect.objectContaining({ code, ...rest }) });

describe.skipIf(!canVisit)("a Visit in a real Chrome", () => {
  test("opens an approved site, fills a form as a person does and reads a table", async () => {
    const { run } = await computer().open();
    expect(await run({ verb: "goto", url: `${HOME}/` })).toEqual({ value: null });
    // Nothing an app writes is read as an option or as code.
    await run({ verb: "fill", target: { role: "textbox", name: "Name" }, text: "old" });
    await run({ verb: "fill", target: "input[name=name]", text: `--x "a';` });
    await run({ verb: "fill", target: "[type=date]", text: "2026-12-25" });
    expect(await run({ verb: "select", target: "select", value: "Paid" })).toEqual({ value: null });
    expect(await run({ verb: "text", target: "select" })).toEqual({ value: "Paid" });
    expect(await run({ verb: "click", target: { role: "button", name: "Search" } })).toEqual({ value: null });
    const { value } = (await run({ verb: "text", target: "#asked" })) as { value: string };
    expect(JSON.parse(value)).toEqual({ name: `--x "a';`, day: "2026-12-25", state: "paid" });
    expect(await run({ verb: "all", target: "tbody tr", attributes: ["data-id", "title"] })).toEqual({
      value: {
        rows: [0, 1, 2].map((i) => ({
          text: `Order ${i}\tR$ ${i},00`,
          attributes: { "data-id": String(i), title: null },
        })),
        cut: false,
      },
    });
    expect(await run({ verb: "attr", target: "tbody tr", name: "data-id" })).toEqual({ value: "0" });
  });

  test("a long table is cut where the limit is, and says so", async () => {
    const { run } = await computer().open();
    orders = 1200;
    try {
      await run({ verb: "goto", url: `${HOME}/orders` });
      const { value } = (await run({ verb: "all", target: "tr", attributes: [] })) as {
        value: { rows: unknown[]; cut: boolean };
      };
      expect([value.rows.length, value.cut]).toEqual([1000, true]);
    } finally {
      orders = 3;
    }
  });

  test("waits for what comes late, and says what never comes, is hidden or lies under another thing", async () => {
    const { run } = await computer({ elementMs: 600 }).open();
    await run({ verb: "goto", url: `${HOME}/late` });
    expect(await run({ verb: "text", target: "#late" })).toEqual({ value: "here" });
    expect(await run({ verb: "waitFor", target: "#never", timeoutMs: 1000 })).toEqual(
      refused("element_not_found", { what: "#never", seconds: 1 }),
    );
    await run({ verb: "goto", url: `${HOME}/covered` });
    expect(await run({ verb: "click", target: "#under" })).toEqual(refused("element_not_found", { reason: "covered" }));
    expect(await run({ verb: "click", target: "#unseen" })).toEqual(refused("element_not_found", { reason: "hidden" }));
    expect(await run({ verb: "text", target: "a[" })).toEqual(refused("invalid_input", { reason: "selector" }));
  });

  test("works in a frame of the same site, agrees to nothing a page asks, and hands out no code in markup", async () => {
    const { run } = await computer().open();
    await run({ verb: "goto", url: `${HOME}/frame` });
    await run({ verb: "click", target: { role: "button", name: "Inside" } });
    expect(await run({ verb: "text", target: "button" })).toEqual({ value: "done" });
    await run({ verb: "goto", url: `${HOME}/asks` });
    await run({ verb: "click", target: "button" });
    expect(await run({ verb: "text", target: "button" })).toEqual({ value: "kept" });
    await run({ verb: "goto", url: `${HOME}/markup` });
    expect(await run({ verb: "html", target: "#m" })).toEqual({ value: '<div id="m"><a>a</a></div>' });
  });

  test("a page that never loads is stopped at the limit", async () => {
    const { run } = await computer({ navigationMs: 700 }).open();
    expect(await run({ verb: "goto", url: `${HOME}/slow` })).toEqual(
      refused("navigation_stalled", { what: `${HOME}/slow` }),
    );
    expect(await run({ verb: "goto", url: `${HOME}/orders` })).toEqual({ value: null });
  });

  // The wall on the pages' requests alone, then with Chrome's own way out closed too, as a Visit has them.
  test.each([{ withoutProxy: true }, { withoutProxy: false }])("no road leads to plain HTTP: %p", async (walls) => {
    const { run } = await computer(walls).open();
    const insecure = refused("insecure_address");
    const roads: Record<string, unknown> = {};
    const at = async (road: string, url: string, click?: string) => {
      const went = await run({ verb: "goto", url });
      roads[road] = click ? await run({ verb: "click", target: click }) : went;
      // Whatever it met, the page is on its site still.
      expect(await run({ verb: "goto", url: `${HOME}/orders` })).toEqual({ value: null });
    };
    await at("goto", PLAIN);
    await at("redirect", `${HOME}/redirects`);
    await at("refresh", `${HOME}/refreshes`);
    await at("script", `${HOME}/scripted`);
    for (const id of ["link", "blank", "open", "form"]) await at(id, `${HOME}/links`, `#${id}`);
    expect(roads).toEqual(
      Object.fromEntries(
        ["goto", "redirect", "refresh", "script", "link", "blank", "open", "form"].map((road) => [road, insecure]),
      ),
    );
    // The ninth: what a page asks for beside itself. The page is there, without it.
    expect(await run({ verb: "goto", url: `${HOME}/parts` })).toEqual({ value: null });
    expect(await run({ verb: "text", target: "#p" })).toEqual({ value: "p" });
    await Bun.sleep(300);
    // Chrome asks for some things by itself, plain too: the second wall is what holds those.
    const ours = (sites?.plain ?? []).filter((one) => !walls.withoutProxy || /example\.(com|org|net)/.test(one));
    expect(ours).toEqual([]);
  });

  test("a site nobody approved is refused by any road, and so is an address inside a network", async () => {
    const { run } = await computer().open(["shop.example.com", "*.example.net"]);
    const elsewhere = refused("host_not_approved", { what: "elsewhere.example.org" });
    expect(await run({ verb: "goto", url: "https://elsewhere.example.org/" })).toEqual(elsewhere);
    await run({ verb: "goto", url: `${HOME}/links` });
    expect(await run({ verb: "click", target: "#elsewhere" })).toEqual(elsewhere);
    expect(await run({ verb: "click", target: "#popup" })).toEqual(elsewhere);
    // The page that opened it is the one still there. A window of its own site is followed.
    expect(await run({ verb: "click", target: "#ours" })).toEqual({ value: null });
    expect(await run({ verb: "text", target: "#asked" })).toEqual({ value: "{}" });
    for (const url of ["https://a.b.example.net/", "https://example.net/", "https://shop.example.com:8443/"])
      expect(await run({ verb: "goto", url })).toEqual(refused("host_not_approved"));
    expect(await run({ verb: "goto", url: "https://inside.example.net/" })).toEqual(
      refused("host_not_approved", { reason: "private" }),
    );
    for (const url of ["file:///etc/passwd", "javascript:alert(1)", "data:text/html,x", "chrome://version", "nothing"])
      expect(await run({ verb: "goto", url })).toEqual(refused("insecure_address"));
    expect(sites?.others.filter((one) => /example\.(com|org|net)/.test(one))).toEqual([]);
  });

  test("a site whose name answers from inside a network after all is left", async () => {
    // It looked public, and what answered was not: a name that changed in between.
    const { run } = await computer({ elementMs: 300, isPublic: (address) => address !== "127.0.0.1" }).open();
    expect(await run({ verb: "goto", url: `${HOME}/orders` })).toEqual(
      refused("host_not_approved", { reason: "private" }),
    );
    expect(await run({ verb: "text", target: "#asked" })).toEqual(refused("element_not_found"));
  });

  test("run side by side up to the limit of one app, and leave the rest to others", async () => {
    const on = computer({ atOnce: 6, elementMs: 2000 });
    const [one, two, three] = await Promise.all([on.open(), on.open(), on.open()]);
    expect([one, two, three].map(({ opened }) => opened)).toEqual([true, true, true]);
    expect((await on.open()).busy).toBe(true);
    // Each waits for its own page: together they take the time of one.
    const at = Date.now();
    await Promise.all(
      [one, two, three].map(async ({ run }) => {
        await run({ verb: "goto", url: `${HOME}/orders` });
        expect(await run({ verb: "waitFor", target: "#never", timeoutMs: 1500 })).toEqual(refused("element_not_found"));
      }),
    );
    expect(Date.now() - at).toBeLessThan(4000);
    await one.close();
    expect((await on.open()).opened).toBe(true);
  });

  test("an agent's browser opens though Visits fill the computer, and no Visit takes an agent's place", async () => {
    const on = computer({ atOnce: 2 });
    const first = await on.open();
    const second = await on.open(undefined, visitId());
    await second.run({ verb: "goto", url: `${HOME}/orders` });
    expect(await on.agent(1)).toMatchObject({ success: true });
    // The one that waited longest made way, and its next command says so.
    expect(await first.run({ verb: "text", target: "#asked" })).toEqual(
      refused("visit_expired", { reason: "made_way" }),
    );
    expect(await second.run({ verb: "text", target: "#asked" })).toEqual({ value: "{}" });
    expect(await on.agent(2)).toMatchObject({ success: true });
    expect(await second.run({ verb: "text", target: "#asked" })).toEqual(
      refused("visit_expired", { reason: "made_way" }),
    );
    expect((await on.open()).busy).toBe(true);
  });

  test("is closed at each of its limits, with nothing of it left, and the next command says which", async () => {
    let clock = 1_000_000;
    const on = computer({ now: () => clock });
    const minutes = (n: number) => (clock += n * 60_000);
    const idle = await on.open();
    await idle.run({ verb: "goto", url: `${HOME}/orders` });
    minutes(9);
    expect(await idle.run({ verb: "text", target: "#asked" })).toEqual({ value: "{}" });
    minutes(5);
    expect(await idle.run({ verb: "text", target: "#asked" })).toEqual({ value: "{}" });
    minutes(1);
    expect(await idle.run({ verb: "text", target: "#asked" })).toEqual(refused("visit_expired", { reason: "time" }));
    const kept = await on.open();
    minutes(10);
    expect(await kept.run({ verb: "press", key: "Tab" })).toEqual(refused("visit_expired", { reason: "idle" }));
    const busy = await on.open();
    await busy.run({ verb: "goto", url: `${HOME}/orders` });
    for (let i = 0; i < 999; i++) await busy.run({ verb: "text", target: "#asked" });
    expect(await busy.run({ verb: "text", target: "#asked" })).toEqual(
      refused("visit_expired", { reason: "commands" }),
    );
    await waitFor(() => on.chromes.every(({ pid }) => !isAlive(pid)));
    await waitFor(() => readdirSync(path.join(on.home, "visits")).length === 0);
  });

  test("a Chrome that dies ends its Visit, and one a runner left open is gone once it starts again", async () => {
    const home = tempDir("runner-home-");
    const before = computer({ home });
    const [dies, stays] = await Promise.all([before.open(), before.open()]);
    process.kill(before.chromes[0]?.pid ?? 0, "SIGKILL");
    await waitFor(() => before.visits.count() === 1);
    const answers = await Promise.all([dies, stays].map(({ run }) => run({ verb: "press", key: "Tab" })));
    expect(answers).toContainEqual(refused("visit_expired", { reason: "browser_gone" }));
    // Another runner of the same home: the one before was killed as it stood.
    const pid = before.chromes[1]?.pid ?? 0;
    expect([isAlive(pid), readdirSync(path.join(home, "visits")).length]).toEqual([true, 1]);
    const after = computer({ home });
    await waitFor(() => !isAlive(pid) && !existsSync(path.join(home, "visits")));
    const ask = after.ask({ op: "visit.do", visit: stays.visit, command: { verb: "press", key: "Tab" } });
    expect(await ask).toEqual(refused("visit_expired", { reason: "computer_restarted" }));
  });

  test("closes at once when it is told to, whatever it is doing", async () => {
    const on = computer();
    const { run, close } = await on.open();
    const waiting = run({ verb: "waitFor", target: "#never", timeoutMs: 60_000 });
    await Bun.sleep(200);
    expect(await close()).toEqual({ closed: true });
    expect(await waiting).toEqual({ refused: { code: "visit_expired" } });
    expect(isAlive(on.chromes[0]?.pid ?? 0)).toBe(false);
  });
});

describe("what the server may ask of the runner", () => {
  const code = (on: ReturnType<typeof computer>, request: unknown) => errorCode(() => on.ask(request));
  const visit = visitId();

  test("nothing but the verbs there are, made of the parts they have", async () => {
    const on = computer();
    const bad = [
      { verb: "eval", code: "1" },
      { verb: "download", target: "a" },
      { verb: "cookies" },
      { verb: "goto" },
      { verb: "goto", url: ["--help"] },
      { verb: "goto", url: "x".repeat(8001) },
      { verb: "click", target: { role: "button" } },
      { verb: "click", target: { role: "x y", name: "a" } },
      { verb: "fill", target: "input", text: { secret: "password" } },
      { verb: "press", key: "Control+v" },
      { verb: "press", key: "Meta+Shift+c" },
      { verb: "press", key: "F12" },
      { verb: "waitFor", target: "a", timeoutMs: 3_600_000 },
      { verb: "all", target: "a", attributes: "href" },
      { verb: "attr", target: "a", name: "x y" },
      ["goto", HOME],
      "goto",
      null,
    ];
    for (const command of bad)
      expect([command, await code(on, { op: "visit.do", visit, command })]).toEqual([command, "bad_request"]);
  });

  test("no Visit without its sites, by names a person can have approved", async () => {
    const on = computer();
    const lists = [undefined, [], ["*"], ["localhost"], ["10.0.0.1"], ["printer.local"], ["https://shop.example.com"]];
    for (const list of lists)
      expect([list, await code(on, { op: "visit.open", visit: visitId(), app: APP, sites: list })]).toEqual([
        list,
        "bad_request",
      ]);
    const traversal = { op: "visit.open", visit: "../../x", app: APP, sites: ["shop.example.com"] };
    expect(await code(on, traversal)).toBe("bad_request");
    expect(on.chromes).toEqual([]);
  });

  test("nothing while the computer's switch is off, and none opens while it is paused", async () => {
    const on = computer();
    const open = () => code(on, { op: "visit.open", visit: visitId(), app: APP, sites: ["shop.example.com"] });
    on.access.tools.apps = false;
    expect(await open()).toBe("not_allowed");
    expect(await code(on, { op: "visit.do", visit, command: { verb: "press", key: "Tab" } })).toBe("not_allowed");
    // A computer that never heard of it is off.
    on.access.tools.apps = undefined;
    expect(await open()).toBe("not_allowed");
    on.access.tools.apps = true;
    on.pause();
    expect(await open()).toBe("paused");
  });
});

describe.skipIf(!canVisit)("the browser profiles of an app", () => {
  const OTHER = "0199c0de-0000-7000-8000-000000000002";
  type Opened = Awaited<ReturnType<ReturnType<typeof computer>["open"]>>;
  const signIn = async ({ run, close }: Opened) => {
    await run({ verb: "goto", url: `${HOME}/sign-in` });
    await close();
  };
  const who = async ({ run, close }: Opened) => {
    await run({ verb: "goto", url: `${HOME}/who` });
    const { value } = (await run({ verb: "text", target: "p" })) as { value: string };
    await close();
    return value.split("; ").sort().join("; ");
  };
  const shop = ["shop.example.com"];

  test("a Visit finds the sign-in that the one before it left, and nobody else's Visit does", async () => {
    const { open } = computer();
    await signIn(await open(shop, APP, client(1)));
    // The ones a site keeps for a day, and the ones for as long as the browser is open.
    expect(await who(await open(shop, APP, client(1)))).toBe("kept=yes; session=yes");
    expect(await who(await open(shop, APP, client(2)))).toBe("nobody");
    expect(await who(await open(shop, OTHER, client(1)))).toBe("nobody");
    expect(await who(await open(shop, APP))).toBe("nobody");
  });

  test("it is there still once the runner starts again", async () => {
    const first = computer();
    await signIn(await first.open(shop, APP, client(1)));
    await first.visits.shutDown();
    expect(await who(await computer({ home: first.home }).open(shop, APP, client(1)))).toBe("kept=yes; session=yes");
  });
});

describe.skipIf(!canVisit)("which profiles are kept", () => {
  const shop = ["shop.example.com"];
  const others = "0199c0de-0000-7000-8000-000000000002";

  test("one is open in one Visit at a time, and the next is told so", async () => {
    const { open } = computer();
    const first = await open(shop, APP, client(1));
    expect(await open(shop, APP, client(1))).toMatchObject({ busy: true, why: "profile_in_use" });
    expect(await open(shop, others, client(1))).toMatchObject({ opened: true });
    await first.close();
    expect(await open(shop, APP, client(1))).toMatchObject({ opened: true });
  });

  test("past the limit the one used longest ago goes, and never one that is open", async () => {
    let now = 1000;
    const { ask, open } = computer({ keeps: { profiles: 2, bytes: 1e12 }, now: () => now });
    const kept = async () => {
      const { profiles } = (await ask({ op: "visit.profiles", app: APP })) as { profiles: { id: string }[] };
      return profiles.map(({ id }) => id);
    };
    const oldest = await open(shop, APP, client(1));
    const [first] = await kept();
    now += 1000;
    await (await open(shop, APP, client(2))).close();
    const second = (await kept()).find((id) => id !== first);
    now += 1000;
    await (await open(shop, APP, client(3))).close();
    expect(await kept()).toContain(first as string);
    expect(await kept()).not.toContain(second as string);
    await oldest.close();
  });

  test("past the bytes too, as they are counted once a browser closed", async () => {
    let now = 1000;
    const { ask, open } = computer({ keeps: { profiles: 9, bytes: 1 }, now: () => now });
    await (await open(shop, APP, client(1))).close();
    now += 1000;
    expect(await ask({ op: "visit.profiles", app: APP })).toEqual({ profiles: [] });
  });

  test("an app lets go of one by its key, and a person of one by its id, whoever has it open", async () => {
    const { ask, open, home } = computer();
    const gone = await open(shop, APP, client(1));
    await (await open(shop, APP, client(2))).close();
    await (await open(shop, others, client(1))).close();
    expect(await ask({ op: "visit.profile.delete", app: APP, key: client(1) })).toEqual({ deleted: true });
    expect(await gone.run({ verb: "text", target: "p" })).toEqual(refused("visit_expired"));
    expect(await ask({ op: "visit.profile.delete", app: APP, key: client(1) })).toEqual({ deleted: false });
    const { profiles } = (await ask({ op: "visit.profiles", app: APP })) as { profiles: VisitProfile[] };
    expect(profiles).toEqual([{ id: expect.any(String), usedAt: expect.any(String), bytes: expect.any(Number) }]);
    const id = profiles[0]?.id;
    // Another app's word is nothing here.
    expect(await ask({ op: "visit.profile.delete", app: others, id })).toEqual({ deleted: false });
    expect(await ask({ op: "visit.profile.delete", app: APP, id })).toEqual({ deleted: true });
    expect(await ask({ op: "visit.profiles", app: others })).toMatchObject({ profiles: [{}] });
    expect(readdirSync(path.join(home, "visit-profiles")).filter((name) => name !== "profiles.json")).toHaveLength(1);
  });

  test("an app that goes takes all of its own along, and what it has open", async () => {
    const { ask, open, chromes } = computer();
    const one = await open(shop, APP, client(1));
    await (await open(shop, others, client(1))).close();
    expect(await ask({ op: "visit.forget", app: APP })).toEqual({ forgotten: true });
    expect(isAlive(chromes[0]?.pid ?? 0)).toBe(false);
    expect(await one.run({ verb: "text", target: "p" })).toEqual(refused("visit_expired"));
    expect(await ask({ op: "visit.profiles", app: APP })).toEqual({ profiles: [] });
    expect(await ask({ op: "visit.profiles", app: others })).toMatchObject({ profiles: [{}] });
    // Said again, as a server does that didn't hear the first answer.
    expect(await ask({ op: "visit.forget", app: APP })).toEqual({ forgotten: true });
  });

  test("a folder that the list doesn't name goes as the runner starts, and with no list all do", async () => {
    const first = computer();
    await (await first.open(shop, APP, client(1))).close();
    const kept = path.join(first.home, "visit-profiles");
    mkdirSync(path.join(kept, "left-behind"));
    const again = computer({ home: first.home });
    expect(await again.ask({ op: "visit.profiles", app: APP })).toMatchObject({ profiles: [{}] });
    expect(existsSync(path.join(kept, "left-behind"))).toBe(false);
    writeFileSync(path.join(kept, "profiles.json"), "{");
    expect(await computer({ home: first.home }).ask({ op: "visit.profiles", app: APP })).toEqual({ profiles: [] });
    expect(readdirSync(kept)).toEqual(["profiles.json"]);
  });

  test("one that is deleted as it opens is gone all the same", async () => {
    const { ask, open, chromes } = computer();
    const opening = errorCode(() => open(shop, APP, client(1)));
    await waitFor(() => chromes.length === 1);
    expect(await ask({ op: "visit.forget", app: APP })).toEqual({ forgotten: true });
    expect(await opening).toBe("browser_unavailable");
    expect(await ask({ op: "visit.profiles", app: APP })).toEqual({ profiles: [] });
    expect(isAlive(chromes[0]?.pid ?? 0)).toBe(false);
  });

  test("one is named by a digest, and by nothing that would be a folder's or a client's name", async () => {
    const { open } = computer();
    for (const key of ["", "../../home", "Ana Souza"])
      expect(await errorCode(() => open(shop, APP, key))).toBe("bad_request");
  });
});

describe.skipIf(!canVisit)("a password the platform types", () => {
  const shop = ["shop.example.com"];
  const SECRET = 'Tr0ub & "dor"<3é';
  const typed = async (page = "/log-in", on = shop) => {
    const its = computer();
    const visit = await its.open(on);
    await visit.run({ verb: "goto", url: `${HOME}${page}` });
    const type = (target: string, value: string, hosts?: string[]) => its.typeSecret(visit.visit, target, value, hosts);
    const value = async (command: VisitCommand) => ((await visit.run(command)) as { value: unknown }).value;
    return { ...its, ...visit, type, value };
  };

  test("goes into the field, and nothing of the Visit says it again", async () => {
    const { run, type, value } = await typed();
    expect((await type("#pass", SECRET)).answer).toEqual({ value: "shop.example.com" });
    expect(await value({ verb: "text", target: "#echo" })).toBe("you typed •••.");
    expect(await value({ verb: "text", target: "#loud" })).toBe("•••");
    expect(await value({ verb: "text", target: "#coded" })).toBe("•••");
    // What the page itself put elsewhere.
    expect(await value({ verb: "text", target: "#copy" })).toBe("•••");
    expect(await value({ verb: "attr", target: "#to", name: "href" })).toBe("/orders?name=•••");
    expect(await value({ verb: "all", target: "a, p", attributes: ["href"] })).toMatchObject({
      rows: [
        { text: "you typed •••." },
        { text: "•••" },
        { text: "•••" },
        { attributes: { href: "/orders?name=•••" } },
      ],
    });
    const markup = JSON.stringify(await value({ verb: "html", target: "body" }));
    expect(markup).toContain("•••");
    for (const word of ["Tr0ub", "dor", "%26"]) expect(markup).not.toContain(word);
    // For the Visit's whole life, on another page too.
    await run({ verb: "goto", url: `${HOME}/orders?name=${encodeURIComponent(SECRET)}` });
    expect(await value({ verb: "text", target: "#asked" })).toBe('{"name":"•••"}');
    // And in what is refused.
    const { refused: why } = (await run({
      ...{ verb: "goto", url: `https://other.example.net/?q=${encodeURIComponent(SECRET)}` },
    })) as { refused: { what: string } };
    expect(JSON.stringify(why)).not.toContain("Tr0ub");
  });

  test("the field it went into can't be read, whichever way it is asked", async () => {
    const { run, type } = await typed();
    await type("#pass", SECRET);
    await type("#rich", SECRET);
    const masked = refused("field_masked");
    expect(await run({ verb: "text", target: "#pass" })).toEqual(masked);
    expect(await run({ verb: "attr", target: "#pass", name: "value" })).toEqual(masked);
    expect(await run({ verb: "html", target: "#pass" })).toEqual(masked);
    expect(await run({ verb: "all", target: "input", attributes: ["value"] })).toEqual(masked);
    expect(await run({ verb: "text", target: "#rich" })).toEqual(masked);
    // Nor asked about piece by piece: the page put the value in an attribute.
    for (const target of ['#pass[value^="Tr0"]', '[/**/v\\61 lue*="oub"]', ':not([VALUE^="T"])', '[value^="T'])
      expect(await run({ verb: "waitFor", target, timeoutMs: 0 })).toEqual(masked);
    expect(await run({ verb: "text", target: 'a[href^="/orders?name=T"]' })).toEqual(masked);
    // What says nothing of it is found as before.
    expect(await run({ verb: "waitFor", target: 'input[type="password"]' })).toEqual({ value: null });
    expect(await run({ verb: "click", target: "#pass" })).toEqual({ value: null });
  });

  test("no key takes a piece of it away, in its field or wherever the page repeats it", async () => {
    const { run, type, value } = await typed();
    const masked = refused("field_masked");
    for (const field of ["#pass", "#note", "#rich"]) {
      await type(field, SECRET);
      for (const target of [field, "#copy"]) {
        expect(await run({ verb: "click", target })).toEqual({ value: null });
        for (const key of ["Home", "End", "Shift+ArrowLeft", "Tab"])
          expect(await run({ verb: "press", key })).toEqual({ value: null });
        await run({ verb: "click", target });
        for (const key of ["Backspace", "Control+Backspace", "x", "Space"])
          expect(await run({ verb: "press", key })).toEqual(masked);
        await run({ verb: "press", key: "Home" });
        expect(await run({ verb: "press", key: "Delete" })).toEqual(masked);
        await run({ verb: "press", key: "Shift+ArrowRight" });
        // Chrome itself cuts nothing out of a password's field.
        const cuts = await run({ verb: "press", key: "Shift+Delete" });
        expect(cuts).toEqual(target === "#pass" ? { value: null } : masked);
      }
      expect(await value({ verb: "text", target: "#echo" })).toBe("you typed •••.");
      const markup = String(await value({ verb: "html", target: "body" }));
      for (const piece of ["Tr0u", "dor", "3é"]) expect(markup).not.toContain(piece);
    }
    // Nor its arrows, where a field has some.
    for (const [target, secret] of [
      ["#pin", "482913"],
      ["#day", "2026-12-24"],
    ] as const) {
      await type(target, secret);
      await run({ verb: "click", target });
      for (const key of ["ArrowUp", "ArrowDown", "Backspace", "7"])
        expect(await run({ verb: "press", key })).toEqual(masked);
      expect(await value({ verb: "text", target: "#echo" })).toBe("you typed •••.");
    }
    // Its own words the app types over it, and what it typed the page may say. The field stays closed.
    for (const target of ["#pass", "#rich", "#copy"]) {
      expect(await run({ verb: "fill", target, text: "abc" })).toEqual({ value: null });
      expect(await value({ verb: "text", target: "#echo" })).toBe("you typed abc.");
      expect(await run({ verb: "press", key: "Backspace" })).toEqual({ value: null });
      expect(await value({ verb: "text", target: "#echo" })).toBe("you typed ab.");
    }
    expect(await run({ verb: "text", target: "#pass" })).toEqual(masked);
    // A box around one that a person writes in has its words among its own.
    expect(await run({ verb: "text", target: "#f" })).toEqual(masked);
    expect(await run({ verb: "all", target: "form", attributes: [] })).toEqual(masked);
    expect(String(await value({ verb: "html", target: "#f" }))).toContain('<div id="rich"></div>');
  });

  test("takes any kind of field, and masks what the field made of it", async () => {
    const { run, type, value } = await typed();
    for (const [target, secret] of [
      ["#user", "maria.lima"],
      ["#note", "two\nlines"],
      ["#day", "2026-12-24"],
    ] as const) {
      expect((await type(target, secret)).answer).toEqual({ value: "shop.example.com" });
      expect(await value({ verb: "text", target: "#echo" })).toBe("you typed •••.");
    }
    await type("#tax", "12345678909");
    expect(await value({ verb: "text", target: "#echo" })).toBe("you typed •••.");
    await type("#short", "abcdefgh");
    expect(await value({ verb: "text", target: "#copy" })).toBe("•••");
    expect((await type("#list", "abcd")).answer).toEqual(refused("invalid_input", { reason: "not_a_field" }));
    // The form takes it as if a person had typed it.
    await run({ verb: "press", key: "Enter" });
  });

  test("only on a page of the account's hosts, and it stays on that page", async () => {
    const other = await typed("/log-in", ["shop.example.com", "other.example.com"]);
    expect((await other.type("#pass", SECRET, ["other.example.com"])).answer).toEqual(
      refused("host_not_approved", { what: "shop.example.com", reason: "account" }),
    );
    expect(await other.value({ verb: "text", target: "#echo" })).toBe("");
    // A page that goes elsewhere as the field is found: typed whole into one page, never half into each.
    const moving = await typed("/moves");
    expect((await moving.type("#pass", SECRET)).answer).toEqual({ value: "shop.example.com" });
  });

  test("one too short to be masked is refused", async () => {
    const { type, value } = await typed();
    expect((await type("#pass", "abc")).answer).toEqual(refused("invalid_input", { reason: "too_short" }));
    expect(await value({ verb: "text", target: "#echo" })).toBe("");
  });

  test("its box opens once, for that Visit and those hosts", async () => {
    const { ask, open, type, run } = await typed();
    const { command } = await type("#pass", SECRET);
    expect(await errorCode(() => run(command as VisitCommand))).toBe("bad_request");
    const { vaultKey } = (await ask({ op: "visit.key", visit: (await open()).visit })) as {
      vaultKey: { keyId: string };
    };
    expect(await errorCode(() => run({ ...command, keyId: vaultKey.keyId } as VisitCommand))).toBe("bad_request");
    expect(await errorCode(() => ask({ op: "visit.key", visit: visitId() }))).toBe("not_found");
  });

  test("a profile that is kept has nothing of it", async () => {
    const { home, ask, open, typeSecret } = computer();
    const { visit, run, close } = await open(shop, APP, client(1));
    await run({ verb: "goto", url: `${HOME}/log-in` });
    await typeSecret(visit, "#user", "maria.lima.77");
    await typeSecret(visit, "#pass", "correct-horse");
    // Sent as an address, which a browser writes down in more places than one.
    await ask({ op: "visit.do", visit, command: { verb: "press", key: "Enter" } });
    expect(await run({ verb: "text", target: "#asked" })).toEqual({ value: '{"name":"•••"}' });
    await close();
    for (const word of ["maria.lima.77", "correct-horse"])
      expect(Bun.spawnSync(["grep", "-rla", word, home]).stdout.toString()).toBe("");
  });
});
