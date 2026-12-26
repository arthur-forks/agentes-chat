/** One client's documents, from the portals to the draft, and what gets in the way of each. */
import { afterAll, afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { schema } from "@agenteschat/db";
import { handIn } from "./assignments-app";
import { hasOpenssl } from "./certificate-files";
import { executionsSandbox } from "./executions-app";
import { wordsOf } from "./regulatory-portals";
import { DAY, HOUR, nthOf, type ProcessApp, processApp, zipOf } from "./regulatory-process-app";

setDefaultTimeout(60_000);

describe.skipIf(!hasOpenssl)("a client's documents of a month", () => {
  const sandbox = executionsSandbox();
  afterAll(() => sandbox.close());
  let p: ProcessApp;
  let month: string;
  beforeEach(async () => {
    p = await processApp(sandbox);
  });
  afterEach(() => p?.close());
  /** Begins the month with these clients, each with one document or with all three. */
  async function begin(...clients: Parameters<ProcessApp["client"]>[0][]) {
    for (const one of clients) await p.client(one);
    ({ month } = await p.call("months.start"));
  }
  const stands = async (client: string) => (await p.open(client, month)).papers[0];

  test("are collected and packed, and an email with them waits as a draft in the mailbox of whoever looks after them", async () => {
    await p.lendMail();
    await begin({ id: "alder", name: "Alder & Söhne" });
    await p.pass(DAY);
    expect(await p.open("alder", month)).toMatchObject({ state: "done", draftedBy: p.owner, isAttached: true });
    expect(await p.papers("alder", month)).toEqual({
      revenue: "got: itself",
      city: "got: itself",
      fund: "got: itself",
    });

    const [draft, ...others] = p.mail.drafts;
    expect(others).toEqual([]);
    expect(draft?.of).toBe(p.owner);
    const { headers, text, zip } = zipOf(draft?.raw ?? "");
    expect(headers).toContain("<alder@example.com>");
    expect(headers).toContain(Buffer.from("Alder & Söhne").toString("base64"));
    expect(text).toContain("- Statement of the fund");
    expect(zip).toEqual({
      [`clients/alder/${month}/service-tax-certificate.pdf`]: expect.stringContaining(wordsOf("city", "alder", month)),
      [`clients/alder/${month}/clearance-certificate.pdf`]: expect.stringContaining(wordsOf("revenue", "alder", month)),
      [`clients/alder/${month}/fund-statement.pdf`]: expect.stringContaining(wordsOf("fund", "alder", month)),
    });
    // Asked for and drafted, and nothing else: no address that sends was ever called.
    expect(new Set(p.mail.seen.filter((one) => one.startsWith("POST")))).toEqual(
      new Set(["POST /token", "POST /upload/gmail/v1/users/me/drafts"]),
    );
  });

  test("a page that doesn't load, an error in its place, a sign-in that ends, a file that breaks off or is none: tried again", async () => {
    const trouble = {
      slow: ["slow", "slow"],
      error: ["error"],
      breaks: ["breaks"],
      ends: ["signs_out"],
      none: ["no_pdf"],
    } as const;
    for (const [id, what] of Object.entries(trouble)) p.portals.trouble("city", id, ...what);
    await begin(...Object.keys(trouble).map((id) => ({ id, papers: ["city" as const] })));
    await p.settle();
    // Signed in again in the same go: nobody had to wait for that one.
    expect(await p.papers("ends", month)).toEqual({ city: "got: itself" });
    expect(await stands("breaks")).toMatchObject({ state: "open", why: "The portal didn't answer as it should" });
    await p.pass(2 * HOUR);
    const tries = await Promise.all(Object.keys(trouble).map(async (id) => [id, (await stands(id)).tries]));
    expect(Object.fromEntries(tries)).toEqual({ slow: 3, error: 2, breaks: 2, ends: 1, none: 2 });
    expect(p.portals.sent.sort()).toEqual(
      Object.keys(trouble)
        .map((id) => wordsOf("city", id, month))
        .sort(),
    );
  });

  test("one that never answers is raised after a day, and goes on once a person says so", async () => {
    p.portals.standing.set("city birch", "always_down");
    await begin({ id: "birch", papers: ["city"] });
    await p.pass(20 * HOUR);
    expect(await stands("birch")).toMatchObject({ state: "open" });
    await p.pass(6 * HOUR);
    expect(await stands("birch")).toMatchObject({
      state: "hand",
      why: "The portal didn't answer as it should",
      tries: 8,
    });
    p.portals.standing.clear();
    await p.call("months.again", { client: "birch", month });
    await p.settle();
    expect(await stands("birch")).toMatchObject({ state: "got", tries: 1 });
    expect(await p.refusal("months.again", { client: "birch", month })).toBe("nothing_waits");
  });

  test("a statement that takes the fund hours is asked for once, and one that isn't out yet is waited for", async () => {
    p.portals.notOutUntil.set("cedar", new Date(p.a.now().getTime() + 30 * HOUR));
    // The first go is cut off right after it asked.
    p.portals.trouble("fund", "cedar", "slow");
    await begin({ id: "cedar", papers: ["city", "fund"] });
    await p.pass(HOUR);
    expect(await p.papers("cedar", month)).toMatchObject({ city: "open: The portal is still making it" });
    await p.pass(2 * DAY);
    expect(await p.papers("cedar", month)).toEqual({ city: "got: itself", fund: "got: itself" });
    expect(p.portals.asks).toEqual([`cedar ${month}`]);
  });

  test("a captcha is left to somebody at the desk, one page at a time and in office hours, and the app goes on after them", async () => {
    const clients = ["dogwood", "elder", "filbert"];
    for (const id of clients) p.portals.trouble("city", id, "captcha");
    const cards: { hour: number; open: number }[] = [];
    p.comes(() => {
      const hour = new Intl.DateTimeFormat("en", { timeZone: "America/Sao_Paulo", hour: "numeric", hourCycle: "h23" });
      cards.push({ hour: Number(hour.format(p.a.now())), open: p.browser.open.size });
      return "solves";
    });
    await begin(...clients.map((id) => ({ id, papers: ["city" as const] })));
    // Over a weekend too, whatever day it is.
    await p.pass(4 * DAY);
    for (const id of clients) expect(await p.papers(id, month)).toEqual({ city: "got: person" });
    expect(cards).toHaveLength(3);
    for (const { hour, open } of cards) {
      expect(hour).toBeGreaterThanOrEqual(9);
      expect(hour).toBeLessThan(17);
      expect(open).toBe(1);
    }
    const said = await p.f.db.select().from(schema.workspaceAppHandOffs);
    expect(said[0]?.doing).toMatch(/^City hall of Client (dogwood|elder|filbert): type the letters of the picture/);
  });

  test("where nobody comes it is asked three times, and one who gives up is heard at once: then it is theirs to do by hand", async () => {
    for (const id of ["ginkgo", "hazel"]) p.portals.standing.set(`city ${id}`, "always_captcha");
    p.comes((doing) => (doing.includes("hazel") ? "gives_up" : null));
    await begin({ id: "ginkgo", papers: ["city"] }, { id: "hazel", papers: ["city"] });
    await p.pass(5 * DAY);
    expect(await stands("hazel")).toMatchObject({
      state: "hand",
      why: "Whoever came to the page couldn't get past it",
    });
    expect(await stands("ginkgo")).toMatchObject({
      ...{ state: "hand", why: "Nobody came to the page the portal asked a question on", tries: 3 },
    });
    expect(p.browser.open.size).toBe(0);
  });

  test("a page that changed: the agent says which link it is, once for all, and one it finds nothing on is raised", async () => {
    const renamed = "Certificate of taxes on services (PDF)";
    p.portals.renamed.city = renamed;
    p.agent((request) => handIn({ link: nthOf(request, renamed) }));
    await begin(...["iris", "juniper", "kapok"].map((id) => ({ id, papers: ["city" as const] })));
    await p.pass(DAY);
    const how = await Promise.all(["iris", "juniper", "kapok"].map(async (id) => (await stands(id)).how));
    // Whoever came after went by what the first one's was called.
    expect(how.sort()).toEqual(["agent", "itself", "itself"]);
    expect(p.asked).toHaveLength(1);
    expect(p.asked[0]).toContain("Service tax certificate");

    p.portals.renamed.revenue = "Something else";
    p.agent(() => handIn({ link: null }));
    await p.client({ id: "larch", papers: ["revenue"] });
    await p.call("months.start");
    await p.pass(DAY);
    expect(await stands("larch")).toMatchObject({ state: "hand", why: expect.stringContaining("page changed") });
    expect(p.browser.open.size).toBe(0);
  });

  test("a number the agent makes up leads nowhere", async () => {
    p.portals.renamed.city = "Another name";
    p.agent(() => handIn({ link: 57 }));
    await begin({ id: "maple", papers: ["city"] });
    await p.pass(DAY);
    expect(await stands("maple")).toMatchObject({ state: "hand" });
    expect(p.portals.sent).toEqual([]);
  });

  test("a password the portal refuses isn't tried again: the account needs reconnecting, and then it goes on by itself", async () => {
    await p.client({ id: "olive", papers: ["city", "revenue"] });
    p.portals.passwords.set("city olive", "another one");
    ({ month } = await p.call("months.start"));
    // Nobody connected an account for this one.
    await p.call("clients.save", {
      ...{
        id: "pine",
        name: "Pine",
        email: "pine@example.com",
        keeper: null,
        papers: ["fund"],
        isActive: true,
        isNew: true,
      },
    });
    await p.call("months.start");
    await p.pass(DAY);
    expect(await stands("olive")).toMatchObject({ paper: "city", state: "hand", isAccount: true, tries: 1 });
    expect(await stands("pine")).toMatchObject({ state: "hand", isAccount: true, tries: 1 });
    const missing = async () =>
      Object.fromEntries(
        (await p.call("clients.list")).clients.map(({ id, missing }: Record<string, unknown>) => [id, missing]),
      );
    expect(await missing()).toEqual({ olive: ["city"], pine: ["fund"] });

    await p.connect("olive", ["city"]);
    await p.connect("pine", ["fund"]);
    await p.pass(DAY);
    expect(await p.papers("olive", month)).toEqual({ city: "got: itself", revenue: "got: itself" });
    expect(await p.papers("pine", month)).toEqual({ fund: "got: itself" });
    expect(await missing()).toEqual({ olive: [], pine: [] });
  });

  test("something the client owes is raised at once, with the certificate shown to the portal alone", async () => {
    p.portals.standing.set("revenue quince", "owes");
    await begin({ id: "quince", papers: ["revenue"] });
    await p.settle();
    expect(await stands("quince")).toMatchObject({ state: "hand", why: expect.stringContaining("owed"), tries: 1 });
    expect(p.browser.shown[0]).toMatchObject({ name: "quince", hosts: ["revenue.example.org", "id.example.org"] });
  });

  test("while the computer is off the visits wait, with no try counted, and are made once it is back", async () => {
    await p.client({ id: "rowan" });
    await p.power(false);
    ({ month } = await p.call("months.start"));
    await p.pass(14 * HOUR);
    expect((await p.open("rowan", month)).papers.map(({ tries }: { tries: number }) => tries)).toEqual([0, 0, 0]);
    await p.power(true);
    await p.pass(DAY);
    expect(await p.papers("rowan", month)).toEqual({
      revenue: "got: itself",
      city: "got: itself",
      fund: "got: itself",
    });
    expect(await p.halted()).toBe(0);
  });
});
