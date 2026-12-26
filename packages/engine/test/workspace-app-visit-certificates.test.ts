/**
 * The certificate that a Visit's browser shows (ADR 0411 §9), on the server: to which computer it goes and how, who lets it,
 * and for how long its key is there. Which of a collection a Visit signs in as, too. Every certificate is made as the test runs.
 */
import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { createPrivateKey, X509Certificate } from "node:crypto";
import {
  APP_CERTIFICATE_BYTES,
  APP_HAND_OFF_CERTIFICATE_MS,
  APP_VISIT_CERTIFICATE_IDLE_MS,
  VISIT_CERTIFICATES_PROTOCOL,
  VISIT_HANDS_PROTOCOL,
} from "@agenteschat/adapters";
import { eq, schema } from "@agenteschat/db";
import {
  appAccess,
  browserComputers,
  decideReachRequest,
  disconnectAppAccount,
  takeBackOwnAccount,
} from "../src/index";
import { hasOpenssl, type MadeCertificate, makeCertificate, openssl, packCertificate } from "./certificate-files";
import { executionsSandbox, MINUTE } from "./executions-app";
import { type HandOffsApp, handOffsApp } from "./hand-offs-app";
import {
  addComputer,
  connectPortal,
  SHOP,
  type StandIn,
  SYSTEM,
  standInComputer,
  visiting,
  visitsApp,
} from "./visits-app";

setDefaultTimeout(60_000);

const sandbox = executionsSandbox();
let app: Awaited<ReturnType<typeof visitsApp>>;
let computer: StandIn;
let authority: MadeCertificate;
let ana: MadeCertificate;
let rui: MadeCertificate;
beforeAll(() => {
  if (!hasOpenssl) return;
  authority = makeCertificate({ name: "/CN=AC Example", isAuthority: true });
  ana = makeCertificate({ name: "/C=BR/O=Example/CN=Ana Prado Ltda:11222333000181", by: authority });
  rui = makeCertificate({ name: "/CN=Rui Example" });
});
afterEach(() => app?.close());
afterAll(() => sandbox.close());

const HOME = `https://${SHOP}/orders`;
type Files = NonNullable<Parameters<typeof visiting>[0]>;
const filesOf = ({ portal = "app", shape, sites }: Files = {}) =>
  visiting({ portal, sites, shape: { certificate: true, ...shape } });
async function open(files: Files = {}, over: Omit<NonNullable<Parameters<typeof visitsApp>[1]>, "files"> = {}) {
  computer = standInComputer();
  app = await visitsApp(sandbox, { computer, files: filesOf(files), on: SYSTEM, ...over });
}
const connect = (over: Parameters<typeof connectPortal>[1] = {}) => connectPortal(app, { made: ana, ...over });
/** The one there is, as whoever changes it saw it. */
const connection = async () => {
  const [one] = await app.f.db.select().from(schema.workspaceAppAccounts);
  return one?.revision as string;
};
const endings = async () => (await app.rows()).map(({ ending }) => ending);
/** What a browser was given to show, by the password that came with it. */
function shown(at = -1) {
  const its = computer.shown.at(at);
  if (!its) throw new Error("it was given none");
  const pem = openssl(["pkcs12", "-noenc", "-passin", `pass:${its.password}`], Buffer.from(its.file, "base64"));
  const all = pem.toString().match(/-----BEGIN ([A-Z ]+)-----[\s\S]*?-----END \1-----/g) ?? [];
  const key = all.find((one) => one.includes("PRIVATE KEY")) ?? "";
  const certificates = all.filter((one) => one.includes("BEGIN CERTIFICATE")).map((one) => new X509Certificate(one));
  return { ...its, key, certificates, names: certificates.map(({ subject }) => /CN=(.*)/.exec(subject)?.[1]) };
}
const no = (code: string, more: { what?: string; reason?: string; retryable?: boolean } = {}) => ({
  ...{ code, retryable: false, ...more },
});
const AS_PORTAL = ["open", { account: "portal" }];
const expired = { code: "visit_expired", reason: "idle", retryable: false };

describe.skipIf(!hasOpenssl)("a certificate that a browser shows", () => {
  test("goes sealed to that Visit's computer, in a file for it alone, for the addresses both may open", async () => {
    await open();
    await connect({ chain: [authority.certificate] });
    const does = { do: [AS_PORTAL, ["goto", HOME]] };
    expect(await app.visit(does, does)).toEqual([
      [null, null],
      [null, null],
    ]);
    const [first, second] = [shown(0), shown(1)];
    // `api.example.com` is the account's too, and no site of this browser.
    expect(first).toMatchObject({ hosts: [SHOP], name: "Ana Prado Ltda:11222333000181" });
    expect(first.names).toEqual(["Ana Prado Ltda:11222333000181", "AC Example"]);
    expect(first.certificates[0]?.checkPrivateKey(createPrivateKey(first.key))).toBe(true);
    expect(second.visit).not.toBe(first.visit);
    expect(second.password).not.toBe(first.password);
    const { workspaceAppExecutionLogs: logs, workspaceAppExecutionSteps: steps } = schema;
    const kept = [await app.rows(), await app.audited(), await app.f.db.select().from(logs)];
    const all = JSON.stringify([kept, await app.f.db.select().from(steps)]);
    for (const secret of [first.password, first.file.slice(0, 60), "PRIVATE KEY"]) expect(all).not.toContain(secret);
  });

  test("none is shown by a browser opened without the account, nor by one that goes nowhere the account does", async () => {
    await open({ shape: { hosts: ["api.example.com"] } });
    await connect();
    expect(await app.visit({ do: [["open"]] }, { do: [AS_PORTAL] })).toEqual([[null], [null]]);
    expect(computer.shown).toEqual([]);
  });

  test("its browser is told exact names alone, whichever side said them", async () => {
    await open({ shape: { hosts: ["*.example.com", "tax.example.org"] }, sites: [SHOP, "*.example.org"] });
    await connect();
    await app.visit({ do: [AS_PORTAL] });
    expect(shown().hosts.sort()).toEqual([SHOP, "tax.example.org"]);
  });

  test("the largest file that an account takes gets there whole", async () => {
    await open();
    const alt = Array.from({ length: 600 }, (_, i) => `DNS:${i}.${"y".repeat(50)}.example.com`).join();
    const long = makeCertificate({ name: "/CN=AC Long", by: authority, isAuthority: true, alt });
    const made = makeCertificate({ name: "/CN=Ana Example", by: long });
    const chain = [long.certificate, authority.certificate];
    const size = packCertificate(made, { password: "x", chain }).byteLength;
    expect(size).toBeGreaterThan(APP_CERTIFICATE_BYTES * 0.6);
    expect(size).toBeLessThan(APP_CERTIFICATE_BYTES);
    await connect({ made, chain });
    expect(await app.visit({ do: [AS_PORTAL] })).toEqual([[null]]);
    expect(shown().names).toEqual(["Ana Example", "AC Long", "AC Example"]);
  });

  test("one that waits for a free browser is sealed anew at each try", async () => {
    await open();
    await connect();
    computer.atOnce = 0;
    const opening = app.visit({ do: [AS_PORTAL] });
    while (computer.asked < 3) await Bun.sleep(5);
    // For as long as any other: what it would show isn't there meanwhile.
    app.later(APP_VISIT_CERTIFICATE_IDLE_MS + 1000);
    await app.tick();
    computer.atOnce = 1;
    expect(await opening).toEqual([[null]]);
    expect(computer.shown).toHaveLength(1);
  });
});

describe.skipIf(!hasOpenssl)("who lets a browser show one", () => {
  const change = (over: Partial<typeof schema.machines.$inferInsert>) =>
    app.f.db.update(schema.machines).set(over).where(eq(schema.machines.id, app.machine.id));

  test("a computer that isn't in system mode is refused as it is picked, and says why", async () => {
    await open({}, { approves: false });
    const { f, asking, deps } = app;
    const rack = await addComputer(f, { name: "Rack", ...SYSTEM });
    const studio = await addComputer(f, { name: "Studio", protocol: VISIT_CERTIFICATES_PROTOCOL });
    await addComputer(f, { name: "Barn", ...SYSTEM, protocol: VISIT_CERTIFICATES_PROTOCOL - 1 });
    const computers = await browserComputers(f.db, asking);
    expect(computers.map(({ name, why, whyNoCertificate }) => [name, why, whyNoCertificate])).toEqual([
      ["Barn", null, "old_runner"],
      ["Rack", null, null],
      ["Studio", null, "no_certificates"],
    ]);
    const { request } = await appAccess(f.db, asking);
    const piece = request?.pieces.find(({ kind }) => kind === "browser");
    expect(piece).toMatchObject({ need: "shop", certificates: ["portal"] });
    const on = (its: string) =>
      decideReachRequest(
        deps,
        { ...asking, request: request?.id as string },
        (request?.pieces ?? []).map(({ id, kind }) => ({ id, ...(kind === "browser" ? { computer: its } : {}) })),
      );
    await expect(on(studio.id)).rejects.toMatchObject({ code: "workspace_app.computer_no_certificates" });
    await on(rack.id);
    expect((await appAccess(f.db, asking)).browsers).toMatchObject([
      { certificates: ["portal"], computer: { name: "Rack", why: null } },
    ]);
  });

  test("one that left system mode, or whose agentes.chat is old, opens without the account alone", async () => {
    await open();
    await connect();
    const does = { do: [AS_PORTAL, ["open"]] };
    const said = async () => (await app.visit(does))[0];
    await change({ executors: {} });
    expect(await said()).toEqual([no("no_browser", { reason: "no_certificates", retryable: true }), null]);
    expect((await appAccess(app.f.db, app.asking)).browsers).toMatchObject([{ computer: { why: "no_certificates" } }]);
    await change({ ...SYSTEM, protocol: VISIT_HANDS_PROTOCOL });
    expect(await said()).toEqual([no("no_browser", { reason: "old_runner", retryable: true }), null]);
    // Its runner knows best: without the programs a certificate needs, it says so.
    await change(SYSTEM);
    computer.refuses = "unsupported";
    expect((await said())?.[0]).toEqual(no("no_browser", { reason: "no_certificates", retryable: true }));
    expect(computer.shown).toEqual([]);
  });

  test("a later Version's certificate waits for a person, though its addresses don't change", async () => {
    await open({ shape: { certificate: false } });
    await connectPortal(app);
    const { asking, f, deps } = app;
    expect(await app.submit(filesOf(), 1)).toMatchObject({ ok: true });
    const { request } = await appAccess(f.db, asking);
    expect(request?.pieces.filter(({ kind }) => kind === "browser")).toMatchObject([
      { certificates: ["portal"], adds: [], now: app.machine.id },
    ]);
    // Until then the one that was live goes on, and shows none.
    expect(await app.visit({ do: [AS_PORTAL] })).toEqual([[null]]);
    expect(computer.shown).toEqual([]);
    await decideReachRequest(
      deps,
      { ...asking, request: request?.id as string },
      (request?.pieces ?? []).map(({ id }) => ({ id })),
    );
    await connect({ over: await connection() });
    expect(await app.visit({ do: [AS_PORTAL] })).toEqual([[null]]);
    expect(shown().name).toBe("Ana Prado Ltda:11222333000181");
    // Of a browser that was let without it, nothing is shown, whatever the code asks.
    await f.db.update(schema.workspaceAppBrowsers).set({ certificates: [] });
    expect(await app.visit({ do: [AS_PORTAL] })).toEqual([[no("not_bound", { what: "shop" })]]);
  });

  test("a person's own is shown only where they agreed to, and its browser closes once they take it back", async () => {
    await open({ portal: "person", sites: [SHOP, "api.example.com"] });
    const mine = ["open", { account: "portal", person: app.f.owner.id }];
    const notLent = no("not_lent", { what: "portal", reason: "account" });
    expect(await app.visit({ do: [mine] })).toEqual([[notLent]]);
    await connect({ lends: { away: true, hosts: ["api.example.com"] } });
    await app.start("work", { steps: [{ do: [mine, ["keep"]] }, "5 minutes"] });
    await app.settle();
    expect(shown().hosts).toEqual(["api.example.com"]);
    expect(computer.open.size).toBe(1);
    await takeBackOwnAccount(app.deps, app.asking, "portal");
    await app.tick();
    expect(computer.open.size).toBe(0);
    expect((await endings()).at(-1)).toBe("taken_back");
    expect(await app.visit({ do: [mine] })).toEqual([[notLent]]);
  });

  test("disconnected while it is open, its browser closes at once", async () => {
    await open();
    await connect();
    const id = await app.start("work", {
      steps: [{ do: [AS_PORTAL, ["keep"]] }, "1 minute", { do: [["resume"], ["goto", HOME]] }],
    });
    await app.settle();
    await app.tick();
    expect(computer.open.size).toBe(1);
    await disconnectAppAccount(app.deps, app.asking, "portal");
    // Its code has it no more, whenever the tick that closes it comes.
    app.later(MINUTE + 1000);
    await app.settle();
    expect(((await app.row(id)).result as unknown[][])[1]?.[0]).toMatchObject({ code: "visit_expired" });
    expect(computer.commands).toEqual([]);
    await app.tick();
    expect(computer.open.size).toBe(0);
    expect(await endings()).toEqual(["taken_back"]);
    expect(await app.visit({ do: [AS_PORTAL] })).toEqual([[no("not_bound", { what: "portal" })]]);
  });
});

describe.skipIf(!hasOpenssl)("for how long its key is there", () => {
  test("two minutes with nobody at it close one that was kept", async () => {
    await open();
    await connect();
    const steps = [{ do: [AS_PORTAL, ["keep"]] }, "4 minutes", { do: [["resume"], ["goto", HOME]] }];
    const id = await app.start("work", { steps });
    await app.settle();
    app.later(APP_VISIT_CERTIFICATE_IDLE_MS - 1000);
    await app.tick();
    expect(computer.open.size).toBe(1);
    app.later(2000);
    await app.tick();
    expect(computer.open.size).toBe(0);
    app.later(3 * MINUTE);
    await app.settle();
    expect(((await app.row(id)).result as unknown[][])[1]?.[0]).toEqual(expired);
  });

  test("a command that takes longer than that is let end, and the two minutes run from there", async () => {
    await open();
    await connect();
    computer.does = async () => {
      app.later(3 * MINUTE);
      await app.tick();
      return { value: "R$ 912,00" };
    };
    const wait = ["waitFor", "#total", { timeout: "4 minutes" }];
    const steps = [{ do: [AS_PORTAL, wait, ["keep"]] }, "5 minutes"];
    await app.start("work", { steps });
    await app.settle();
    await app.tick();
    expect(computer.open.size).toBe(1);
    app.later(APP_VISIT_CERTIFICATE_IDLE_MS + 1000);
    await app.tick();
    expect(await endings()).toEqual(["idle"]);
  });

  describe("left to a person", () => {
    let given: HandOffsApp;
    const handed = async (input: object = {}) => {
      computer = standInComputer();
      given = await handOffsApp(sandbox, computer, { shows: true });
      app = given.a;
      await connect();
      return given.fills(input);
    };

    test("it waits ten minutes for somebody to come, whatever its code gives", async () => {
      const id = await handed({ timeout: "1 hour" });
      const { createdAt, dueAt } = await given.row(id);
      expect(dueAt.getTime() - createdAt.getTime()).toBe(APP_HAND_OFF_CERTIFICATE_MS);
      await given.later(APP_HAND_OFF_CERTIFICATE_MS - MINUTE);
      expect(computer.open.size).toBe(1);
      await given.later(MINUTE + 1000);
      expect((await app.row(id)).result).toMatchObject({ how: { status: "out_of_time" }, total: "visit_expired" });
      expect(computer.open.size).toBe(0);
    });

    test("whoever took it keeps it while they do something there: looking on is not enough", async () => {
      const id = await handed();
      const by = await given.by(id, given.ana);
      await given.people.take(by);
      const events = [{ kind: "mouse" as const, type: "mouseMoved" as const, x: 1, y: 2 }];
      for (let minute = 0; minute < 12; minute++) {
        await given.later(MINUTE);
        await given.people.look(by);
        await given.people.use(by, { events });
      }
      expect(computer.open.size).toBe(1);
      for (let minute = 0; minute < 3; minute++) {
        await given.people.look(by).catch(() => {});
        await given.later(MINUTE);
      }
      expect(computer.open.size).toBe(0);
      expect(await endings()).toEqual(["idle"]);
    });
  });
});

describe.skipIf(!hasOpenssl)("which of a collection a Visit signs in as", () => {
  const as = (key?: string) => ["open", { account: "portal", key }];
  test("the one its code names by its key: its certificate, and the password that is typed", async () => {
    await open({ shape: { many: true } });
    await connect({ key: "ana", password: "of ana's own" });
    await connect({ key: "rui", made: rui, password: "of rui's own" });
    const types = ["fillSecret", "#pass", "password"];
    const [said] = await app.visit({ do: [as("rui"), types, as("ana"), types, as("leo"), as()] });
    expect(said?.slice(0, 5)).toEqual([null, null, null, null, no("not_bound", { what: "portal" })]);
    expect(said?.[5]).toMatchObject({ code: "limit_reached", what: "account_key" });
    expect([shown(0).name, shown(1).name]).toEqual(["Rui Example", "Ana Prado Ltda:11222333000181"]);
    expect(computer.typed.map(({ value }) => value)).toEqual(["of rui's own", "of ana's own"]);
  });

  test("a key where there is one account alone, or no account, is said to be wrong", async () => {
    await open();
    await connect();
    const [said] = await app.visit({ do: [as("ana"), ["open", { key: "ana" }]] });
    expect(said?.[0]).toEqual(no("limit_reached", { what: "account_key" }));
    expect(said?.[1]).toEqual({ error: expect.stringContaining("open({ account, key })") });
    expect(computer.open.size).toBe(0);
  });
});
