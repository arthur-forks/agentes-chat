/**
 * The monthly documents of `docs/examples/regulatory-process`, whole and as a person would take them: with made-up clients,
 * stand-in portals in a stand-in browser, a mailbox, people at the desk, the workspace's agent, and a clock the test moves.
 */
import { request as httpRequest } from "node:http";
import { and, eq, isNull, rowsOf, schema, sql } from "@agenteschat/db";
import type { ModelRequest } from "@agenteschat/providers";
import type { FakeReply } from "@agenteschat/providers/testing";
import { Glob } from "bun";
import {
  ACCOUNT_CHANGE_JOB,
  APP_HALTED_JOB,
  APP_NOTICE_JOB,
  type AppScheduleDeps,
  appAccountOfKey,
  appChanged,
  arriveAppSignIn,
  changeAppAccess,
  connectAppAccount,
  createAppAccountChanges,
  createAppHandOffs,
  createAppSchedules,
  createSignInWire,
  decideReachRequest,
  deliverAppNotice,
  drainOutbox,
  FIRING_JOB,
  finishAppSignIn,
  HAND_OFF_JOB,
  listAppAccounts,
  pageUpload,
  saveSignInClient,
  startAppSignIn,
  startPageUpload,
  tellOfHaltedNow,
} from "../src/index";
import { APP_CHANGED_JOB } from "../src/workspace-apps/database/changes";
import { readZip } from "../src/zip";
import { agentAtWork, handIn } from "./assignments-app";
import { type MadeCertificate, makeCertificate, packCertificate } from "./certificate-files";
import { type executionsSandbox, MINUTE, type Outside } from "./executions-app";
import { addMember } from "./fixtures";
import { channel, join } from "./places-app";
import { CAPTCHA, type PortalOf, portalsOf } from "./regulatory-portals";
import { standInBrowser } from "./stand-in-browser";
import { SYSTEM, visitsApp } from "./visits-app";

const HERE = new URL("../../../docs/examples/regulatory-process/", import.meta.url).pathname;
/** As it stands in the folder. */
export const SOURCE: Record<string, string> = {};
for (const path of new Glob("**/*").scanSync(HERE)) SOURCE[path] = await Bun.file(HERE + path).text();

/** With the time from a table of the test's, which is all that is changed in it: an app's code has the real clock. */
export const TIMED: Record<string, string> = {
  ...SOURCE,
  "lib/clock.ts": (SOURCE["lib/clock.ts"] as string).replace(
    /export const now = .*;\n/,
    `export const now = async (ctx: Ctx): Promise<Date> =>
  new Date((await ctx.sql.exec<{ at: string }>("select at from test_clock")).rows[0]?.at ?? "never");\n`,
  ),
  "migrations/0002_test_clock.sql": `create table test_clock (at timestamptz not null);
insert into test_clock values (now());`,
};
if (!TIMED["lib/clock.ts"]?.includes("test_clock")) throw new Error("the app reads its clock another way now");

export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;
const PASSWORD = "correct horse";
const PUBLIC_URL = "https://chat.example.com";

/** A mailbox service: who has which token, and the drafts in each mailbox. It knows no way to send. */
function mailService() {
  const drafts: { of: string; id: string; raw: string }[] = [];
  const seen: string[] = [];
  let answers = (_: Request): Response | null => null;
  const its = {
    /** Whether the answer to a draft it just took gets lost on its way. */
    lost: () => false,
  };
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    maxRequestBodySize: 64 * 1024 * 1024,
    async fetch(request) {
      const url = new URL(request.url);
      seen.push(`${request.method} ${url.pathname}`);
      if (url.pathname === "/.well-known/openid-configuration")
        return Response.json({
          issuer: "https://accounts.google.com",
          authorization_endpoint: "https://accounts.google.com/o/oauth2/v2/auth",
          token_endpoint: "https://oauth2.googleapis.com/token",
        });
      if (url.pathname === "/token") {
        const code = new URLSearchParams(await request.text()).get("code");
        return Response.json({ access_token: `token-of-${code}`, token_type: "Bearer" });
      }
      const said = answers(request);
      if (said) return said;
      const of = /^Bearer token-of-(.+)$/.exec(request.headers.get("authorization") ?? "")?.[1];
      if (!of) return new Response("who is it?", { status: 401 });
      if (url.pathname === "/gmail/v1/users/me/profile") return Response.json({ emailAddress: `${of}@example.com` });
      if (url.pathname === "/gmail/v1/users/me/drafts" && request.method === "GET") {
        const id = url.searchParams.get("q")?.replace("rfc822msgid:", "");
        const found = drafts.filter((one) => one.of === of && one.raw.includes(`Message-ID: <${id}>`));
        return Response.json(
          found.length > 0 ? { drafts: found.map(({ id }) => ({ id })) } : { resultSizeEstimate: 0 },
        );
      }
      if (url.pathname === "/upload/gmail/v1/users/me/drafts" && request.method === "POST") {
        if (request.headers.get("content-type") !== "message/rfc822") return new Response("no email", { status: 400 });
        const draft = { of, id: `draft-${drafts.length + 1}`, raw: await request.text() };
        drafts.push(draft);
        if (its.lost()) return new Response("gone", { status: 502 });
        return Response.json({ id: draft.id });
      }
      return new Response("nothing here", { status: 404 });
    },
  });
  return Object.assign(its, {
    drafts,
    seen,
    answers: (how: typeof answers) => {
      answers = how;
    },
    outside: {
      request: ((options: Record<string, unknown>, onAnswer: (res: unknown) => void) => {
        const { method, path, headers, hostname } = options;
        const to = { hostname: "127.0.0.1", port: server.port, method, path, agent: false };
        return httpRequest({ ...to, headers: { host: hostname, ...(headers as object) } } as never, onAnswer);
      }) as unknown as Outside["request"],
      resolve: async () => [{ address: "93.184.216.34", family: 4 as const }],
    } satisfies Outside,
    stop: () => server.stop(true),
  });
}

/** What the agent was told, as text, and the number that the brief gave to a link. */
export const told = ({ messages }: ModelRequest) =>
  messages
    .flatMap(({ content }) =>
      typeof content === "string" ? [content] : content.map((part) => ("text" in part ? part.text : "")),
    )
    .join("\n");
export const nthOf = (request: ModelRequest, link: string) =>
  Number(new RegExp(`^\\[(\\d+)\\] ${link.replace(/[()]/g, "\\$&")}$`, "m").exec(told(request))?.[1] ?? 0) || null;

export type ProcessApp = Awaited<ReturnType<typeof processApp>>;
type Client = { id: string; name?: string; papers?: PortalOf[]; keeper?: string | null };

/** `browserOf`: a stand-in for the browser, with pages from what is given to it, unless a test has a real one. */
export async function processApp(
  sandbox: ReturnType<typeof executionsSandbox>,
  { files = TIMED, browserOf = standInBrowser } = {},
) {
  let answers: (request: ModelRequest) => FakeReply = () => handIn({ link: null });
  /** How often the agent was asked. */
  const asked: string[] = [];
  const atWork = agentAtWork((request) => {
    asked.push(told(request));
    return answers(request);
  });
  const mail = mailService();
  let clock = () => new Date();
  const portals = portalsOf(() => clock());
  const browser = browserOf(portals.handle);
  let desk = "";
  const a = await visitsApp(sandbox, {
    files,
    computer: browser,
    on: SYSTEM,
    outside: mail.outside,
    workspace: atWork.workspace,
    binds: async (f, { kind }) => {
      if (kind === "agent") return { agent: { id: f.agent.id, level: "look" } };
      if (kind !== "place") return {};
      desk = (await channel(f, { name: "documents" })).id;
      return { place: { channel: desk } };
    },
  });
  clock = a.now;
  const { f, executions } = a;
  const agent = atWork.of(a);
  await agent.share({ isOn: true });
  const deps = { ...a.deps, pubsub: f.pubsub, appSandbox: a.appSandbox, appDatabases: a.databases, now: a.now };
  const schedules = createAppSchedules(deps as AppScheduleDeps);
  const changes = createAppAccountChanges({
    ...deps,
    executions: executions.deps,
  } as unknown as Parameters<typeof createAppAccountChanges>[0]);
  const people = createAppHandOffs({ ...executions.deps, pubsub: f.pubsub, machines: browser, now: a.now });
  const inbox = { db: f.db, pubsub: f.pubsub, now: a.now, appAccountChanges: changes, appExecutions: executions };
  type Job = { payload: Record<string, unknown>; orgId: string | null };
  const of = ({ payload, orgId }: Job) => ({ id: String(payload.appId), orgId: String(orgId) });
  const jobs = {
    ...agent.jobs,
    [FIRING_JOB]: schedules.run,
    [HAND_OFF_JOB]: people.run,
    [ACCOUNT_CHANGE_JOB]: changes.run,
    [APP_NOTICE_JOB]: (job: Job) => deliverAppNotice(inbox, of(job), String(job.payload.key)),
    [APP_HALTED_JOB]: (job: Job) => tellOfHaltedNow(inbox, of(job), job.payload),
    [APP_CHANGED_JOB]: (job: Job) => appChanged(inbox, of(job), { state: job.payload.state === true }),
  };

  const [rui, bia] = [
    (await addMember(f.db, f.org.id, "member", "Rui")).id,
    (await addMember(f.db, f.org.id, "member", "Bia")).id,
  ];
  for (const id of [f.owner.id, rui]) await join(f.db, f, desk, id);
  const { request } = await changeAppAccess(a.deps, a.asking, {
    changes: [rui, bia].map((id) => ({ who: { type: "person" as const, id }, level: "use" as const })),
  });
  if (request)
    await decideReachRequest(
      a.deps,
      { ...a.asking, request: request.id },
      request.pieces.map(({ id }) => ({ id })),
    );

  /** Straight in the app's own tables. */
  async function inTables<Row = Record<string, unknown>>(statement: (schema: string) => string): Promise<Row[]> {
    const ran = async <R>(text: string) => rowsOf<R>(await f.db.execute(sql.raw(text)));
    const [found] = await ran<{ of: string }>(
      "select nspname as of from pg_namespace where nspname ~ '^app_[0-9a-f]{32}$'",
    );
    return ran<Row>(statement(String(found?.of)));
  }
  /** Sets every clock there is: the server's, and the app's own. */
  async function goTo(at: Date) {
    a.later(at.getTime() - a.now().getTime());
    await inTables((of) => `update ${of}.test_clock set at = '${a.now().toISOString()}'`);
  }

  /** What Rui does at a page that waits for somebody: null, and nobody comes. */
  let comes: (doing: string) => "solves" | "gives_up" | null = () => "solves";
  const { workspaceAppHandOffs: handOffs, notifications } = schema;
  async function peopleCome() {
    let did = 0;
    for (const one of await f.db.select().from(handOffs).where(eq(handOffs.state, "waiting"))) {
      const how = comes(one.doing);
      if (!how) continue;
      const by = { orgId: f.org.id, userId: rui, handOff: one.id };
      await people.take(by);
      if (how === "solves") await browser.person(one.visitId, { captcha: CAPTCHA }, "Sign in");
      await people.end(by, how === "solves" ? "done" : "given_up");
      did++;
    }
    return did;
  }

  /** Everything there is to do at this moment, as the workers, the people and the agent would do it. */
  async function settle() {
    for (let i = 0; i < 3000; i++) {
      await Promise.all([executions.tick(), schedules.tick(), changes.tick(), a.visits.tick()]);
      const now = new Date(Math.max(a.now().getTime(), Date.now() + 1000));
      const did = await drainOutbox(f.db, jobs, { now });
      await a.visits.settled();
      if (did + (await peopleCome()) > 0) continue;
      // What a browser downloaded is as old as the test's clock says, and what the code asks of its files goes by the
      // computer's: a file of the days to come is one that `deletePrefix` leaves.
      await f.db.execute(sql`update workspace_app_stored_files set created_at = now() where created_at > now()`);
      return;
    }
    throw new Error("it never came to rest");
  }
  /** The next moment at which something is due. */
  async function next(): Promise<Date | null> {
    const now = a.now().toISOString();
    const [first] = rowsOf<{ at: string | Date | null }>(
      await f.db.execute(sql`select min(at) as at from (
      select starts_at as at from workspace_app_executions where state = 'sleeping' and starts_at > ${now}::timestamptz
      union all select due_at from workspace_app_execution_steps where state = 'open' and due_at > ${now}::timestamptz
      union all select due_at from workspace_app_execution_work where due_at > ${now}::timestamptz
      union all select due_at from workspace_app_schedules where due_at > ${now}::timestamptz
      union all select due_at from workspace_app_schedule_firings where state = 'going' and due_at > ${now}::timestamptz
      union all select due_at from workspace_app_hand_offs where state = 'waiting' and due_at > ${now}::timestamptz
      -- A job that was handed back, as the app's process ended under it.
      union all select next_attempt_at from outbox
        where status = 'pending' and last_error is not null and next_attempt_at > ${now}::timestamptz
    ) t`),
    );
    const at = first?.at;
    return at ? new Date(at) : null;
  }

  const as = (userId: string) => ({ ...a.asking, userId });
  let certificate: MadeCertificate | undefined;
  const signIn = { ...a.deps, wire: createSignInWire(mail.outside), publicUrl: PUBLIC_URL } as unknown as Parameters<
    typeof startAppSignIn
  >[0];

  const its = {
    ...{ a, f, browser, portals, mail, asked, as, settle, next, goTo, inTables, schedules, notifications },
    ...{ owner: f.owner.id, rui, bia, desk },
    call: a.call,
    /** The app's own word for why it won't. */
    refusal: (tool: string, input: object, userId = f.owner.id): Promise<string> =>
      a.call(tool, input, userId).then(
        () => "it did",
        ({ failure }) => failure.appCode ?? failure.code,
      ),
    comes(how: typeof comes) {
      comes = how;
    },
    agent(how: typeof answers) {
      answers = how;
    },
    /** Goes from one thing that is due to the next, up to this moment. `each`: what happens on the way. */
    async pass(until: Date | number, each?: (at: Date) => Promise<unknown> | unknown) {
      const end = typeof until === "number" ? new Date(a.now().getTime() + until) : until;
      await settle();
      for (;;) {
        const due = await next();
        const at = due && due < end ? due : end;
        // Past it, and what is due within the same minute with it.
        await goTo(new Date(Math.min(at.getTime() + MINUTE, Math.max(end.getTime(), at.getTime()))));
        await each?.(a.now());
        await settle();
        if (a.now() >= end) return;
      }
    },
    /** The credentials of a client at each portal. Its certificate says its key, by which the revenue service knows it. */
    async connect(client: string, papers: PortalOf[] = ["revenue", "city", "fund"], password = PASSWORD) {
      for (const portal of papers) {
        const account = `${portal}_login`;
        const known = await appAccountOfKey(f.db, a.asking, account, client).catch(() => null);
        const given = { over: known?.form?.over ?? null, key: client, unchecked: true } as const;
        if (portal === "revenue") {
          certificate = makeCertificate({ name: `/CN=${client}`, key: certificate?.key });
          const file = { file: packCertificate(certificate, { password: "x" }), password: "x" };
          await connectAppAccount(a.deps, a.asking, account, { ...given, fields: { company: file } });
          continue;
        }
        portals.passwords.set(`${portal} ${client}`, PASSWORD);
        const fields = { user: { value: client }, password: { value: password } };
        await connectAppAccount(a.deps, a.asking, account, { ...given, fields });
      }
    },
    /** A client in the app, with their accounts. */
    async client({ id, name = `Client ${id}`, papers = ["revenue", "city", "fund"], keeper = f.owner.id }: Client) {
      await a.call("clients.save", {
        ...{ id, name, email: `${id}@example.com`, keeper, papers, isActive: true, isNew: true },
      });
      await its.connect(id, papers);
    },
    /** Somebody signs in to their mailbox, and lets the app use it while they are away, or only while they are there. */
    async lendMail(userId = f.owner.id, away = true) {
      const read = async () =>
        (await listAppAccounts(f.db, as(userId), PUBLIC_URL)).find(({ account }) => account === "mail");
      const pasted = (await listAppAccounts(f.db, a.asking, PUBLIC_URL)).find(({ account }) => account === "mail")
        ?.signIn?.paste;
      if (pasted)
        await saveSignInClient(
          signIn,
          { orgId: f.org.id, userId: f.owner.id, id: pasted.workspace.id },
          { clientId: "documents", secret: "a secret of the client", of: { app: a.app.id, account: "mail" } },
        );
      const over = (await read())?.form?.over ?? null;
      const lends = { away, hosts: ["gmail.googleapis.com"] };
      const { url } = await startAppSignIn(signIn, as(userId), "mail", { over, returnTo: "/", lends });
      const asks = new URL(url).searchParams;
      const back = { state: String(asks.get("state")), code: userId };
      await arriveAppSignIn(signIn, String(asks.get("redirect_uri")).split("/").at(-1) as string, back);
      return finishAppSignIn(signIn, { userId }, back);
    },
    /** The app's own page on a client's month. */
    open: (client: string, month: string) => a.call("months.open", { client, month }),
    /** A person picks a file on the page and gives it as one of a client's documents. */
    async byHand(client: string, month: string, paper: PortalOf, words: string) {
      const { folder: to } = await its.open(client, month);
      const data = new TextEncoder().encode(words);
      const { id } = await startPageUpload(a.deps, a.asking, { to, name: `${paper}.pdf`, size: data.length });
      const upload = pageUpload(a.deps, a.asking, id);
      await upload.take(1, async () => data);
      const { path } = await upload.finish();
      await a.call("months.add", { client, month, paper, path });
    },
    papers: async (client: string, month: string): Promise<Record<string, string>> => {
      const { papers } = await a.call("months.open", { client, month });
      return Object.fromEntries(
        papers.map((one: Record<string, string>) => [
          one.paper,
          [one.state, one.how ?? one.why].filter(Boolean).join(": "),
        ]),
      );
    },
    /** What waits in people's inboxes of the app's own notices. */
    inbox: async () => {
      const its = and(isNull(notifications.doneAt), eq(notifications.kind, "workspace_app_notice"));
      const rows = await f.db.select().from(notifications).where(its);
      return rows.map(({ userId, latest }) => ({ userId, title: latest.title, line: latest.text }));
    },
    halted: () => f.db.$count(schema.workspaceAppExecutions, eq(schema.workspaceAppExecutions.state, "halted")),
    async power(on: boolean) {
      browser.offline = !on;
      const set = { online: on, ...(on ? { lastSeenAt: new Date() } : {}) };
      await f.db.update(schema.machines).set(set).where(eq(schema.machines.id, a.machine.id));
    },
    async close() {
      mail.stop();
      await a.close();
    },
  };
  // On the second of a month, whatever day it is today: its schedule has gone by, and the date is far.
  const today = a.now();
  await goTo(new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 2, 12)));
  await settle();
  return its;
}

/** An email's headers, its text, and what is in the zip that is attached to it, by path. */
export function zipOf(raw: string) {
  const border = /boundary="([^"]+)"/.exec(raw)?.[1] ?? "";
  const [headers = "", ...parts] = raw.split(`--${border}`);
  const read = (part = "") => Buffer.from(part.slice(part.indexOf("\r\n\r\n")).replace(/\s/g, ""), "base64");
  const attached = parts[1]?.includes("application/zip")
    ? readZip(new Uint8Array(read(parts[1])), { maxFiles: 9, maxBytes: 9_000_000 })
    : null;
  const zip = attached && Object.fromEntries(attached.map(({ path, data }) => [path, new TextDecoder().decode(data)]));
  return { headers, text: read(parts[0]).toString(), zip, parts };
}
