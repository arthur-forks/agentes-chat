/** What the office does with a month: its date, who hears of it, the mailbox the drafts go to, and the clients. */
import { afterAll, afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { schema } from "@agenteschat/db";
import { hasOpenssl } from "./certificate-files";
import { executionsSandbox } from "./executions-app";
import { DAY, HOUR, type ProcessApp, processApp, zipOf } from "./regulatory-process-app";

setDefaultTimeout(60_000);

describe.skipIf(!hasOpenssl)("the office of the monthly documents", () => {
  const sandbox = executionsSandbox();
  afterAll(() => sandbox.close());
  let p: ProcessApp;
  let month: string;
  beforeEach(async () => {
    p = await processApp(sandbox);
    month = p.a.now().toISOString().slice(0, 7);
  });
  afterEach(() => p?.close());
  /** A moment of that month, at noon in UTC, nine in the morning at the office. */
  const day = (nth: number) => new Date(`${month}-${String(nth).padStart(2, "0")}T12:00:00Z`);
  const state = async (client: string) => (await p.open(client, month)).state;

  test("what isn't there on the date is left to a person, and what they add or leave out finishes it", async () => {
    await p.goTo(day(19));
    await p.lendMail();
    p.portals.notOutUntil.set("alder", new Date(day(28)));
    p.portals.standing.set("revenue alder", "owes");
    await p.client({ id: "alder" });
    await p.call("months.start");
    await p.pass(3 * DAY);
    expect(await p.papers("alder", month)).toEqual({
      ...{ revenue: "hand: The portal says that something is owed or missing. Settle it there, then try again" },
      ...{ city: "hand: The date came first", fund: "got: itself" },
    });
    expect(await p.open("alder", month)).toMatchObject({ state: "hand", isLate: true, zip: null });
    expect(p.mail.drafts).toEqual([]);

    await p.byHand("alder", month, "city", "%PDF-1.7 by hand");
    await p.call("months.leave", { client: "alder", month, paper: "revenue" });
    await p.settle();
    expect(await p.open("alder", month)).toMatchObject({ state: "done", isLate: false, isAttached: true });
    expect(Object.values(zipOf(p.mail.drafts[0]?.raw ?? "").zip ?? {}).sort()).toEqual([
      expect.stringContaining(`fund alder ${month}`),
      "%PDF-1.7 by hand",
    ]);
    // Only a file that somebody added for this client and this month is taken.
    const path = `clients/birch/${month}/by-hand/x.pdf`;
    expect(await p.refusal("months.add", { client: "alder", month, paper: "city", path })).toBe("no_file");

    // What was left out is collected after all: another draft, for the first one is without it.
    p.portals.standing.clear();
    await p.call("months.again", { client: "alder", month, paper: "revenue" });
    await p.settle();
    expect(await state("alder")).toBe("done");
    expect(p.mail.drafts.map(({ raw }) => Object.keys(zipOf(raw).zip ?? {}).length)).toEqual([2, 3]);
  });

  test("a client of whom every document is left out is done with, and has no draft", async () => {
    p.portals.standing.set("revenue birch", "owes");
    await p.client({ id: "birch", papers: ["revenue"] });
    await p.call("months.start");
    await p.settle();
    await p.call("months.leave", { client: "birch", month, paper: "revenue" });
    await p.settle();
    expect(await state("birch")).toBe("left");
    expect(p.mail.drafts).toEqual([]);
    const running = await p.f.db.select().from(schema.workspaceAppExecutions);
    expect(running.filter(({ state }) => !["done", "cancelled"].includes(state))).toEqual([]);
  });

  test("nobody hears of what waits until a week before the date, then whoever looks after it once, until it is done", async () => {
    for (const id of ["cedar", "dogwood", "elder"]) p.portals.standing.set(`revenue ${id}`, "owes");
    await p.client({ id: "cedar", papers: ["revenue"], keeper: p.rui });
    await p.client({ id: "dogwood", papers: ["revenue"], keeper: p.rui });
    await p.client({ id: "elder", papers: ["revenue"], keeper: null });
    await p.client({ id: "filbert", papers: ["city"], keeper: p.bia });
    // Bia's is finished before anybody could hear of it.
    await p.lendMail(p.bia);
    await p.call("months.start");
    await p.pass(day(13));
    expect(await p.inbox()).toEqual([]);
    await p.pass(day(18));
    const title = `Documents of ${month}: 2 clients aren't ready`;
    expect((await p.inbox()).sort((a, b) => String(a.title).localeCompare(String(b.title)))).toEqual([
      { userId: p.owner, title: `Documents of ${month}: 1 client isn't ready`, line: "1 needs you" },
      { userId: p.rui, title, line: "2 need you" },
    ]);
    for (const client of ["cedar", "dogwood"]) await p.call("months.leave", { client, month, paper: "revenue" }, p.rui);
    await p.settle();
    expect((await p.inbox()).map(({ userId }) => userId)).toEqual([p.owner]);
  });

  test("a draft waits for whoever looks after the client to lend their mailbox, and one that nobody looks after for whoever asks", async () => {
    await p.client({ id: "ginkgo", papers: ["city"], keeper: p.rui });
    await p.client({ id: "hazel", papers: ["city"], keeper: null });
    await p.call("months.start");
    await p.settle();
    expect(await p.open("ginkgo", month)).toMatchObject({
      ...{ state: "mail", mailWhy: expect.stringContaining("hasn't let the app use their mailbox"), draftedBy: null },
    });
    expect(await p.open("hazel", month)).toMatchObject({ state: "mail", mailWhy: "Nobody looks after this client" });
    // Lent while Rui is there alone, it isn't used behind their back.
    await p.lendMail(p.rui, false);
    await p.settle();
    expect(await state("ginkgo")).toBe("mail");
    await p.lendMail(p.rui);
    await p.settle();
    expect(await p.open("ginkgo", month)).toMatchObject({ state: "done", draftedBy: p.rui });

    // Whoever presses for it gets it in their own mailbox, and one of them however many press at once.
    const pressed = await Promise.all(
      [p.rui, p.rui, p.rui].map((who) => p.refusal("months.draft", { client: "hazel", month }, who)),
    );
    expect(pressed.sort()).toEqual(["being_made", "being_made", "it did"]);
    expect(await p.open("hazel", month)).toMatchObject({ state: "done", draftedBy: p.rui, mailWhy: null });
    expect(p.mail.drafts.map(({ of }) => of)).toEqual([p.rui, p.rui]);
    expect(await p.refusal("months.draft", { client: "hazel", month }, p.bia)).toBe("it did");
    expect(p.mail.drafts).toHaveLength(2);
  });

  test("a mailbox that took the draft and never said so has one, and one that takes none leaves the client to a person", async () => {
    await p.lendMail();
    let [isCut, isFull] = [true, false];
    p.mail.answers((request) => {
      if (request.method !== "POST") return null;
      return isFull ? new Response("full", { status: 403 }) : null;
    });
    p.mail.lost = () => {
      const was = isCut;
      isCut = false;
      return was;
    };
    await p.client({ id: "iris", papers: ["city"] });
    await p.call("months.start");
    await p.pass(HOUR);
    expect(await state("iris")).toBe("done");
    expect(p.mail.drafts).toHaveLength(1);

    isFull = true;
    await p.client({ id: "juniper", papers: ["city"] });
    await p.call("months.start");
    await p.pass(DAY);
    expect(await p.open("juniper", month)).toMatchObject({
      state: "mail",
      mailWhy: "The mailbox didn't take the draft",
    });
    expect(await p.halted()).toBe(0);
    isFull = false;
    await p.call("months.draft", { client: "juniper", month });
    expect(await state("juniper")).toBe("done");
  });

  test("clients come from a spreadsheet whole or not at all, and one that is here keeps what it has", async () => {
    await p.client({ id: "kapok", name: "Kapok", papers: ["city"], keeper: p.rui });
    const paste = (rows: string) => ({ rows, keeper: p.bia, papers: ["fund"] });
    const refused = [
      "larch, Larch, office@larch.example.com\nmaple, Maple, nowhere",
      "larch, Larch, office@larch.example.com\nLARCH, Larch, office@larch.example.com",
      "a key with spaces, Larch, office@larch.example.com",
    ];
    for (const rows of refused) expect(await p.refusal("clients.paste", paste(rows))).toBe("bad_row");
    expect((await p.call("clients.list")).clients).toHaveLength(1);
    await p.call(
      "clients.paste",
      paste("larch\tLarch\toffice@larch.example.com\r\nkapok;Kapok & Co;new@kapok.example.com\r\n"),
    );
    expect((await p.call("clients.list")).clients).toEqual([
      {
        ...{ id: "kapok", name: "Kapok & Co", email: "new@kapok.example.com", keeper: p.rui },
        ...{ papers: ["city"], isActive: true, missing: [] },
      },
      {
        ...{ id: "larch", name: "Larch", email: "office@larch.example.com", keeper: p.bia },
        ...{ papers: ["fund"], isActive: true, missing: ["fund"] },
      },
    ]);
    const again = { id: "larch", name: "L", email: "l@example.com", keeper: null, papers: ["city"], isActive: true };
    expect(await p.refusal("clients.save", { ...again, isNew: true })).toBe("taken");
  });

  test("a client who is removed takes their work, browsers, accounts, sign-ins and files with them", async () => {
    p.portals.standing.set("fund maple", "always_captcha");
    p.comes(() => null);
    await p.client({ id: "maple" });
    await p.client({ id: "olive", papers: ["city"] });
    await p.call("months.start");
    await p.settle();
    expect(await p.open("maple", month)).toMatchObject({ state: "collecting" });
    await p.call("clients.remove", { client: "maple" });
    await p.settle();
    expect(await p.refusal("months.open", { client: "maple", month })).toBe("not_found");
    const files = await p.f.db.select().from(schema.workspaceAppStoredFiles);
    const live = files.filter((file) => file.state === "live").map(({ path }) => path);
    expect(live.length).toBeGreaterThan(0);
    expect(live.filter((path) => !path.startsWith("clients/olive/"))).toEqual([]);
    expect((await p.f.db.select().from(schema.workspaceAppAccounts)).map(({ key }) => key)).toEqual(["olive"]);
    const work = await p.f.db.select().from(schema.workspaceAppExecutions);
    expect(
      work.filter(({ title, state }) => title?.startsWith("maple") && !["done", "cancelled"].includes(state)),
    ).toEqual([]);
    expect(p.browser.open.size).toBe(0);
    await p.pass(DAY);
    expect(await state("olive")).toBe("mail");
  });

  test("the first of a month begins it for whoever is looked after, and once", async () => {
    await p.client({ id: "pine", papers: ["city"] });
    await p.client({ id: "quince", papers: ["city"] });
    const quince = { id: "quince", name: "Quince", email: "quince@example.com", keeper: null, papers: ["city"] };
    await p.call("clients.save", { ...quince, isActive: false, isNew: false });
    const now = p.a.now();
    // A minute past six there, and what a schedule may be late by.
    const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1, 9, 2));
    await p.goTo(next);
    await p.settle();
    month = next.toISOString().slice(0, 7);
    expect(await p.papers("pine", month)).toEqual({ city: "got: itself" });
    expect(await p.refusal("months.open", { client: "quince", month })).toBe("not_found");
    expect(await p.call("months.list")).toMatchObject({ now: month, missing: 0 });
    await p.call("months.start");
    await p.settle();
    expect(p.portals.sent).toHaveLength(1);
  });
});
