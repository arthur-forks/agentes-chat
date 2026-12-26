import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { APP_HAND_OFF_CERTIFICATE_MS, APP_VISIT_CERTIFICATE_IDLE_MS } from "@agenteschat/adapters/app-guards";
import type { VisitHolder, VisitSeen } from "@agenteschat/adapters/visits";
import { type MadeCertificate, makeCertificate } from "../../../../packages/engine/test/certificate-files";
import { CertificateStores, certificateTools } from "../../runner/visit-certificates";
import { errorCode, tempDir, waitFor } from "./helpers";
import { APP, type Shown, sealShown, visitComputers, visitId } from "./visit-computer";
import { canShowCertificates, html, serveCertificateSites, serveSites } from "./visit-sites";

/**
 * A certificate on a page (ADR 0411 §9), in a real Chrome. Chrome documents none of what it rests on, so these run on every
 * version there is: `CHROME_BIN` says on which (`scripts/visit-certificates-test.sh`).
 */
setDefaultTimeout(60_000);

const TAX = "https://tax.example.org";
const HOSTS = ["tax.example.org"];
const client = (n: number) => new Bun.CryptoHasher("sha256").update(String(n)).digest("hex");
const signed = canShowCertificates ? serveCertificateSites() : undefined;
const sites = canShowCertificates ? serveSites({ "/": () => html("<h1>Shop</h1>") }, undefined, signed) : null;
const computer = visitComputers(sites);

let authority: MadeCertificate;
const made: Record<string, Shown> = {};
const shown = (name: string, hosts = HOSTS): Shown => ({ ...(made[name] as Shown), hosts });
beforeAll(() => {
  if (!canShowCertificates) return;
  authority = makeCertificate({ name: "/CN=Example Authority", isAuthority: true });
  // As Brazil's name a company, and with all that a name may hold.
  for (const name of ["EXAMPLE LTDA:11222333000181", 'JOÃO & FILHOS, "SÃO" <JOSÉ>; #1:44555666000172'])
    made[name] = {
      ...{ made: makeCertificate({ name: `/C=BR/O=Example/CN=${name}`, kind: "rsa", by: authority }), name },
      ...{ hosts: HOSTS, chain: [authority.certificate] },
    };
});
afterEach(() => void signed?.came.splice(0));
afterAll(() => Promise.all([sites?.stop(), signed?.stop()]));

const ONE = "EXAMPLE LTDA:11222333000181";
const TWO = 'JOÃO & FILHOS, "SÃO" <JOSÉ>; #1:44555666000172';
const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
/** A computer in system mode: the app's own OS user has this home. `memory`: null for one with no place in memory. */
function own(over: Parameters<typeof computer>[0] & { memory?: string | null } = {}) {
  const { memory, home = tempDir("runner-home-"), ...others } = over;
  const certificates = new CertificateStores({ home, log: () => {}, ...(memory === undefined ? {} : { memory }) });
  const its = computer({ ...others, home, certificates });
  const stores = () => certificates.all();
  const keys = () => stores().filter((one) => existsSync(path.join(one, ".pki", "nssdb", "key4.db")));
  return { ...its, certificates, stores, keys };
}

describe.skipIf(!canShowCertificates)("a certificate on a page", () => {
  test("is shown at the account's own address and port, and an address outside them never loads", async () => {
    const { open, stores, keys } = own({ navigationMs: 4000 });
    const { run, close } = await open(
      ["*.example.org", "tax.example.org:8443", "shop.example.com"],
      APP,
      undefined,
      shown(ONE),
    );
    expect(keys()).toHaveLength(1);
    expect(await run({ verb: "goto", url: `${TAX}/` })).toEqual({ value: null });
    expect(await run({ verb: "text", target: "h1" })).toEqual({ value: ONE });
    for (const url of [`${TAX}:8443/`, "https://other.example.org/"])
      expect(await run({ verb: "goto", url })).toEqual({
        refused: { code: "navigation_stalled", what: url, reason: "certificate" },
      });
    // A page that asks for none goes on as ever, and so does the account's own.
    expect(await run({ verb: "goto", url: "https://shop.example.com/" })).toEqual({ value: null });
    expect(await run({ verb: "goto", url: `${TAX}/` })).toEqual({ value: null });
    expect(new Set(signed?.came)).toEqual(new Set([`tax.example.org ${ONE}`]));
    await close();
    expect(stores()).toEqual([]);
  });

  test("two at once each show their own, and one in a store on the disk does it as well", async () => {
    const { open } = own({ memory: null });
    const both = await Promise.all([ONE, TWO].map((name) => open(["*.example.org"], APP, undefined, shown(name))));
    for (const { run } of both) await run({ verb: "goto", url: `${TAX}/` });
    const said = await Promise.all(both.map(({ run }) => run({ verb: "text", target: "h1" })));
    expect(said).toEqual([{ value: ONE }, { value: TWO }]);
  });

  test("a profile that stays has no rule of it once the Visit is over, and the next one shows none", async () => {
    const { home, open } = own({ navigationMs: 4000 });
    const all = path.join(home, "visit-profiles");
    const settings = () => {
      const [profile = ""] = readdirSync(all).filter((one) => one !== "profiles.json");
      return readFileSync(path.join(all, profile, "profile", "Default", "Preferences"), "utf8");
    };
    const first = await open(["*.example.org"], APP, client(1), shown(ONE));
    await first.run({ verb: "goto", url: `${TAX}/` });
    expect(settings()).toContain("auto_select_certificate");
    await first.close();
    expect(settings()).not.toContain("EXAMPLE LTDA");
    const next = await open(["*.example.org"], APP, client(1));
    // With none in any store of its own, Chrome goes on as nobody.
    await next.run({ verb: "goto", url: `${TAX}/` });
    expect(await next.run({ verb: "text", target: "h1" })).toEqual({ value: "nobody" });
    await next.close();
    const other = await open(["*.example.org"], APP, client(1), shown(TWO));
    await other.run({ verb: "goto", url: `${TAX}/` });
    expect(await other.run({ verb: "text", target: "h1" })).toEqual({ value: TWO });
  });

  test("its key goes with a Chrome that dies, and with one that never came up", async () => {
    const { open, chromes, stores, keys, visits, browser } = own();
    await open(["*.example.org"], APP, undefined, shown(ONE));
    expect(keys()).toHaveLength(1);
    process.kill(chromes[0]?.pid ?? 0, "SIGKILL");
    await waitFor(() => visits.count() === 0 && stores().length === 0);
    browser.fail = true;
    expect(await errorCode(() => open(["*.example.org"], APP, undefined, shown(ONE)))).toBe("browser_unavailable");
    expect(stores()).toEqual([]);
  });

  test("one that a runner left as it was killed goes as the next one starts, once its browser is gone", async () => {
    const home = tempDir("runner-home-");
    const before = own({ home });
    await before.open(["*.example.org"], APP, client(1), shown(ONE));
    const pid = before.chromes[0]?.pid ?? 0;
    // Another runner of the same home: this one was killed as it stood.
    expect([isAlive(pid), before.keys().length]).toEqual([true, 1]);
    own({ home });
    await waitFor(() => !isAlive(pid) && before.stores().length === 0);
  });

  test("closes two minutes after the last input, also while an agent has it or somebody looks", async () => {
    for (const by of ["code", "person", "agent"] as const) {
      let clock = 1_000_000;
      const { open, ask, stores } = own({ now: () => clock });
      const { visit, run } = await open(["*.example.org"], APP, undefined, shown(ONE));
      const hold = (by: VisitHolder) => ask({ op: "visit.hold", visit, by });
      const input = () =>
        by === "code"
          ? run({ verb: "press", key: "Tab" })
          : by === "person"
            ? ask({ op: "visit.hand", visit, events: [] })
            : ask({ op: "visit.drive", visit, drive: { does: "see" } });
      await run({ verb: "goto", url: `${TAX}/` });
      await hold(by);
      clock += APP_VISIT_CERTIFICATE_IDLE_MS - 1000;
      await input();
      clock += APP_VISIT_CERTIFICATE_IDLE_MS - 1000;
      expect((await ask({ op: "visit.look", visit })) as VisitSeen).toHaveProperty("look");
      clock += 1000;
      expect([by, await hold(by)]).toEqual([by, { held: false, reason: "idle" }]);
      expect(await ask({ op: "visit.look", visit })).toEqual({ gone: true });
      await waitFor(() => stores().length === 0);
    }
  });

  test("waits ten minutes for somebody to come, each time it waits", async () => {
    let clock = 1_000_000;
    const { open, ask } = own({ now: () => clock });
    const { visit } = await open(["*.example.org"], APP, undefined, shown(ONE));
    const hold = (by: VisitHolder) => ask({ op: "visit.hold", visit, by });
    for (const by of ["nobody", "person", "nobody"] as const) {
      expect(await hold(by)).toEqual({ held: true });
      clock += by === "nobody" ? APP_HAND_OFF_CERTIFICATE_MS - 1000 : 1000;
    }
    expect(await hold("nobody")).toEqual({ held: true });
    clock += 1000;
    expect(await hold("nobody")).toEqual({ held: false, reason: "time" });
  });

  test("its box opens once, for that Visit, that key and those hosts, and none says a pattern", async () => {
    const { ask, stores } = own();
    const [visit, other] = [visitId(), visitId()];
    const certificate = await sealShown(ask, { visit, app: APP }, shown(ONE));
    const open = (more: object, id = visit) =>
      errorCode(() => ask({ op: "visit.open", visit: id, app: APP, sites: ["*.example.org"], certificate, ...more }));
    expect(await open({}, other)).toBe("bad_request");
    expect(await open({ certificate: { ...certificate, hosts: ["*.example.org"] } })).toBe("bad_request");
    expect(await open({ certificate: { ...certificate, hosts: ["other.example.org"] } })).toBe("bad_request");
    // That try took the key.
    expect(await open({})).toBe("bad_request");
    expect(stores()).toEqual([]);
  });
});

describe("where no certificate is taken", () => {
  test("a computer that isn't in system mode makes no key for one and opens nothing with it", async () => {
    const { ask, visits } = computer();
    const visit = visitId();
    expect(await errorCode(() => ask({ op: "visit.key", visit, app: APP }))).toBe("unsupported");
    const certificate = { hosts: HOSTS, keyId: visitId(), box: { v: 1, epk: "YQ==", iv: "YQ==", ct: "YQ==" } };
    const asked = { op: "visit.open", visit, app: APP, sites: HOSTS, certificate };
    expect(await errorCode(() => ask(asked))).toBe("unsupported");
    expect(visits.count()).toBe(0);
  });

  test("the package it needs is installed when it is missing, once, and named where it can't be", async () => {
    let [now, installs, has] = [0, 0, false];
    const install = async () => {
      installs++;
      await Bun.sleep(1);
      has = installs === 2;
    };
    const ready = certificateTools({ log: () => {}, now: () => now, has: () => has, install });
    const failed = await Promise.all([ready(), ready()].map((one) => one.catch((error: Error) => error.message)));
    expect(failed).toEqual(Array(2).fill(expect.stringContaining("libnss3-tools")));
    expect(await errorCode(ready)).toBe("browser_unavailable");
    expect(installs).toBe(1);
    now += 11 * 60_000;
    await ready();
    await ready();
    expect(installs).toBe(2);
  });
});
