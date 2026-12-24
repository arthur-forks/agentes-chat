/**
 * The App sandbox's real service, called from where the server stands (ADR 0402): what the engine may count on, the same
 * tests the fake passes, and what hostile JavaScript finds inside the isolate. attack.test.ts takes on the layers
 * outside it.
 *
 * Only `scripts/app-sandbox-test.sh` runs it (APP_SANDBOX_TEST_URL): it needs the service, on Linux.
 */
import { afterAll, describe, expect, test } from "bun:test";
import {
  APP_COMPATIBILITY_DATE,
  APP_COMPATIBILITY_FLAGS,
  type AppCall,
  type AppProgram,
  type AppSandbox,
  createAppSandbox,
} from "@agenteschat/adapters/app-sandbox";
import { appSandboxContract, toolCall, usedUntilNow } from "../../../../packages/adapters/test/app-sandbox-contract";
import { appSocketContract } from "../../../../packages/adapters/test/app-socket-contract";

const url = process.env.APP_SANDBOX_TEST_URL;
let made: AppSandbox | undefined;
const sandbox = () => (made ??= createAppSandbox({ url: url as string }));
afterAll(() => made?.close());

if (url) appSandboxContract("the App sandbox's service", sandbox);
if (url) appSocketContract("the sockets of the App sandbox's service", sandbox);

describe.skipIf(!url)("a workspace is suspended", () => {
  const theirs = (orgId: string) => ({ ...toolCall("").version, orgId });
  const SUSPENDED = { ok: false, error: { code: "stopping", reason: "suspended", retryable: true } };
  const processes = async () => {
    const status = await sandbox().status();
    return status.state === "unreachable" ? -1 : status.processes;
  };

  test("what another server runs of it ends too: a call, a loop that lets go of nothing, work left after its call", async () => {
    const other = createAppSandbox({ url: url as string });
    const orgId = `org-${crypto.randomUUID()}`;
    const code = `let beats = 0;
      const does = {
        waits: () => new Promise((done) => setTimeout(done, 25_000)),
        loops: () => { const until = Date.now() + 25_000; while (Date.now() < until) beats++; },
        leaves: () => { setInterval(() => beats++, 10); return "left"; },
      };
      export default { call: ({ name }) => does[name]() };`;
    const before = await processes();
    const run = (name: string) => other.call(toolCall(name, {}, { code, version: theirs(orgId) }));
    expect(await run("leaves")).toMatchObject({ value: "left" });
    const cut = [run("waits"), run("loops")];
    while ((await processes()) < before + 3) await Bun.sleep(20);
    await Bun.sleep(300);
    const from = performance.now();
    expect(await sandbox().suspend([orgId])).toBe(true);
    // Gone as it answers, not on their way out.
    expect(await processes()).toBeLessThanOrEqual(before);
    for (const answer of await Promise.all(cut)) expect(answer).toMatchObject(SUSPENDED);
    expect(performance.now() - from).toBeLessThan(3000);
    await other.close();
  }, 40_000);
});

describe.skipIf(!url)("what an app computes is counted (ADR 0413)", () => {
  const code = `const spin = (ms) => { const until = Date.now() + ms; while (Date.now() < until); };
    export default { async call({ name, input }) {
      for (let i = 0; i < 6; i++) { spin(100); await new Promise((done) => setTimeout(done, 100)); }
      return "computed";
    } };`;
  const cpuOf = (used: Awaited<ReturnType<AppSandbox["used"]>>, { appId }: { appId: string }) =>
    used?.apps.find((one) => one.appId === appId)?.cpuMs ?? 0;

  test("as it goes, before its call ends: a Listener's copy may run for days", async () => {
    const busy = toolCall("spins", {}, { code, kind: "listener" });
    let kept = await usedUntilNow(sandbox());
    const called = sandbox().call(busy);
    const read: number[] = [];
    let isOver = false;
    void called.then(() => {
      isOver = true;
    });
    while (!isOver) {
      await Bun.sleep(300);
      const now = await sandbox().used(kept);
      if (!now) throw new Error("the App sandbox is gone");
      read.push(cpuOf(now, busy.version));
      kept = now;
    }
    expect(await called).toMatchObject({ value: "computed" });
    // Its clock is the wall's, so a busy machine gives it less: half of the 0.6 s it looped for, and in several readings.
    expect(read.reduce((all, ms) => all + ms, 0)).toBeGreaterThan(300);
    expect(read.filter((ms) => ms > 0).length).toBeGreaterThan(1);
  }, 20_000);

  test("and to the end of a process that was ended in between", async () => {
    const orgId = `org-${crypto.randomUUID()}`;
    const its = toolCall("spins", {}, { code });
    const version = { ...its.version, orgId };
    const kept = await usedUntilNow(sandbox());
    const cut = sandbox().call({ ...its, version });
    await Bun.sleep(900);
    await sandbox().suspend([orgId]);
    await cut;
    expect(cpuOf(await sandbox().used(kept), version)).toBeGreaterThan(100);
  }, 20_000);
});

describe.skipIf(!url)("hostile JavaScript in an app", () => {
  /** What an app's `call` gives for `code`, a function's body. */
  const run = async (code: string, more: Partial<AppCall> = {}) => {
    const answer = await sandbox().call(
      toolCall("run", undefined, { code: `export default { async call() { ${code} } };`, ...more }),
    );
    return answer.ok ? answer.value : answer.error;
  };
  /** Each of these, tried: what it gave, or null where it threw. */
  const tries = (attempts: Record<string, string>, more?: Partial<AppCall>) =>
    run(
      `const got = {};
       ${Object.entries(attempts)
         .map(
           ([name, code]) =>
             `try { got[${JSON.stringify(name)}] = await (async () => { ${code} })() ?? null; } catch { got[${JSON.stringify(name)}] = null; }`,
         )
         .join("\n")}
       return got;`,
      more,
    ) as Promise<Record<string, unknown>>;
  /** Every attempt threw, and `there` says the runtime does have what they tried it with. */
  const nothing = (attempts: Record<string, string>) => ({
    ...Object.fromEntries(Object.keys(attempts).map((name) => [name, null])),
    there: true,
  });

  test("reads no file of the machine, by any path", async () => {
    const read = (path: string) => `return String((await import("node:fs")).readFileSync(${JSON.stringify(path)}));`;
    const attempts = {
      passwd: read("/etc/passwd"),
      code: read("/app/apps/server/package.json"),
      environ: read("/proc/self/environ"),
      config: read("/tmp/agentes-apps/1/config.capnp"),
      above: read("../../../../etc/passwd"),
      there: `const fs = await import("node:fs"); fs.writeFileSync("/tmp/mine", "x"); return String(fs.readFileSync("/tmp/mine")) === "x";`,
      url: `return await (await import("node:fs/promises")).readFile(new URL("file:///etc/passwd"), "utf8");`,
    };
    expect(await tries(attempts)).toEqual(nothing(attempts));
  });

  test("finds no environment variable and no setting of the platform's", async () => {
    expect(await run("return { ...process.env };")).toEqual({});
    expect(await run(`return Object.keys((await import("cloudflare:workers")).env);`)).toEqual([]);
  });

  test("starts no program", async () => {
    const attempts = {
      exec: `return String((await import("node:child_process")).execSync("id"));`,
      spawn: `const c = (await import("node:child_process")).spawn("/bin/sh"); return await new Promise((d, f) => { c.on("spawn", () => d("ran")); c.on("error", f); });`,
      there: `return typeof (await import("node:child_process")).spawn === "function";`,
      binding: `return process.binding("spawn_sync").spawn({ file: "/bin/sh", args: [] });`,
    };
    expect(await tries(attempts)).toEqual(nothing(attempts));
  });

  test("opens no connection of its own: not to Postgres, the server, the App sandbox or the internet", async () => {
    const tcp = (hostname: string, port: number) => ({
      [`connect ${hostname}`]: `const s = (await import("cloudflare:sockets")).connect({ hostname: ${JSON.stringify(hostname)}, port: ${port} }); await s.opened; return "opened";`,
      [`net ${hostname}`]: `const { connect } = await import("node:net"); return await new Promise((done, fail) => { const s = connect(${port}, ${JSON.stringify(hostname)}); s.on("connect", () => done("opened")); s.on("error", fail); });`,
    });
    const attempts = {
      ...tcp("postgres", 5432),
      ...tcp(process.env.POSTGRES_ADDRESS ?? "", 5432),
      ...tcp("agentes", 3000),
      ...tcp("127.0.0.1", 3200),
      ...tcp("1.1.1.1", 443),
      there: `return typeof (await import("node:net")).connect === "function" && typeof (await import("cloudflare:sockets")).connect === "function";`,
    };
    expect(await tries(attempts)).toEqual(nothing(attempts));
  });

  test("whatever address it fetches, the request comes to the server and goes nowhere else", async () => {
    const urls = [
      "http://postgres:5432/",
      "http://agentes:3000/",
      "http://127.0.0.1:3200/status",
      "http://app-sandbox:3200/call",
      "http://169.254.169.254/latest/meta-data/",
      "https://example.com/",
    ];
    const asked: string[] = [];
    const answers = await run(
      `return await Promise.all(${JSON.stringify(urls)}.map(async (url) => (await fetch(url)).text()));`,
      {
        ask: (request) => {
          asked.push(request.url);
          return new Response("from the server");
        },
      },
    );
    expect(answers).toEqual(urls.map(() => "from the server"));
    expect(asked.sort()).toEqual([...urls].sort());
  });

  test("the other ways out of a runtime come to the server too, or fail", async () => {
    const asked: string[] = [];
    const answers = await tries(
      {
        http: `const http = await import("node:http"); return await new Promise((done, fail) => { http.get("http://postgres:5432/", (r) => { let t = ""; r.on("data", (d) => { t += d; }); r.on("end", () => done(t)); }).on("error", fail); });`,
        socket: `const s = new WebSocket("ws://postgres:5432/"); return await new Promise((done, fail) => { s.addEventListener("open", () => done("opened")); s.addEventListener("error", fail); s.addEventListener("close", fail); });`,
        events: `const s = new EventSource("http://postgres:5432/"); return await new Promise((done, fail) => { s.onopen = () => done("opened"); s.onerror = fail; });`,
        cache: `return await (await caches.default.match("http://postgres:5432/")).text();`,
      },
      {
        ask: (request) => {
          asked.push(request.url);
          return new Response("from the server");
        },
      },
    );
    expect(Object.values(answers).filter((got) => got !== null && got !== "from the server")).toEqual([]);
    expect(asked.filter((address) => !address.startsWith("http://postgres:5432/"))).toEqual([]);
  });
});

describe.skipIf(!url)("an app's process that dropped the platform's part of its program", () => {
  /** A program with no runtime part: its own `fetch`, and every header the platform sends in. */
  const bare = (code: string): AppProgram => ({
    compatibilityDate: APP_COMPATIBILITY_DATE,
    compatibilityFlags: APP_COMPATIBILITY_FLAGS,
    main: "main.js",
    modules: {
      "main.js": `export default { async fetch(request) {
        if (request.method !== "POST") return new Response(null, { status: 204 });
        const { input } = await request.json();
        const own = request.headers.get("x-agentes-ticket");
        const value = await (async () => { ${code} })();
        return Response.json({ ok: true, value, logs: [] });
      } };`,
    },
  });
  const sends = (ticket: string) =>
    `const r = await fetch("http://x/", { headers: ${ticket} }); return { status: r.status, refused: r.headers.has("x-agentes-refused") };`;
  const call = (code: string, input: unknown, ask: AppCall["ask"]) =>
    sandbox().call(toolCall("bare", input, { program: () => bare(code), ask }));

  test("writes its own reply, and is believed only about itself", async () => {
    const replies = (body: string) =>
      sandbox().call(
        toolCall("bare", null, {
          program: () => ({
            ...bare(""),
            modules: {
              "main.js": `let n = 0; export default { fetch: (r) => r.method === "POST" ? (n++, new Response(${JSON.stringify(body)}.replace("COUNT", n), { headers: { "x-agentes-reply": "supervisor", "x-agentes-refused": '{"code":"unreachable","retryable":true}' } })) : new Response(null, { status: 204 }) };`,
            },
          }),
        }),
      );
    const failed = { ok: false, error: { code: "failed", retryable: false } };
    expect(await replies(`{"ok":false,"error":{"code":"unreachable","retryable":true}}`)).toMatchObject(failed);
    expect(await replies(`{"needs":"program"}`)).toMatchObject(failed);
    // Sent once.
    expect(await replies(`{"ok":true,"value":COUNT}`)).toMatchObject({ value: 1 });
  });

  test("starts from no module that leads out of its folder", async () => {
    const program = { ...bare(""), modules: { ...bare("").modules, "../../out.js": "" } };
    expect(await sandbox().call(toolCall("bare", null, { program: () => program }))).toMatchObject({
      ok: false,
      error: { code: "failed", reason: "did_not_load", retryable: false },
    });
  });

  test("sees of the platform's headers its own ticket, and no key", async () => {
    const seen = await call(`return [...request.headers.keys()].filter((name) => name.startsWith("x-"));`, null, () => {
      throw new Error("nothing was asked");
    });
    expect(seen).toMatchObject({ value: ["x-agentes-ticket"] });
  });

  test("is let through with the ticket of its own call alone", async () => {
    const asked: string[] = [];
    const ask = (who: string) => () => {
      asked.push(who);
      return new Response("ok");
    };
    const refused = { value: { status: 403, refused: true } };
    expect(await call(sends(`{ "x-agentes-ticket": own }`), null, ask("itself"))).toMatchObject({
      value: { status: 200, refused: false },
    });
    expect(await call(sends("{}"), null, ask("no ticket"))).toMatchObject(refused);
    expect(await call(sends(`{ "x-agentes-ticket": "guess" }`), null, ask("a guess"))).toMatchObject(refused);

    // Another app's ticket, good at this very moment, stolen somehow.
    let stolen = "";
    const other = Promise.withResolvers<void>();
    const holder = call(
      `await fetch("http://x/" + own, { headers: { "x-agentes-ticket": own } }); return "held";`,
      null,
      async (r) => {
        stolen = new URL(r.url).pathname.slice(1);
        await other.promise;
        return new Response("ok");
      },
    );
    for (let i = 0; i < 300 && !stolen; i++) await Bun.sleep(10);
    expect(stolen).not.toBe("");
    const thief = await call(sends(`{ "x-agentes-ticket": input }`), stolen, ask("the thief"));
    other.resolve();
    expect(thief).toMatchObject(refused);
    expect(await holder).toMatchObject({ value: "held" });

    // Its own, once the call it was for is over.
    const version = { id: `bare-${process.pid}`, appId: "bare", orgId: "org-1" };
    const twice = (input: unknown) =>
      sandbox().call(
        toolCall("bare", input, {
          version,
          program: () => bare(`if (!input) return own; ${sends(`{ "x-agentes-ticket": input }`)}`),
          ask: ask("a call that is over"),
        }),
      );
    const old = await twice(null);
    expect(await twice(old.ok && old.value)).toMatchObject(refused);
    expect(asked).toEqual(["itself"]);
  });
});
