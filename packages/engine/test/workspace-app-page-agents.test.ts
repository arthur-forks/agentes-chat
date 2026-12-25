import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import type { CaptchaSolver, VisitDriven } from "@agenteschat/adapters";
import { eq, schema } from "@agenteschat/db";
import {
  appExecution,
  cancelRun,
  changeAppAccess,
  changeAppState,
  createAppVisits,
  createRole,
  decideApproval,
  type PageRefusal,
  setMemberRoles,
} from "../src/index";
import { handIn, use } from "./assignments-app";
import { executionsSandbox, MINUTE } from "./executions-app";
import { addMember } from "./fixtures";
import { connectedComputer } from "./machine-fixtures";
import { lastSaid, PASSWORD, type PageAgentsApp, pageAgentsApp } from "./page-agents-app";
import { guideOf, SHOP } from "./visits-app";

setDefaultTimeout(60_000);
const sandbox = executionsSandbox();
let app: PageAgentsApp;
const open = async (options?: Parameters<typeof pageAgentsApp>[1]) => {
  app = await pageAgentsApp(sandbox, options);
};
afterEach(() => app?.a.close());

const HERE = `https://${SHOP}/orders`;
const CHANGES_HANDS = (all: string[]) => all.filter((one, i) => one !== all[i - 1]);

describe("a page given to an agent with the work", () => {
  test("its browser tools are that page's for the run, and the code goes on in it afterwards", async () => {
    await open();
    let read = "";
    app.works(
      () => use("browser_read", {}),
      (request) => {
        read = lastSaid(request);
        return use("browser_do", {
          steps: [
            { do: "fill", target: "e2", text: "912" },
            { do: "click", target: "e4" },
          ],
        });
      },
      () => handIn("It is on its way."),
    );
    const id = await app.asks();
    expect(await app.result(id)).toMatchObject({
      meanwhile: { reason: "handed_over" },
      how: { status: "answered", answer: "It is on its way." },
      after: "Orders",
    });
    expect(JSON.stringify(app.requests[0]?.messages)).toContain(`It goes to ${SHOP} and nowhere else`);
    expect(read).toContain(HERE);
    expect(read).toContain('button "Search" [ref=e4]');
    expect(app.computer.driven).toContainEqual({ does: "fill", at: { seen: "e2" }, text: "912" });
    expect(app.computer.driven).toContainEqual({ does: "click", at: { seen: "e4" } });
    expect(app.own).toEqual([]);
    expect(CHANGES_HANDS(app.computer.holds)).toEqual(["nobody", "agent", "code"]);
  });

  test("the same agent has its own browser in any other run, also of the same app", async () => {
    await open({ machines: true });
    await connectedComputer(app.f);
    const page = await app.working();
    const other = await app.working({}, "plain");
    expect(other.runId).not.toBe(page.runId);
    const [its, own] = [await page.names(), await other.names()];
    expect(own).toContain("browser_tabs");
    expect(its).not.toContain("browser_tabs");
    await other.use("browser_read");
    expect(app.computer.driven).toEqual([]);
    expect(app.own.length).toBeGreaterThan(0);
    // Nor by the page's own door.
    await expect(app.a.visits.agents.drive(other.runId, { does: "see" })).rejects.toThrow("isn't yours any more");
  });

  test("a Step that is tried again gave it once, and is told which page the agent had", async () => {
    await open();
    const id = await app.asks({ fails: "once" });
    await app.later(1000);
    const [first, second] = await app.a.rows();
    const result = await app.result(id);
    expect(result).toMatchObject({ how: { status: "answered" }, page: first?.id, kept: second?.id, after: "Orders" });
    expect(await app.f.db.$count(schema.workspaceAppAssignments)).toBe(1);
  });

  test("the execution's page says whom it waits for and who has it, to whoever may know of the agent", async () => {
    await open();
    const { deps, asking, app: its } = app.a;
    const browsers = async (id: string, userId = asking.userId) =>
      (await appExecution(deps as never, { ...asking, userId, app: its.id }, id)).browsers;
    const id = await app.gives();
    expect(await browsers(id)).toMatchObject([{ held: "waiting", waitsFor: "agent", heldBy: null }]);
    await app.assignments.sweep();
    expect(await browsers(id)).toMatchObject([{ held: "agent", waitsFor: null, heldBy: app.f.agent.name }]);
    // Somebody who looks after apps, and may not know of a private agent, reads that some agent has it.
    const { db, org, owner } = app.f;
    const leo = await addMember(db, org.id, "member", "leo");
    const keepers = await createRole(db, owner.id, org.id, { name: "Keepers", permissions: ["manage_apps"] });
    await setMemberRoles(db, owner.id, org.id, leo.id, [keepers.id]);
    await db.update(schema.agents).set({ audienceMode: "owner", ownerUserId: owner.id });
    expect(await browsers(id, leo.id)).toMatchObject([{ held: "agent", heldBy: null }]);
  });

  test("a page that is out goes to nobody else", async () => {
    await open();
    const id = await app.asks({ twice: true });
    expect(await app.result(id)).toMatchObject({ again: { reason: "handed_over" }, how: { status: "answered" } });
    expect(await app.f.db.$count(schema.workspaceAppAssignments)).toBe(1);
  });
});

describe("what an agent can do there", () => {
  const TOOLS = [
    ...["browser_back", "browser_check", "browser_click", "browser_do", "browser_fill", "browser_open"],
    ...["browser_press", "browser_read", "browser_screenshot", "browser_scroll", "browser_select", "browser_solve"],
    ...["browser_wait"],
  ];

  test("these and nothing else: no tab, file, profile, computer, login of the Vault or person", async () => {
    await open();
    const page = await app.working();
    const listed = (await page.specs()).filter(({ name }) => name.startsWith("browser_"));
    expect(listed.map(({ name }) => name).sort()).toEqual(TOOLS);
    const asked = JSON.stringify(listed.map(({ inputSchema }) => inputSchema));
    for (const key of ["computer", "viewport", "login"]) expect(asked).not.toContain(`"${key}":`);
    for (const [name, input] of [
      ["browser_tabs", { action: "list" }],
      ["browser_close", {}],
      ["browser_upload", { target: "e2", path: "a.txt" }],
      ["browser_make_password", { name: "NEW" }],
      ["browser_profile", { action: "use", profile: "mine" }],
      ["browser_ask_person", { instructions: "Sign in" }],
      ["request_secret", { name: "PORTAL", purpose: "Sign in", target: "browser", site: SHOP }],
    ] as const)
      expect([name, (await page.use(name, input)).isError]).toEqual([name, true]);
    expect([app.own, app.computer.driven]).toEqual([[], []]);
  });

  test("it goes by a number the page gave, over https alone, and hears in words what the page refuses", async () => {
    await open();
    app.page({ open: { refused: { code: "insecure_address", what: "elsewhere.example.com" } } });
    const page = await app.working();
    for (const [name, input] of [
      ["browser_open", { url: "http://shop.example.com/" }],
      ["browser_open", { url: "javascript:alert(document.cookie)" }],
      ["browser_open", { url: "https://elsewhere.example.com/" }],
      ["browser_do", { steps: [{ do: "type_secret", target: "e3", login: crypto.randomUUID() }] }],
      ["browser_do", { steps: [{ do: "click", target: "the button that isn't there" }] }],
    ] as const)
      expect([name, input, (await page.use(name, input)).isError]).toEqual([name, input, true]);
    const said = await page.use("browser_open", { url: "https://elsewhere.example.com/" });
    expect(said.content).toContain("goes nowhere but to its own sites");
    expect(app.computer.driven.filter(({ does }) => !["see", "open"].includes(does))).toEqual([]);
  });

  test("a script of its own has the page's moves and nothing of its cookies or storage", async () => {
    await open();
    app.page({ read: { text: "912 on its way" } });
    const page = await app.working();
    const run = (code: string) => page.use("browser_do", { steps: [{ do: "script", code }] });
    expect((await run('return page.text("#order")')).content).toContain("912 on its way");
    expect((await run("return Object.keys(page).sort().join(' ')")).content).not.toMatch(/cookie|storage|evaluate/i);
    for (const code of ["return document.cookie", "return page.cookies()", "return localStorage.length"])
      expect([code, (await run(code)).content]).toEqual([
        code,
        expect.stringMatching(/not defined|not a function|has/),
      ]);
    expect(app.computer.driven.filter(({ does }) => !["see", "read"].includes(does))).toEqual([]);
  });

  test("it sees the page as a picture, which nothing else of the run holds", async () => {
    await open();
    app.works(
      () => use("browser_screenshot", {}),
      () => handIn("Seen."),
    );
    await app.asks();
    expect(JSON.stringify(app.requests[1]?.messages)).toContain("cGljdHVyZQ==");
  });

  test("where it may only look, it looks", async () => {
    await open({ level: "look" });
    const page = await app.working();
    expect((await page.use("browser_read")).isError).toBeFalsy();
    for (const [name, input] of [
      ["browser_click", { target: "e4" }],
      ["browser_do", { steps: [{ do: "click", target: "e4" }] }],
      ["browser_solve", {}],
    ] as const)
      expect((await page.use(name, input)).content).toContain("only look and tell");
    expect(app.computer.driven).toEqual([{ does: "see" }]);
  });

  test("of an agent that asks for every change a person is asked, and what they said yes to is done on that page", async () => {
    await open();
    const { f } = app;
    await f.db.update(schema.agents).set({ approvalsLevel: "always" });
    app.works(
      () => use("browser_click", { target: "e4", why: "The order can only be found by pressing Search on this page." }),
      () => handIn("Found."),
    );
    const id = await app.asks();
    const [card] = await f.db.select().from(schema.approvals);
    expect(card).toMatchObject({ status: "pending", tool: "browser_click" });
    expect(app.computer.driven).toEqual([]);
    await decideApproval(f.jobDeps, f.owner.id, f.org.id, card?.id ?? "", { decision: "approve" });
    await app.settle();
    expect(app.computer.driven).toContainEqual({ does: "click", at: { seen: "e4" } });
    expect(app.own).toEqual([]);
    expect(await app.result(id)).toMatchObject({ how: { answer: "Found." } });
  });
});

describe("a captcha on it", () => {
  const FORM = {
    ...{ fingerprint: "a".repeat(64), method: "post", action: `${HERE}/search`, cardFields: false },
    ...{ fields: [{ type: "text", label: "Order number" }], submits: [{ label: "Search", enabled: true }] },
  };
  const DETECTED: VisitDriven = {
    captcha: {
      status: "detected",
      descriptor: {
        ...{ kind: "hcaptcha_standard", origin: `https://${SHOP}`, pageUrl: HERE, sitekey: "public-test-sitekey" },
        widget: { id: "widget-1", fingerprint: "fingerprint-1", expiresAt: Date.now() + 90_000 },
      },
      form: FORM,
    } as Extract<VisitDriven, { captcha: unknown }>["captcha"],
  };
  const asked: unknown[] = [];
  const solver: CaptchaSolver = {
    id: "ninetile",
    capabilities: () => ({ kinds: ["hcaptcha_standard"], disclosures: [], maxChargeNanoUsd: 1_000_000 }),
    submit: async (what) => {
      asked.push(what);
      return {
        ...{ status: "solved", providerAttemptId: "one", chargedNanoUsd: 700_000 },
        artifact: { token: "P1_ephemeral-test-token", userAgent: "Mozilla/5.0 (a test)" },
      };
    },
    poll: () => Promise.reject(new Error("it was solved at once")),
    cancel: async () => ({ status: "cancelled" }),
  };
  const solving = { solvers: { ninetile: solver }, providerOrder: () => ["ninetile"] };
  const meets = async (brief: string) => {
    asked.length = 0;
    await open({ solving });
    let isSent = false;
    app.page({
      captcha: () => (isSent ? { captcha: { status: "cleared" } } : DETECTED),
      solve: () => {
        isSent = true;
        return { solved: { status: "applied", submission: "navigated" } };
      },
    });
    app.works(
      () => use("browser_solve", {}),
      (request) => handIn(lastSaid(request)),
    );
    const id = await app.asks({ brief });
    return app.result(id);
  };

  test("is solved there, on the app's page and on what the app asked, and the agent goes on", async () => {
    const { how } = await meets("Find the order 912.");
    expect(how).toMatchObject({ status: "answered" });
    expect(asked).toHaveLength(1);
    const sent = app.computer.driven.flatMap((drive) => (drive.does === "solve" ? [drive.request] : []));
    expect(sent).toHaveLength(1);
    expect(app.own).toEqual([]);
    expect(JSON.stringify([how, app.requests])).not.toContain("P1_ephemeral");
  });

  test("and its form isn't sent where the app says not to", async () => {
    await meets("Fill in the search and don't send it.");
    expect(app.computer.driven.some(({ does }) => does === "solve")).toBe(false);
    expect(asked).toEqual([]);
  });
});

describe("a password of the app's account", () => {
  test("is typed by the platform where the agent says, by its field's name, and nobody reads it", async () => {
    await open();
    await app.connect();
    const said: string[] = [];
    app.works(
      () => use("browser_type_secret", { target: "e3", secret: "password" }),
      (request) => {
        said.push(lastSaid(request));
        return use("browser_type_secret", { target: "e3", secret: "pin" });
      },
      (request) => {
        said.push(lastSaid(request));
        return handIn("Signed in.");
      },
    );
    const id = await app.asks({ portal: true });
    expect(await app.result(id)).toMatchObject({ how: { answer: "Signed in." } });
    expect(app.computer.typed).toEqual([{ value: PASSWORD, hosts: [SHOP], target: { seen: "e3" } }]);
    expect(said[0]).not.toContain("couldn't");
    expect(said[1]).toContain("has no field");
    expect(said[1]).toContain("user, password");
    const { db } = app.f;
    const kept = await Promise.all([
      db.select().from(schema.agentRunSteps),
      db.select().from(schema.agentRuns),
      db.select().from(schema.messages),
      db.select().from(schema.auditLog),
      db.select().from(schema.workspaceAppExecutionLogs),
    ]);
    expect(JSON.stringify([kept, app.requests, app.computer.driven])).not.toContain(PASSWORD.slice(0, 8));
  });

  test("a page the app opened with none offers no such tool", async () => {
    await open();
    await app.connect();
    const page = await app.working();
    expect((await page.use("browser_type_secret", { target: "e3", secret: "password" })).isError).toBe(true);
    expect(app.computer.typed).toEqual([]);
  });

  test("one that was taken away meanwhile isn't typed, and the agent hears why", async () => {
    await open();
    await app.connect();
    const page = await app.working({ portal: true });
    await app.f.db.delete(schema.workspaceAppAccounts);
    const said = await page.use("browser_type_secret", { target: "e3", secret: "password" });
    expect(said).toMatchObject({ isError: true });
    expect(said.content).toContain("isn't connected");
  });
});

describe("the wait hears one end, and the page is the code's again", () => {
  /** The run goes on in the middle of what `then` does, and tries the page once more. */
  const ended = async (then: (id: string, runId: string) => Promise<unknown>, input: object = {}) => {
    const page = await app.working(input);
    await page.use("browser_read");
    await then(page.id, page.runId);
    await app.assignments.sweep();
    const [before, driven] = [await page.use("browser_read"), app.computer.driven.length];
    expect(before.isError).toBe(true);
    await page.use("browser_click", { target: "e4" });
    expect(app.computer.driven).toHaveLength(driven);
    app.works(() => handIn("Too late."));
    await app.settle();
    return page.id;
  };
  const { deps, asking } = { deps: () => app.a.deps, asking: () => app.a.asking };

  test.each([
    [
      "it was stopped by a person",
      "stopped",
      (_: string, run: string) => cancelRun(app.f, app.f.owner.id, app.f.org.id, run),
    ],
    ["the agent's manager switched the app off", "unavailable", () => app.share({ isOn: false })],
    [
      "the agent was taken back",
      "unavailable",
      () => changeAppAccess(deps(), asking(), { changes: [], agentsOut: ["clerk"] }),
    ],
  ] as const)("%s", async (_, status, then) => {
    await open();
    const id = await ended(then);
    expect(await app.result(id)).toMatchObject({ how: { status }, after: "Orders" });
    expect(await app.visit()).toMatchObject({ held: null });
  });

  test("the time its body waits ran out", async () => {
    await open();
    const id = await ended(() => app.later(6 * MINUTE), { timeout: "5 minutes" });
    expect(await app.result(id)).toMatchObject({ how: null, after: "Orders" });
  });

  test("its run ended with nothing said", async () => {
    await open();
    app.works(() => ({ chunks: [], stopReason: "end_turn" }));
    const id = await app.asks();
    expect(await app.result(id)).toMatchObject({ how: { status: "failed" }, after: "Orders" });
  });
});

describe("a page that closed", () => {
  test("before the agent began: the work never begins, and the wait hears why", async () => {
    await open();
    const id = await app.gives();
    expect(await app.visit()).toMatchObject({ held: "waiting" });
    const access = { folders: [], tools: { claude: false, codex: false, commands: false, apps: false } };
    await app.f.db.update(schema.machines).set({ access });
    await app.a.tick();
    app.works(() => handIn("It should never be asked."));
    await app.settle();
    expect(await app.result(id)).toMatchObject({
      how: { status: "failed", reason: expect.stringContaining("visit_expired") },
      after: { code: "visit_expired", reason: "switched_off" },
    });
    expect(app.requests).toEqual([]);
  });

  test("while the agent has it: its tools say so, it hands in what it has, and the code hears that it is gone", async () => {
    await open();
    let said = "";
    app.works(
      () => {
        app.computer.restart();
        return use("browser_read", {});
      },
      (request) => {
        said = lastSaid(request);
        return handIn("I saw nothing.");
      },
    );
    const id = await app.asks();
    expect(said).toContain("isn't yours any more");
    expect(await app.result(id)).toMatchObject({
      how: { status: "answered", answer: "I saw nothing." },
      after: { code: "visit_expired" },
    });
  });

  test("with its execution, which was cancelled, or its app, which was paused", async () => {
    await open();
    const cancelled = await app.working();
    await cancelled.use("browser_read");
    await app.a.call("cancel", { name: "asks", id: cancelled.id });
    await app.settle();
    await app.a.tick();
    expect(await app.visit()).toMatchObject({ endedAt: expect.any(Date), held: null });
    const paused = await app.working();
    await paused.use("browser_read");
    await changeAppState(deps(), asking(), "pause");
    expect((await paused.use("browser_read")).content).toContain("isn't yours any more");
    await app.a.tick();
    expect((await app.a.rows()).map(({ endedAt }) => endedAt !== null)).toEqual([true, true]);
  });
  const { deps, asking } = { deps: () => app.a.deps, asking: () => app.a.asking };
});

describe("a Step whose failure goes to an agent", () => {
  const breaks = async (input: object = {}) => {
    const id = await app.asks(input, "breaks");
    return id;
  };
  const brief = async () => (await app.given()).brief;

  test("leaves it the page with what went wrong and a picture, and the body goes on from there", async () => {
    await open();
    app.computer.does = ({ verb }) =>
      verb === "screenshot"
        ? app.computer.makes("page.png", "a picture")
        : { value: verb === "text" ? "Orders" : null };
    app.works(
      () => use("browser_read", {}),
      () => handIn("The total is 912."),
    );
    const id = await breaks();
    expect(await app.result(id)).toMatchObject({
      ...{ code: "step_failed", reason: "changed", after: "Orders" },
      how: { status: "answered", answer: "The total is 912." },
    });
    for (const part of ["Reads the total of the order 912", "changed. The total isn't where it was", "page.png"])
      expect(await brief()).toContain(part);
    expect((await app.given()).files).toMatchObject([{ name: "page.png" }]);
    expect(app.computer.driven).toEqual([{ does: "see" }]);
    expect(await app.a.rows()).toHaveLength(1);
  });

  test("only once it isn't tried again, and with no picture where none could be made", async () => {
    await open();
    const id = await app.a.start("breaks", { limit: 1, throws: 1 });
    await app.settle();
    await app.later(1000);
    expect((await app.a.row(id)).result).toBe("read");
    expect(await app.f.db.$count(schema.workspaceAppAssignments)).toBe(0);
    await breaks({ throws: 99 });
    expect(await brief()).not.toContain("The picture");
  });

  test("fails as any other where it left no page open", async () => {
    await open();
    expect(await app.result(await breaks({ closes: true }))).toEqual({
      code: "step_failed",
      reason: "changed",
    } as never);
    expect(await app.f.db.$count(schema.workspaceAppAssignments)).toBe(0);
  });

  test("that its body doesn't catch leaves the execution Halted, and nobody works on it", async () => {
    await open();
    const id = await app.a.start("breaks", { lets: true });
    await app.settle();
    expect(await app.a.row(id)).toMatchObject({ state: "halted", halt: { why: "step_failed" } });
    expect(await app.given()).toMatchObject({ state: "stopped", why: "ended" });
  });

  test("names an agent that the app declares, or its body fails at once", async () => {
    await open();
    const id = await app.a.start("breaks", { to: "nobody" });
    await app.settle();
    expect(await app.a.row(id)).toMatchObject({
      halt: { why: "body_failed", error: { code: "not_bound", what: "nobody" } },
    });
    expect(app.computer.asked).toBe(0);
  });

  test("gives it once, also where the server ended before the failure was written down", async () => {
    await open();
    const { visits } = app.a;
    const { stepOver } = visits;
    const { workspaceAppExecutionWork: work } = schema;
    let lost = 0;
    visits.stepOver = async (...asked) => {
      if (lost++ === 0) await app.f.db.update(work).set({ claim: crypto.randomUUID() });
      return stepOver(...asked);
    };
    const id = await app.a.start("breaks", {});
    await app.settle();
    expect((await app.a.row(id)).state).not.toBe("done");
    app.a.later(2 * MINUTE);
    await app.a.executions.sweep();
    await app.settle();
    const [first] = await app.a.rows();
    expect(await app.result(id)).toMatchObject({ how: { status: "answered" }, after: "Orders" });
    expect(await app.f.db.$count(schema.workspaceAppAssignments)).toBe(1);
    expect(await app.given()).toMatchObject({ visitId: first?.id });
  });
});

describe("a server that ended", () => {
  test("leaves the page with the agent, and the next tells the computer so before anything is done", async () => {
    await open();
    const page = await app.working();
    await page.use("browser_read");
    const { f, computer } = app;
    const { blobs, appDatabases } = app.a.deps;
    const next = createAppVisits({ db: f.db, machines: computer, blobs, appDatabases, now: app.a.now });
    computer.holds.length = 0;
    await next.agents.drive(page.runId, { does: "see" });
    await next.agents.drive(page.runId, { does: "see" });
    expect(computer.holds).toEqual(["agent"]);
    app.works(() => handIn("After the restart."));
    await app.settle();
    expect(await app.result(page.id)).toMatchObject({ how: { answer: "After the restart." }, after: "Orders" });
    // What the one before may still ask is no more the run's.
    const late: PageRefusal = await next.agents.drive(page.runId, { does: "see" }).catch((error) => error);
    expect(late).toMatchObject({ over: true });
    const [row] = await f.db.select().from(schema.workspaceAppVisits).where(eq(schema.workspaceAppVisits.kept, true));
    expect(row).toBeUndefined();
  });
});

test("the Building guide's own example has an agent send the form its code couldn't, and reads the receipt", async () => {
  const [send] = await guideOf("const send");
  const index = `import { defineApp, durable, mutation, need, PlatformError, z } from "@agenteschat/app";
${send}
export default defineApp({
  name: "Forms", description: "Sends each month's form.", language: "en",
  needs: {
    shop: need.browser({ label: "Sends the form", sites: ["${SHOP}"] }),
    helper: need.agent({ label: "Sends the form where the page changed" }),
  },
  durable: { send },
  tools: {
    begin: mutation({ description: "Sends one", input: z.object({ client: z.string() }) }, async (ctx, { client }) =>
      (await ctx.durable.send.start({ client })).id),
  },
});
`;
  await open({ files: { "index.ts": index } });
  const rows = { rows: [], cut: false };
  let isSent = false;
  app.computer.does = ({ verb }) => {
    if (verb === "click") return { refused: { code: "element_not_found", what: "Send", seconds: 10 } };
    return { value: verb === "all" ? rows : isSent ? "Receipt 31" : null };
  };
  app.works(() => {
    isSent = true;
    return handIn("Sent. The receipt is 31.");
  });
  const id = (await app.a.call("begin", { client: "ana" })) as string;
  for (let i = 0; i < 4; i++) await app.later(MINUTE);
  await app.settle();
  expect((await app.given()).brief).toContain("Sends the month's form of ana: the button is Send, once");
  expect((await app.a.row(id)).result).toBe("Receipt 31");
});
