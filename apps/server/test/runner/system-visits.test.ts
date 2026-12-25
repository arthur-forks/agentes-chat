import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { spawn, spawnSync } from "node:child_process";
import type { EventEmitter } from "node:events";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { PassThrough } from "node:stream";
import type { MachineRequest, RunnerFrame } from "@agenteschat/adapters/machine-protocol";
import { sealSecret, visitSecretAad } from "@agenteschat/adapters/secret-box";
import type { VisitCommand } from "@agenteschat/adapters/visits";
import { makeCertificate } from "../../../../packages/engine/test/certificate-files";
import { AGENT_USERS_FILE, type AgentUser, readAgentUsers } from "../../runner/agent-users";
import type { OwnChrome } from "../../runner/browser";
import { type HandlerContext, handleRequest } from "../../runner/handlers";
import { Supervisor, type WorkerProcess, type WorkerState } from "../../runner/supervisor";
import { appsWithLeft, SystemVisits } from "../../runner/system-visits";
import { CertificateStores } from "../../runner/visit-certificates";
import { runAppWorker } from "../../runner/worker";
import { errorCode, removeDirs, tempDir, waitFor } from "./helpers";
import { type Shown, sealShown } from "./visit-computer";
import { serveFiles } from "./visit-server";
import { CHROME, canShowCertificates, canVisit, html, serveCertificateSites, serveSites } from "./visit-sites";

/**
 * System mode (ADR 0411 §7, ADR 0057), with root's half and each app's worker as they are, joined by pipes: what
 * a real computer adds is the user each worker runs as, which `agent-users.test.ts` holds.
 */
setDefaultTimeout(60_000);

const SHOP = "https://shop.example.com";
const APP = "0199c0de-0000-7000-8000-00000000a001";
const OTHER = "0199c0de-0000-7000-8000-00000000a002";
const ANA = { id: "a1b2c3d4-0000-4000-8000-000000000001", handle: "ana" };
const client = (n: number) => new Bun.CryptoHasher("sha256").update(String(n)).digest("hex");
const USERS: AgentUser[] = [
  { id: ANA.id, user: "ag-a1b2c3d4", uid: 21000 },
  { id: APP, user: "app-0000a001", uid: 21001 },
  { id: OTHER, user: "app-0000a002", uid: 21002 },
];

const signed = canShowCertificates ? serveCertificateSites() : undefined;
const sites = canVisit
  ? serveSites(
      {
        "/sign-in": () => new Response("<p>in</p>", { headers: { "set-cookie": "session=yes; Secure; Path=/" } }),
        "/who": (request) => html(`<p>${request.headers.get("cookie") ?? "nobody"}</p><input id="pass">`),
        "/files": () =>
          html(`<a href="/invoice">Invoice</a><input id="file" type="file"><p id="has"></p>
          <script>file.onchange = async () => { has.textContent = file.files[0].name + ": " + (await file.files[0].text()); }</script>`),
        "/invoice": () =>
          new Response("Forty lamps", { headers: { "content-disposition": "attachment; filename=may.csv" } }),
        "/never": () => new Promise<Response>(() => {}),
      },
      undefined,
      signed,
    )
  : null;
const server = serveFiles();
const NAME = "EXAMPLE LTDA:11222333000181";
let shown: Shown;
beforeAll(() => {
  if (canShowCertificates)
    shown = { made: makeCertificate({ name: `/CN=${NAME}` }), name: NAME, hosts: ["tax.example.org"] };
});
const dirs: string[] = [];
const ends: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const end of ends.splice(0)) await end();
  removeDirs(dirs);
});
afterAll(() => Promise.all([sites?.stop(), signed?.stop(), server.stop()]));

interface Started extends WorkerProcess {
  user: AgentUser;
  /** An agent's: what it says to root. */
  say(frame: Record<string, unknown>): void;
  chromes: OwnChrome[];
  isGone: boolean;
  /** `asProcesses`. */
  pid?: number;
}

interface Setup {
  atOnce?: number;
  now?: () => number;
  sweepMs?: number;
  /** Another run of the runner on this one. */
  home?: string;
  /** Each app's worker is a process, which can be killed. */
  asProcesses?: true;
  /** The look at each user that a runner begins with is over. */
  checked?: Promise<void>;
}
function computer({
  atOnce = 4,
  now = Date.now,
  sweepMs = 60_000,
  checked,
  asProcesses,
  home = tempDir("system-visits-"),
}: Setup = {}) {
  dirs.push(home);
  writeFileSync(path.join(home, AGENT_USERS_FILE), JSON.stringify(USERS));
  const up: RunnerFrame[] = [];
  const started: Started[] = [];
  const removed: string[] = [];
  const state: WorkerState = {
    access: { folders: [], tools: { claude: false, codex: false, commands: false, browser: true, apps: true } },
    paused: { paused: false },
    limits: { maxConcurrentTasks: 3, taskMaxSeconds: 3600, brainIdleMinutes: 10, brainMaxProcesses: 3 },
  };
  const homeOf = (user: AgentUser) => path.join(home, "homes", user.user);

  const start = (user: AgentUser): Started => {
    const [stdin, stdout] = [new PassThrough(), new PassThrough()];
    const chromes: OwnChrome[] = [];
    const say = (frame: Record<string, unknown>) => void stdout.write(`${JSON.stringify(frame)}\n`);
    const one: Started = {
      ...{ user, stdin, stdout, say, chromes, isGone: false },
      exited: Promise.resolve(),
      kill: () => void stdin.end(),
    };
    started.push(one);
    if (user.user.startsWith("app-") && asProcesses) {
      const its = {
        appId: user.id,
        home: path.join(home, "workers", user.user),
        dir: homeOf(user),
        ports: sites?.ports(),
      };
      const worker = spawn(
        process.execPath,
        [path.join(import.meta.dir, "visit-worker-process.ts"), JSON.stringify(its)],
        {
          stdio: ["pipe", "pipe", "ignore"],
        },
      );
      stdin.pipe(worker.stdin);
      worker.stdout.pipe(stdout);
      worker.stdin.on("error", () => {});
      one.pid = worker.pid;
      one.exited = new Promise((done) => (worker as unknown as EventEmitter).once("exit", () => done(0)));
    } else if (user.user.startsWith("app-")) {
      const open = sites?.startChrome();
      one.exited = runAppWorker({
        ...{ appId: user.id, home: path.join(home, "workers", user.user), dir: homeOf(user) },
        ...{ input: stdin, output: stdout, log: () => {} },
        browser: {
          chrome: () => CHROME,
          async startChrome(...asked) {
            const chrome = await (open?.(asked[0], asked[1], asked[2], asked[3]) ??
              Promise.reject(new Error("no Chrome")));
            chromes.push(chrome);
            return chrome;
          },
        },
        visits: { lookup: async () => ["203.0.113.7"], isPublic: () => true },
      });
    } else {
      one.exited = new Promise((resolve) => stdin.on("end", () => resolve(0)));
      stdin.resume();
      say({ type: "hello", token: "", version: "0", protocol: 128, os: "linux", arch: "x64" });
    }
    void one.exited.then(() => (one.isGone = true));
    return one;
  };

  let visits: SystemVisits | null = null;
  const userOf = (id: string) => {
    const user = USERS.find((one) => one.id === id);
    if (!user) throw new Error("nobody");
    return user;
  };
  const supervisor = new Supervisor({
    ...{ home, token: "agm_x", server: server.url, start, log: () => {} },
    send: (frame) => up.push(frame) > 0,
    state: () => state,
    user: (agent) => userOf(agent.id),
    apps: {
      user: userOf,
      ended: (app, visit, reason) => visits?.said(app, visit, reason),
      workerGone: (app) => visits?.workerGone(app),
    },
    browsersChanged: () => visits?.makeWay(),
    ...(checked ? { prepareExisting: () => () => checked } : {}),
  });
  visits = new SystemVisits({
    ...{ workers: supervisor, atOnce, log: () => {}, now, sweepMs },
    users: {
      has: (app) => readAgentUsers(home).some(({ id }) => id === app),
      withLeft: () => appsWithLeft(readAgentUsers(home), homeOf),
      async remove(app) {
        expect(started.filter(({ user }) => user.id === app).every(({ isGone }) => isGone)).toBe(true);
        removed.push(app);
        const left = readAgentUsers(home).filter(({ id }) => id !== app);
        writeFileSync(path.join(home, AGENT_USERS_FILE), JSON.stringify(left));
        removeDirs([homeOf(userOf(app))]);
      },
    },
  });
  ends.push(async () => {
    await visits?.shutDown();
    await supervisor.close(5000);
  });
  if (checked) supervisor.boot();
  supervisor.attach();
  let isManaged = false;
  const context = {
    ...{ workspaceReal: home, exec: true, token: "agm_x", visits, workers: supervisor },
    ...{ systemMode: () => true, access: () => state.access, isManaged: () => isManaged },
  } as unknown as HandlerContext;
  const ask = (request: unknown) =>
    handleRequest(context, request as MachineRequest, { signal: new AbortController().signal, output: () => {} });
  const open = async (app = APP, key?: string, shown?: Shown) => {
    const visit = crypto.randomUUID();
    const certificate = shown && (await sealShown(ask, { visit, app }, shown));
    const asked = {
      ...{ op: "visit.open", visit, app, sites: ["shop.example.com", "*.example.org"], ...(key ? { key } : {}) },
      ...(certificate ? { certificate } : {}),
    };
    const opened = (await ask(asked)) as { opened?: true; busy?: true; why?: string };
    const run = (command: VisitCommand) => ask({ op: "visit.do", visit, command });
    return { visit, ...opened, run, close: () => ask({ op: "visit.close", visit }) };
  };
  const workersOf = (id: string) => started.filter(({ user }) => user.id === id);
  const agent = async () => {
    void supervisor.agentReady(ANA, new AbortController().signal).catch(() => {});
    await waitFor(() => workersOf(ANA.id).length > 0);
    return workersOf(ANA.id)[0] as Started;
  };
  const setManaged = (is: boolean) => (isManaged = is);
  return { home, up, state, started, removed, supervisor, ask, open, workersOf, agent, homeOf, setManaged, visits };
}
/** What root heard from a worker by now may still be in the pipe. */
async function until(isSo: () => Promise<boolean>) {
  for (let tries = 0; !(await isSo()); tries++) {
    if (tries > 200) throw new Error("it never came to be");
    await Bun.sleep(10);
  }
}
const EXPIRED = (reason?: string) => ({ refused: { code: "visit_expired", ...(reason ? { reason } : {}) } });

describe.skipIf(!canVisit)("Visits where each app is a user of its own", () => {
  test("an app's browser runs in the app's worker, on profiles in that user's home alone", async () => {
    const { home, ask, open, workersOf, homeOf, up } = computer();
    const first = await open(APP, client(1));
    expect(first.opened).toBe(true);
    await first.run({ verb: "goto", url: `${SHOP}/sign-in` });
    await first.close();
    const again = await open(APP, client(1));
    await again.run({ verb: "goto", url: `${SHOP}/who` });
    expect(await again.run({ verb: "text", target: "p" })).toEqual({ value: "session=yes" });
    // The same key of another app is another profile, in another home.
    const theirs = await open(OTHER, client(1));
    await theirs.run({ verb: "goto", url: `${SHOP}/who` });
    expect(await theirs.run({ verb: "text", target: "p" })).toEqual({ value: "nobody" });
    expect(workersOf(APP)).toHaveLength(1);
    expect(workersOf(OTHER)).toHaveLength(1);
    for (const { user } of [...workersOf(APP), ...workersOf(OTHER)])
      expect(readdirSync(path.join(homeOf(user), "visit-profiles")).length).toBeGreaterThan(1);
    // Root keeps none of it.
    expect(existsSync(path.join(home, "visit-profiles"))).toBe(false);
    expect(await ask({ op: "visit.profiles", app: APP })).toMatchObject({ profiles: [{ bytes: expect.any(Number) }] });
    expect(up.filter(({ type }) => type !== "workers.changed")).toEqual([]);
  });

  test("a password crosses root sealed, and is typed by the app's worker", async () => {
    const { ask, open, started } = computer();
    const { visit, run } = await open();
    await run({ verb: "goto", url: `${SHOP}/who` });
    const seen: string[] = [];
    started[0]?.stdin instanceof PassThrough && started[0].stdin.on("data", (data) => seen.push(String(data)));
    const { vaultKey } = (await ask({ op: "visit.key", visit })) as { vaultKey: { keyId: string; publicKey: string } };
    const { keyId, publicKey } = vaultKey;
    const hosts = ["shop.example.com"];
    const box = await sealSecret(publicKey, "correct-horse", visitSecretAad({ keyId, visit, hosts }));
    const typed = await run({ verb: "fillSecret", target: "#pass", hosts, keyId, box } as VisitCommand);
    expect(typed).not.toHaveProperty("refused");
    expect(await run({ verb: "attr", target: "#pass", name: "value" })).toMatchObject({
      refused: { code: "field_masked" },
    });
    expect(seen.join("")).toContain(keyId);
    expect(seen.join("")).not.toContain("correct-horse");
  });

  test("whoever has the page instead of the code does it in the app's worker too", async () => {
    const { ask, open } = computer();
    const { visit, run } = await open();
    await run({ verb: "goto", url: `${SHOP}/who` });
    const hold = (by: string) => ask({ op: "visit.hold", visit, by });
    const see = () => ask({ op: "visit.drive", visit, drive: { does: "see" } });
    expect(await errorCode(see)).toBe("bad_request");
    expect(await hold("agent")).toEqual({ held: true });
    expect(await see()).toMatchObject({ screen: { url: `${SHOP}/who`, text: expect.stringContaining("nobody") } });
    expect(await ask({ op: "visit.look", visit })).toMatchObject({ look: { host: "shop.example.com" } });
    expect(await errorCode(() => ask({ op: "visit.hand", visit, events: [] }))).toBe("bad_request");
    await hold("person");
    expect(await ask({ op: "visit.hand", visit, events: [] })).toEqual({ did: true });
    await ask({ op: "visit.close", visit });
    expect(await see()).toEqual({ gone: true });
    expect(await ask({ op: "visit.hand", visit, events: [] })).toEqual({ gone: true });
    expect(await ask({ op: "visit.look", visit })).toEqual({ gone: true });
    expect(await hold("code")).toEqual({ held: false });
  });

  test("a file goes through root, which alone has the computer's token, and nothing of it stays", async () => {
    const { ask, open, homeOf, workersOf } = computer();
    const { visit, run } = await open();
    await run({ verb: "goto", url: `${SHOP}/files` });
    const made = await run({ verb: "download", from: "a", most: 1000 });
    expect(made).toEqual({ value: { file: expect.any(String), name: "may.csv", size: 11 } });
    const { file } = (made as { value: { file: string } }).value;
    const to = server.waits(4);
    expect(await ask({ op: "visit.send", visit, file, to })).toEqual({ sent: true });
    expect(String(server.whatCame(to.id))).toBe("Forty lamps");
    expect(server.partsOf(to.id)).toEqual([4, 4, 3]);
    const offered = await server.offers("list.txt", new TextEncoder().encode("ten chairs"));
    expect(await run({ verb: "upload", target: "#file", file: offered })).not.toHaveProperty("refused");
    await until(async () => {
      const says = await run({ verb: "text", target: "#has" });
      return Bun.deepEquals(says, { value: "list.txt: ten chairs" });
    });
    expect(server.strangers).toEqual([]);
    const [worker] = workersOf(APP);
    const left = readdirSync(homeOf(worker?.user as AgentUser), { recursive: true }).map(String);
    expect(left.filter((one) => /may\.csv|list\.txt/.test(one) || one.endsWith(file))).toEqual([]);
  });

  test("root sends and fetches for an app's worker only what the server asked of that worker", async () => {
    const { ask, open, workersOf } = computer();
    const [mine, theirs] = [await open(), await open(OTHER)];
    const worker = workersOf(OTHER)[0] as Started;
    // Both wait for their pages, with the server's requests in flight.
    const waits = [mine, theirs].map(({ run }) => run({ verb: "goto", url: `${SHOP}/never` }));
    const [toMine, toTheirs] = [server.waits(4), server.waits(4)];
    const offered = await server.offers("list.txt", new TextEncoder().encode("mine"));
    const asked = [
      ask({ op: "visit.send", visit: mine.visit, file: crypto.randomUUID(), to: toMine }),
      ask({ op: "visit.send", visit: theirs.visit, file: crypto.randomUUID(), to: toTheirs }),
      mine.run({ verb: "upload", target: "#file", file: offered }),
    ];
    await Bun.sleep(50);
    const before = server.asked.length;
    const heard: string[] = [];
    (worker.stdin as PassThrough).on("data", (data) => heard.push(String(data)));
    const says = (uploadId: string, step: string, data = "abcd") => {
      worker.say({ type: "upload.chunk", uploadId, data: Buffer.from(data).toString("base64") });
      worker.say({ type: "upload.end", uploadId, contentType: "", name: "", sha256: "", step });
    };
    says(toMine.id, "1");
    says(crypto.randomUUID(), "1");
    says(toTheirs.id, "../../../pulls");
    worker.say({ type: "pull.start", pullId: offered.pull });
    await until(
      async () =>
        heard
          .join("")
          .split("\n")
          .filter((line) => /upload\.reply|pull\.end/.test(line)).length === 4,
    );
    says(toTheirs.id, "1", "too much for a part");
    await until(async () => heard.join("").includes("larger than 4 bytes"));
    expect(server.asked.slice(before)).toEqual([]);
    says(toTheirs.id, "1");
    await until(async () => server.asked.length > before);
    expect(server.asked.slice(before)).toEqual([`PUT /api/machines/visit-files/${toTheirs.id}/parts/1`]);
    await Promise.all([mine.close(), theirs.close()]);
    await Promise.allSettled([...waits, ...asked]);
  });

  test("agents' browsers go first: a Visit closes for theirs, and none opens where they fill the computer", async () => {
    const { open, agent } = computer({ atOnce: 2 });
    const first = await open();
    const second = await open(OTHER);
    expect([first.opened, second.opened]).toEqual([true, true]);
    expect(await open(OTHER)).toMatchObject({ busy: true });
    await second.run({ verb: "goto", url: `${SHOP}/who` });
    const ana = await agent();
    ana.say({ type: "browser.open", open: 1 });
    // The one that waited longest, and its next command is told why.
    await until(async () => Bun.deepEquals(await first.run({ verb: "text", target: "p" }), EXPIRED("made_way")));
    expect(await second.run({ verb: "text", target: "p" })).toEqual({ value: "nobody" });
    expect(await open()).toMatchObject({ busy: true });
    ana.say({ type: "browser.open", open: 0 });
    await until(async () => (await open()).opened === true);
  });

  test("what an app's worker says is taken for its own Visits alone", async () => {
    const { open, workersOf, up } = computer();
    const mine = await open();
    const theirs = await open(OTHER);
    const [worker] = workersOf(OTHER);
    worker?.say({ type: "visit.ended", visit: mine.visit, reason: "idle" });
    worker?.say({ type: "browser.open", open: 9 });
    worker?.say({ type: "task.done", taskId: "t", exitCode: 0 });
    worker?.say({ type: "mcp.call", callId: "c", taskId: "t", tool: "x", args: {}, token: "t" });
    await theirs.run({ verb: "goto", url: `${SHOP}/who` });
    expect(await mine.run({ verb: "goto", url: `${SHOP}/who` })).not.toHaveProperty("refused");
    expect(up).toEqual([]);
  });

  test("a worker that dies takes its Visits, and the next one starts it again", async () => {
    const { open, workersOf } = computer();
    const visit = await open(APP, client(1));
    workersOf(APP)[0]?.kill();
    await waitFor(() => workersOf(APP)[0]?.isGone === true);
    expect(await visit.run({ verb: "text", target: "p" })).toEqual(EXPIRED("browser_gone"));
    expect(await open(APP, client(1))).toMatchObject({ opened: true });
    expect(workersOf(APP)).toHaveLength(2);
  });

  test("what a Visit left on the computer goes when its worker dies, and when the runner starts again", async () => {
    const { home, open, supervisor, workersOf, homeOf } = computer();
    const user = USERS.find(({ id }) => id === APP) as AgentUser;
    const folder = path.join(homeOf(user), "visits");
    const leaves = () => {
      mkdirSync(path.join(folder, "gone", "files"), { recursive: true });
      writeFileSync(path.join(folder, "gone", "files", "may.csv"), "Forty lamps");
    };
    await open();
    leaves();
    workersOf(APP)[0]?.kill();
    await waitFor(() => workersOf(APP).length === 2 && !existsSync(path.join(folder, "gone")), 15_000);
    await supervisor.close(5000);
    leaves();
    const next = computer({ home });
    next.visits.start();
    await waitFor(() => !existsSync(path.join(folder, "gone")));
    // An app that left nothing gets no worker for it.
    expect(next.started.map(({ user }) => user.id)).toEqual([APP]);
  });

  test("a worker with no Visit for a while ends", async () => {
    let at = Date.now();
    const { open, workersOf } = computer({ now: () => at, sweepMs: 20 });
    const visit = await open();
    at += 11 * 60_000;
    await Bun.sleep(100);
    expect(workersOf(APP)[0]?.isGone).toBe(false);
    await visit.close();
    at += 11 * 60_000;
    await waitFor(() => workersOf(APP)[0]?.isGone === true);
    expect(await open()).toMatchObject({ opened: true });
  });

  test("an app that goes takes its user along, with what it has open, and leaves the others' alone", async () => {
    const { ask, open, removed, workersOf } = computer();
    const visit = await open(APP, client(1));
    const theirs = await open(OTHER, client(1));
    expect(await ask({ op: "visit.forget", app: APP })).toEqual({ forgotten: true });
    expect(removed).toEqual([APP]);
    for (const { chromes } of workersOf(APP)) for (const { exited } of chromes) await exited;
    expect(await visit.run({ verb: "text", target: "p" })).toEqual(EXPIRED("browser_gone"));
    expect(await theirs.run({ verb: "goto", url: `${SHOP}/who` })).not.toHaveProperty("refused");
    // Asked again of an app with no user here, nobody makes one to say so.
    expect(await ask({ op: "visit.forget", app: APP })).toEqual({ forgotten: true });
    expect(await ask({ op: "visit.profiles", app: APP })).toEqual({ profiles: [] });
    expect(removed).toHaveLength(1);
    expect(workersOf(APP)).toHaveLength(1);
  });

  test("nothing asked of an app that goes brings its user back", async () => {
    const { promise: checked, resolve: check } = Promise.withResolvers<void>();
    const { ask, removed, workersOf } = computer({ checked });
    const asked = Promise.allSettled([
      ask({ op: "visit.profile.delete", app: APP, key: client(1) }),
      ask({ op: "visit.profiles", app: APP }),
    ]);
    const going = ask({ op: "visit.forget", app: APP });
    const later = ask({ op: "visit.profiles", app: APP });
    await Bun.sleep(20);
    check();
    await asked;
    expect(await going).toEqual({ forgotten: true });
    expect(await later).toEqual({ profiles: [] });
    expect(removed).toEqual([APP]);
    expect(workersOf(APP).every(({ isGone }) => isGone)).toBe(true);
  });

  test("the owner's switch holds here too, but on the managed computer, which has none", async () => {
    const { state, ask, open, setManaged } = computer();
    state.access.tools.apps = false;
    expect(await errorCode(() => open())).toBe("not_allowed");
    setManaged(true);
    const visit = await open();
    expect(visit.opened).toBe(true);
    expect(await ask({ op: "visit.close", visit: visit.visit })).toEqual({ closed: true });
  });
});

describe.skipIf(!canShowCertificates)("a certificate's key on a computer in system mode", () => {
  const user = USERS.find(({ id }) => id === APP) as AgentUser;
  /** What is anywhere of the keys of this app's Visits. */
  const keysIn = (home: string) =>
    new CertificateStores({ home: path.join(home, "homes", user.user), log: () => {} })
      .all()
      .flatMap((folder) => readdirSync(folder, { recursive: true }).map(String))
      .filter((one) => /key4\.db$|\.p12$/.test(one));
  /** The Chromes on this computer's homes, by the profile in their command line. */
  const chromesOf = (home: string) =>
    spawnSync("ps", ["-eo", "pid=,args="], { encoding: "utf8" })
      .stdout.split("\n")
      .filter((line) => line.includes(`--user-data-dir=${home}`) && !line.includes("--type="))
      .map((line) => Number.parseInt(line, 10));

  test("crosses root sealed, and is there for as long as the Visit is", async () => {
    const { home, open, workersOf } = computer();
    const heard: string[] = [];
    const visit = await open(APP, client(1));
    workersOf(APP)[0]?.stdin.on?.("data", (piece: Buffer) => heard.push(piece.toString()));
    await visit.close();
    const { run, close } = await open(APP, client(1), shown);
    await run({ verb: "goto", url: "https://tax.example.org/" });
    expect(await run({ verb: "text", target: "h1" })).toEqual({ value: NAME });
    expect(keysIn(home)).toEqual([expect.stringContaining("key4.db")]);
    expect(heard.join("")).toContain("tax.example.org");
    expect(heard.join("")).not.toContain(NAME);
    await close();
    expect(keysIn(home)).toEqual([]);
  });

  test("is gone once its Chrome is killed, its worker is, or the runner with both", async () => {
    const { home, open, workersOf, visits, supervisor } = computer({ asProcesses: true });
    const isThere = () => expect([keysIn(home).length, chromesOf(home).length]).toEqual([1, 1]);
    const isGone = () => keysIn(home).length + chromesOf(home).length === 0;

    const first = await open(APP, client(1), shown);
    isThere();
    process.kill(chromesOf(home)[0] as number, "SIGKILL");
    await waitFor(isGone, 10_000);
    expect(await first.run({ verb: "text", target: "p" })).toEqual(EXPIRED("browser_gone"));

    await open(APP, client(1), shown);
    isThere();
    process.kill(workersOf(APP)[0]?.pid as number, "SIGKILL");
    await waitFor(isGone, 15_000);
    expect(workersOf(APP)).toHaveLength(2);

    await open(APP, client(1), shown);
    isThere();
    // Nobody is there to clean up after this one.
    await visits.shutDown();
    process.kill(workersOf(APP)[1]?.pid as number, "SIGKILL");
    await waitFor(() => workersOf(APP)[1]?.isGone === true);
    isThere();
    await supervisor.close(5000);
    computer({ home, asProcesses: true }).visits.start();
    await waitFor(isGone, 15_000);
  });
});
