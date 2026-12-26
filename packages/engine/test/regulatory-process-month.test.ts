/**
 * A month of the documents, from its first day to the day after its date, on a clock that the test moves: every client is
 * done or somebody knows why not, whatever broke on the way. Here in parts, each with a few clients and its own troubles.
 * `MONTH_CLIENTS=300` is the whole of it at once (`scripts/app-sandbox-test.sh month 2g`, by hand).
 */
import { afterAll, afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { schema } from "@agenteschat/db";
import { makeVersionLive } from "../src/index";
import { handIn } from "./assignments-app";
import { hasOpenssl } from "./certificate-files";
import { executionsSandbox } from "./executions-app";
import { type PortalOf, wordsOf } from "./regulatory-portals";
import { DAY, HOUR, nthOf, type ProcessApp, processApp, TIMED, zipOf } from "./regulatory-process-app";

// Under half a minute each, and twice that on a machine with other work.
setDefaultTimeout(120_000);
const HUNDREDS = Number(process.env.MONTH_CLIENTS ?? 0);
const PORTALS = ["revenue", "city", "fund"] as const;
const RENAMED = "Certificate of taxes on services (PDF)";
const here = new Intl.DateTimeFormat("en", { timeZone: "America/Sao_Paulo", hour: "numeric", hourCycle: "h23" });
const hourOf = (at: Date) => Number(here.format(at));

/** Which troubles a part has. The clients take turns at them, so each comes to somebody. */
interface Troubles {
  /** Pages that don't load, errors, files that break off or are none, a sign-in that ends in the middle. */
  fails?: boolean;
  /** Captchas, and at one client one that nobody gets past. */
  captchas?: boolean;
  /** The city closes at night, the fund doesn't answer in some, and one certificate comes out later. */
  nights?: boolean;
  /** The city calls its document something else from the third day on. */
  changes?: boolean;
  /** Something owed, a password the portal no longer takes, a client nobody looks after. */
  raises?: boolean;
  /** The app's process ends in the middle of its work, more than once, and the runner on the computer starts again. */
  crashes?: boolean;
  /** Another Version goes live while the month runs. */
  updates?: boolean;
  /** The computer is off for a night. */
  off?: boolean;
}

describe.skipIf(!hasOpenssl)("a month of documents", () => {
  const sandbox = executionsSandbox();
  afterAll(() => sandbox.close());
  let p: ProcessApp | undefined;
  afterEach(() => p?.close());

  /** The month itself. Answers who isn't done at its end, and why, by client and document. */
  async function month(count: number, troubles: Troubles) {
    p = await processApp(sandbox);
    const { portals, browser, a } = p;
    await p.lendMail(p.owner);
    await p.lendMail(p.rui);
    const start = a.now();
    const month = start.toISOString().slice(0, 7);
    const day = (nth: number) => start.getTime() + (nth - 2) * DAY;
    const ids = Array.from({ length: count }, (_, i) => `client-${String(i + 1).padStart(3, "0")}`);
    /** What a person has to do in the end. The rest comes by itself, or by somebody who only came to a page. */
    const expected = new Map<string, string>();
    for (const [i, id] of ids.entries()) {
      const nth = (what: number, of: number) => i % of === what;
      await p.client({
        id,
        name: `Client ${i + 1}`,
        keeper: troubles.raises && nth(0, 6) ? null : i % 2 ? p.rui : p.owner,
      });
      if (troubles.fails) {
        if (nth(0, 2)) portals.trouble("city", id, "slow", "error");
        if (nth(1, 2)) portals.trouble("revenue", id, "error", "breaks");
        portals.trouble("fund", id, nth(0, 2) ? "signs_out" : "no_pdf");
      }
      if (troubles.captchas) {
        if (nth(0, 2)) portals.trouble("city", id, "captcha");
        if (nth(1, 6)) portals.standing.set(`fund ${id}`, "always_captcha");
        if (nth(1, 6)) expected.set(`${id} fund`, "nobody");
      }
      if (troubles.nights && nth(1, 6)) portals.notOutUntil.set(id, new Date(day(4)));
      if (troubles.raises) {
        if (nth(1, 6)) portals.standing.set(`revenue ${id}`, "owes");
        if (nth(1, 6)) expected.set(`${id} revenue`, "owes");
        if (nth(2, 6)) portals.passwords.set(`city ${id}`, "changed since");
        if (nth(2, 6)) expected.set(`${id} city`, "password");
      }
    }
    p.agent((request) => handIn({ link: nthOf(request, RENAMED) }));
    // Whoever is at the desk gets past what can be got past.
    p.comes((doing) => (doing.startsWith("Workers' fund") ? null : "solves"));
    if (troubles.nights) {
      portals.isClosed = (at) => hourOf(at) < 6;
      portals.isDown = (portal, at) =>
        portal === "fund" && at.getTime() < day(3) && (hourOf(at) >= 20 || hourOf(at) < 4);
    }
    if (troubles.changes) portals.renamed.city = RENAMED;
    if (troubles.crashes) {
      let requests = 0;
      // In the middle of a page, whatever the app is at just then for its clients.
      portals.isDown = () => {
        requests++;
        if (requests % (12 * count) === 4 * count) {
          if (sandbox.kill) sandbox.kill(a.app.id, "memory");
          else void sandbox.endApp(a.app.id);
        }
        if (requests === 6 * count) browser.restart();
        return false;
      };
    }
    if (troubles.off) await p.goTo(new Date(day(2) + 14 * HOUR));
    if (troubles.off) await p.power(false);
    await p.call("months.start");
    const began = performance.now();
    /** Whoever runs hundreds of them by hand sees how far it is. */
    const tells = (at: Date) => {
      if (HUNDREDS === 0) return;
      const seconds = Math.round((performance.now() - began) / 1000);
      console.log(`${seconds} s: ${at.toISOString().slice(0, 16)}, ${portals.sent.length} documents`);
    };

    if (troubles.off) {
      await p.pass(9 * HOUR, tells);
      expect(portals.sent).toEqual([]);
      await p.power(true);
    }
    if (troubles.updates) {
      // The next Version, as soon as the first documents came.
      const first = p.pass(HOUR, tells);
      await Promise.all([first, update(p, first)]);
    }
    const early = await p.inbox();
    await p.pass(new Date(day(13)), tells);
    expect([...early, ...(await p.inbox())]).toEqual([]);
    await p.pass(new Date(day(22)), tells);

    // Nothing is left at work, and nothing stands still for a person to find it so.
    const work = await a.f.db.select().from(schema.workspaceAppExecutions);
    expect(
      work.filter(({ state }) => !["done", "cancelled"].includes(state)).map(({ title, state }) => [title, state]),
    ).toEqual([]);
    expect(browser.open.size).toBe(0);
    // Whatever isn't there, a person has, with the reason. All the rest came.
    const papers = await p.inTables<Record<"client" | "paper" | "state" | "why" | "how", string>>(
      (of) => `select client, paper, state, why, how from ${of}.papers order by client, paper`,
    );
    expect(papers).toHaveLength(ids.length * PORTALS.length);
    expect(
      new Map(papers.filter(({ state }) => state !== "got").map((one) => [`${one.client} ${one.paper}`, one.why])),
    ).toEqual(new Map([...expected].sort()));
    // The numbers that people read add up, and say the same.
    const waits = new Set([...expected.keys()].map((one) => one.split(" ")[0]));
    const nobodys = ids.filter((id, i) => troubles.raises && i % 6 === 0 && !waits.has(id));
    const { counts, came, isLate } = await p.call("months.read", { month });
    const done = ids.length - waits.size - nobodys.length;
    expect(counts).toEqual({
      ...(done > 0 && { done }),
      ...(waits.size > 0 && { hand: waits.size }),
      ...(nobodys.length > 0 && { mail: nobodys.length }),
    });
    expect(isLate).toBe(true);
    // One draft for each who is done, with every document of theirs in it, and none of another's.
    expect(p.mail.drafts).toHaveLength(done);
    for (const { raw } of p.mail.drafts) {
      const { zip } = zipOf(raw);
      const [client = ""] =
        Object.keys(zip ?? {})[0]
          ?.split("/")
          .slice(1) ?? [];
      expect(Object.values(zip ?? {}).map((words) => words.split("\n")[1])).toEqual(
        expect.arrayContaining(PORTALS.map((portal: PortalOf) => wordsOf(portal, client, month))),
      );
    }
    // Asked for once each, however often it was cut off.
    expect(new Set(portals.asks).size).toBe(portals.asks.length);
    // Somebody was told in the last week, where something waited.
    expect((await p.inbox()).length > 0).toBe(waits.size + nobodys.length > 0);
    return { p, month, came: came as Record<string, number>, expected };
  }

  /** The next Version, as a portal's name for its document is mended. */
  async function update({ a, portals }: ProcessApp, working: Promise<unknown>) {
    const { deps, asking } = a;
    let isOver = false;
    const over = () => {
      isOver = true;
    };
    working.then(over, over);
    while (portals.sent.length < 2) {
      if (isOver) throw new Error("its work ended before two documents came");
      await Bun.sleep(5);
    }
    const files = { ...TIMED, "lib/portals/city.ts": `${TIMED["lib/portals/city.ts"]}\n// Mended.\n` };
    const next = await a.submit(files, 1);
    if (!next.ok) throw new Error(JSON.stringify(next.problems));
    // The app is open to more than its owner, so a person makes it live.
    if (!next.live) await makeVersionLive(deps, asking, { version: 2, live: 1 });
  }

  test.skipIf(HUNDREDS > 0)(
    "goes on after portals that fail and an app that is killed at its work, with nothing done twice",
    async () => {
      const { came } = await month(2, { fails: true, crashes: true });
      expect(came).toEqual({ itself: 6 });
    },
  );

  test.skipIf(HUNDREDS > 0)(
    "gives captchas to people and a changed page to the agent, while another Version goes live",
    async () => {
      const { p, came } = await month(2, { captchas: true, changes: true, updates: true });
      expect(p.portals.solved).toBe(1);
      // The one who finds it on the page that changed spares the other client's from asking.
      expect(came.agent).toBe(1);
      expect((came.itself ?? 0) + (came.person ?? 0)).toBe(4);
    },
  );

  test.skipIf(HUNDREDS > 0)(
    "waits out the portals' nights and a computer that is off, and raises what only a person can settle",
    async () => {
      const { came } = await month(3, { nights: true, off: true, raises: true });
      expect(came).toEqual({ itself: 7 });
    },
  );

  test.skipIf(HUNDREDS === 0)(
    "of hundreds of clients, with all of it at once",
    async () => {
      const from = performance.now();
      const all = {
        fails: true,
        captchas: true,
        nights: true,
        changes: true,
        raises: true,
        crashes: true,
        updates: true,
      };
      const { came, expected } = await month(HUNDREDS, { ...all, off: true });
      const minutes = ((performance.now() - from) / 60_000).toFixed(1);
      console.log(
        `${HUNDREDS} clients in ${minutes} minutes: ${JSON.stringify(came)}, ${expected.size} left to a person`,
      );
    },
    60 * 60_000,
  );
});
