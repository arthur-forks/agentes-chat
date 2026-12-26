/** A Workspace app that drives a browser on a connected computer (ADR 0411), with a stand-in for that computer. */
import {
  MACHINE_PROTOCOL_VERSION,
  type MachineErrorCode,
  type MachineRequest,
  readVisitCertificateFile,
  VISIT_CERTIFICATES_PROTOCOL,
  VISIT_HANDS_PROTOCOL,
  type VisitAnswer,
  type VisitCertificate,
  type VisitCertificateFile,
  type VisitCommand,
  type VisitDrive,
  type VisitDriven,
  type VisitFileTo,
  type VisitHolder,
  type VisitProfile,
  type VisitSecretCommand,
  type VisitSpot,
  type VisitTarget,
} from "@agenteschat/adapters";
import {
  generateSecretKeyPair,
  openSecret,
  visitCertificateAad,
  visitSecretAad,
} from "@agenteschat/adapters/secret-box";
import { eq, schema } from "@agenteschat/db";
import {
  type AccountGiven,
  type AppAccountDeps,
  type AppVisits,
  connectAppAccount,
  createAppVisits,
  type MachineCaller,
  MachineOfflineError,
  MachineRequestError,
  openFilePull,
  type ReachApproval,
  type ReachPieceView,
  takeVisitPart,
} from "../src/index";
import { type MadeCertificate, packCertificate } from "./certificate-files";
import {
  type executionsApp as App,
  executionsApp,
  type executionsSandbox,
  type Outside,
  PRELUDE,
  TABLES,
} from "./executions-app";
import type { Fixture } from "./fixtures";

export const SHOP = "shop.example.com";

/** An account that the app shares, or each person's own, with the hosts it is for. */
export const accountOf = (
  scope: "app" | "person",
  { hosts = [SHOP, "api.example.com"], certificate = false, many = false }: AccountShape,
) => `accounts: { portal: account({ scope: "${scope}", ${many ? "many: true, " : ""}hosts: ${JSON.stringify(hosts)},
  auth: secrets({ user: plain({ label: "User" }), password: secret({ label: "Password" }),
    ${certificate ? 'company: certificate({ label: "Company certificate" }),' : ""} }) }) },`;
export interface AccountShape {
  hosts?: string[];
  certificate?: boolean;
  /** One for each client, by a key. */
  many?: boolean;
}

/**
 * Its Durable function `work` goes through `steps`: each is a list of commands for one Step, or a time to sleep. `open`,
 * `resume` and `keep` are the Visit's own, the rest go to the open one. What each came to is its result, a refusal by its
 * code. `portal`: it has that account. `fails`: the Step fails the first time, once it did all of that.
 */
/** The examples of the Building guide's topic on Visits that hold this text. */
export const guideOf = async (text: string) => {
  const guide = await Bun.file(new URL("../../app/skills/visits.md", import.meta.url)).text();
  return [...guide.matchAll(/```ts\n([\s\S]*?)```/g)].flatMap(([, code = ""]) => (code.includes(text) ? [code] : []));
};

export const visiting = ({
  sites = [SHOP],
  more = "",
  portal,
  shape = {},
}: {
  sites?: string[];
  more?: string;
  portal?: "app" | "person";
  shape?: AccountShape;
} = {}) => ({
  "index.ts": `${PRELUDE.replace("import { ", "import { account, certificate, need, plain, secret, secrets, ")
    .replace(
      'language: "en",',
      `language: "en", ${portal ? accountOf(portal, shape) : ""} needs: { shop: need.browser({ label: "Reads the orders", sites: ${JSON.stringify(sites)} }) },`,
    )
    .replace(
      "const tools = {",
      `const tools = {
  now: mutation({ description: "Opens one at once", input: z.object({}) }, async (ctx: Any) => {
    try { await ctx.needs.shop.open(); return "opened"; } catch (error: Any) { return error.message; }
  }),
  forgets: mutation({ description: "Lets go of a client's sign-in", input: any }, async (ctx: Any, key: Any) => {
    try { return (await ctx.needs.shop.deleteProfile(key)) ?? null; } catch (error: Any) { return error.message; }
  }),`,
    )}${more}
const g: Any = globalThis;
const told = async (does: () => Promise<Any>) => {
  try {
    return (await does()) ?? null;
  } catch (error: Any) {
    if (!error.code) return { error: error.message };
    return JSON.parse(JSON.stringify({ code: error.code, what: error.what, reason: error.reason, retryable: error.retryable }));
  }
};
export default app({
  work: durable({ input: any }, async (step, { steps }: Any) => {
    const all: Any[] = [];
    let handle = "";
    for (const [i, one] of steps.entries()) {
      if (typeof one === "string") {
        await step.sleep("rest " + i, one as "1 minute");
        continue;
      }
      const did: Any = await step.do("part " + i, { retries: { limit: 1, delay: 1 }, timeout: "10 minutes" }, async (ctx: Any) => {
        let visit: Any;
        let kept = "";
        const said: Any[] = [];
        for (const [verb, ...args] of one.do)
          said.push(await told(async () => {
            if (verb === "open") return void (visit = await ctx.needs.shop.open(...args));
            if (verb === "resume") return void (visit = await ctx.needs.shop.resume(args[0] ?? handle));
            if (verb === "keep") return void (kept = await visit.keep());
            return visit[verb](...args);
          }));
        if (one.fails && !g[one.fails]) {
          g[one.fails] = true;
          throw new Error("the page changed");
        }
        return { said, kept };
      });
      if (did.kept) handle = did.kept;
      all.push(did.said);
    }
    return all;
  }),
});
`,
  ...TABLES,
});

type Handled = VisitAnswer | Promise<VisitAnswer>;

/** The stand-in: as many browsers as `atOnce`, and `does` for what a page answers. */
export function standInComputer() {
  /** The Visits whose browser is open there, with their sites. */
  const open = new Map<string, string[]>();
  const commands: VisitCommand[] = [];
  const closed: string[] = [];
  const keys = new Map<string, { visit: string; privateKey: string }>();
  const it = {
    open,
    commands,
    closed,
    /** The profile each open was asked with, and what was asked of profiles beside. */
    profiles: [] as (string | undefined)[],
    lets: [] as Extract<MachineRequest, { op: "visit.forget" | "visit.profile.delete" }>[],
    /** Those it keeps, for `visit.profiles`. */
    keeps: [] as VisitProfile[],

    /** The certificate each browser shows, opened as it was asked for with one. */
    shown: [] as (VisitCertificateFile & { visit: string; hosts: string[] })[],
    /** What was typed there, opened with the key that was given for it. */
    typed: [] as { value: string; hosts: string[]; target: VisitTarget | VisitSpot }[],
    atOnce: 4,
    /** Who its runner was told has each Visit's browser, as it was told. */
    holds: [] as VisitHolder[],
    /** What a person pressed and typed there. */
    handed: [] as unknown[],
    /** What an agent did there, and what the page answers it. */
    driven: [] as VisitDrive[],
    drives: (_: VisitDrive): VisitDriven | Promise<VisitDriven> => ({
      screen: { url: `https://${SHOP}/`, text: '- heading "Orders" [ref=e1]' },
    }),
    /** What its page shows and says. */
    picture: "cGljdHVyZQ==",
    words: "",
    /** How often it was looked at with its words, as whoever builds the app does. */
    looks: 0,
    /** What its runner speaks. */
    protocol: MACHINE_PROTOCOL_VERSION,
    offline: false,
    /** Another Visit has the profile open. */
    inUse: false,
    /** What its runner refuses everything with. */
    refuses: null as MachineErrorCode | null,
    asked: 0,
    does: (_: VisitCommand, __: string): Handled => ({ value: null }),
    /** For a stand-in that shows whole pages: a browser opened with this profile, and a value was typed in it. */
    opens: (_: string, __?: string): void => {},
    types: (_: string, __: VisitTarget | VisitSpot, ___: string): void => {},
    /** The files that wait in its Visits' folders, and those the server had it send or let go of. */
    waiting: new Map<string, Uint8Array>(),
    sent: [] as { file: string; to?: VisitFileTo }[],
    /** Puts a part of one where the server's own address for it does, and fetches what it was offered. */
    put: (_: string, __: number, ___: Uint8Array): Promise<void> => Promise.reject(new Error("no server")),
    fetches: (_: string): Promise<Uint8Array> => Promise.reject(new Error("no server")),
    /** What it does with a file it is to send: all of its parts, unless a test says something else. */
    async sends(bytes: Uint8Array, { id, partSize }: VisitFileTo): Promise<unknown> {
      for (let at = 0; at < bytes.byteLength; at += partSize)
        await it.put(id, at / partSize + 1, bytes.slice(at, at + partSize));
      return { sent: true };
    },
    /** A file made there, as the command that made it answers. */
    makes(name: string, bytes: Uint8Array | string): VisitAnswer {
      const its = typeof bytes === "string" ? new TextEncoder().encode(bytes) : bytes;
      const file = crypto.randomUUID();
      it.waiting.set(file, its);
      return { value: { file, name, size: its.byteLength } };
    },
    /** Its runner starts again, and knows no Visit of before. */
    restart: () => open.clear(),
  };
  /** Has a value typed there: opened with the key that was given for it. */
  async function type(
    visit: string,
    at: Pick<VisitSecretCommand, "keyId" | "hosts" | "box">,
    target: VisitTarget | VisitSpot,
  ) {
    const { keyId, hosts, box } = at;
    const key = keys.get(keyId);
    if (key?.visit !== visit) throw new MachineRequestError("bad_request", "no such key");
    const aad = visitSecretAad({ keyId, visit, hosts });
    const value = await openSecret(key.privateKey, box, aad);
    it.typed.push({ value, hosts, target });
    it.types(visit, target, value);
  }
  async function show(visit: string, { keyId, hosts, box }: VisitCertificate) {
    const key = keys.get(keyId);
    keys.delete(keyId);
    if (key?.visit !== visit) throw new MachineRequestError("bad_request", "no such key");
    const file = await openSecret(key.privateKey, box, visitCertificateAad({ keyId, visit, hosts }));
    it.shown.push({ visit, hosts, ...(readVisitCertificateFile(file) as VisitCertificateFile) });
  }
  const call: MachineCaller["call"] = async (_machine, asked) => {
    const request: MachineRequest = asked;
    if (it.offline) throw new MachineOfflineError("studio", null);
    if (request.op === "visit.close") {
      closed.push(request.visit);
      return { closed: open.delete(request.visit) } as never;
    }
    if (request.op === "visit.forget" || request.op === "visit.profile.delete") {
      it.lets.push(request);
      return (request.op === "visit.forget" ? { forgotten: true } : { deleted: true }) as never;
    }
    if (request.op === "visit.profiles") return { profiles: it.keeps } as never;
    if (it.refuses) throw new MachineRequestError(it.refuses, "no");
    if (request.op === "visit.hold") {
      it.holds.push(request.by);
      return (open.has(request.visit) ? { held: true } : { held: false, reason: "computer_restarted" }) as never;
    }
    if (request.op === "visit.look") {
      if (!open.has(request.visit)) return { gone: true } as never;
      const look = { mark: "1", data: it.picture, width: 1280, height: 720, host: SHOP, title: "Orders" };
      if (request.words) it.looks++;
      if (request.words) return { look: { ...look, words: it.words } } as never;
      return (request.not === look.mark ? { same: true } : { look }) as never;
    }
    if (request.op === "visit.hand") {
      if (!open.has(request.visit)) return { gone: true } as never;
      it.handed.push(...request.events, ...(request.back ? ["back"] : []));
      return { did: true } as never;
    }
    if (request.op === "visit.drive") {
      if (!open.has(request.visit)) return { gone: true } as never;
      const { drive } = request;
      it.driven.push(drive);
      const did = await it.drives(drive);
      if (drive.does !== "secret" || !("screen" in did)) return did as never;
      await type(request.visit, drive, drive.at);
      return { ...did, host: SHOP } as never;
    }
    if (request.op === "visit.key") {
      // By the app it is for, before its browser opens.
      if (!open.has(request.visit) && !request.app) throw new MachineRequestError("not_found", "no such Visit");
      const { publicKey, privateKey } = await generateSecretKeyPair();
      const keyId = crypto.randomUUID();
      keys.set(keyId, { visit: request.visit, privateKey });
      return { vaultKey: { keyId, publicKey, expiresAt: new Date().toISOString() } } as never;
    }
    if (request.op === "visit.open") {
      it.asked++;
      if (open.size >= it.atOnce) return { busy: true } as never;
      if (it.inUse) return { busy: true, why: "profile_in_use" } as never;
      if (request.certificate) await show(request.visit, request.certificate);
      open.set(request.visit, request.sites);
      it.profiles.push(request.key);
      it.opens(request.visit, request.key);
      return { opened: true } as never;
    }
    if (request.op === "visit.send") {
      const { file, to } = request;
      it.sent.push({ file, ...(to && { to }) });
      const bytes = it.waiting.get(file);
      it.waiting.delete(file);
      return (bytes && to ? await it.sends(bytes, to) : { sent: false }) as never;
    }
    if (request.op !== "visit.do") throw new Error(`not asked of an app: ${request.op}`);
    const answer: VisitAnswer = open.has(request.visit)
      ? await it.does(request.command, request.visit)
      : { refused: { code: "visit_expired", reason: "computer_restarted" } };
    commands.push(request.command);
    if (request.command.verb === "fillSecret" && "value" in answer) {
      await type(request.visit, request.command, request.command.target);
      return { value: SHOP } as never;
    }
    return answer as never;
  };
  const status: MachineCaller["status"] = async (id) =>
    ({ id, name: "studio", kind: "connected", online: !it.offline, protocol: it.protocol }) as never;
  return Object.assign(it, { call, status });
}

export type StandIn = ReturnType<typeof standInComputer>;

/** What makes one of those a computer in system mode, which alone shows a certificate. */
export const SYSTEM = { executors: { mode: "system" as const }, protocol: VISIT_CERTIFICATES_PROTOCOL };

/** Connects the account of an app here, in place of the one there was for `over`: with a certificate where it has one. */
export function connectPortal(
  { deps, asking }: { deps: AppAccountDeps; asking: { orgId: string; userId: string; app: string } },
  {
    made,
    chain,
    password = "Tr0ub4dor and three",
    ...over
  }: Partial<AccountGiven> & {
    made?: MadeCertificate;
    chain?: string[];
    password?: string;
  } = {},
) {
  const file = made && { file: packCertificate(made, { password: "x", chain }), password: "x" };
  const fields = { user: { value: "ana.prado" }, password: { value: password }, ...(file ? { company: file } : {}) };
  return connectAppAccount(deps, asking, "portal", { over: null, unchecked: true, fields, ...over });
}

/** A connected computer of the workspace's whose owner lets apps open a browser there, but for what `over` says. */
export async function addComputer(f: Fixture, over: Partial<typeof schema.machines.$inferInsert> = {}) {
  const [machine] = await f.db
    .insert(schema.machines)
    .values({
      ...{ orgId: f.org.id, name: "Studio", pairedByUserId: f.owner.id, protocol: VISIT_HANDS_PROTOCOL },
      ...{ access: { folders: [], tools: { claude: false, codex: false, commands: false, apps: true } } },
      ...{ online: true, lastSeenAt: new Date() },
      ...over,
    })
    .returning();
  return machine as typeof schema.machines.$inferSelect;
}

/** The app, live, its browser on `computer`. `approves` null: nobody decided yet. */
export async function visitsApp(
  sandbox: ReturnType<typeof executionsSandbox>,
  {
    files = visiting(),
    computer = standInComputer(),
    approves = true,
    on,
    binds,
    outside,
    workspace,
    againMs = 5,
  }: {
    files?: Record<string, string>;
    computer?: Pick<StandIn, "call"> & Partial<StandIn>;
    approves?: boolean;
    /** What its computer is, where it isn't as `addComputer` has it. */
    on?: Parameters<typeof addComputer>[1];
    /** What the pieces beside its browser are bound to. */
    binds?: (f: Fixture, piece: ReachPieceView) => Promise<Partial<ReachApproval>>;
    /** The services that it calls beside the sites of its browsers. */
    outside?: Outside;
    /** Of the workspace beside the app, as `executionsApp` takes it. */
    workspace?: Parameters<typeof App>[6];
    againMs?: number;
  } = {},
) {
  let visits: AppVisits | undefined;
  let machine: typeof schema.machines.$inferSelect | undefined;
  const app: Awaited<ReturnType<typeof App>> = await executionsApp(
    sandbox,
    files,
    outside,
    undefined,
    approves
      ? async (f, pieces) => {
          machine = await addComputer(f, on);
          const said: ReachApproval[] = [];
          for (const piece of pieces) {
            const { id, kind } = piece;
            said.push(kind === "browser" ? { id, computer: machine?.id } : { id, ...(await binds?.(f, piece)) });
          }
          return said;
        }
      : null,
    undefined,
    workspace,
    (f, now, parts) => {
      visits = createAppVisits({ db: f.db, machines: computer, pubsub: f.pubsub, ...parts, now, againMs });
      const { blobs } = parts;
      const [db, machineId] = [f.db, () => machine?.id ?? ""];
      computer.put = (id, number, bytes) =>
        takeVisitPart({ db, blobs }, { machineId: machineId(), id, number }, async () => bytes);
      computer.fetches = async (pull) =>
        new Uint8Array(await new Response((await openFilePull({ db, blobs }, pull, machineId())).body).arrayBuffer());
      return visits;
    },
  );
  const its = visits as AppVisits;
  const { workspaceAppVisits, auditLog } = schema;
  return {
    ...app,
    machine: machine as typeof schema.machines.$inferSelect,
    visits: its,
    rows: () =>
      app.f.db
        .select()
        .from(workspaceAppVisits)
        .where(eq(workspaceAppVisits.appId, app.app.id))
        .orderBy(workspaceAppVisits.id),
    audited: () => app.f.db.select().from(auditLog).where(eq(auditLog.action, "workspace_app.visit")),
    /** Starts `work` over these steps and has all of it done; answers with what each command came to. */
    async visit(...steps: (string | { do: unknown[][]; fails?: string })[]) {
      const id = await app.start("work", { steps });
      await app.settle();
      await its.settled();
      const row = await app.row(id);
      if (row.state !== "done") throw new Error(`${row.state}: ${JSON.stringify(row.halt)}`);
      return row.result as unknown[][];
    },
    /** The workers' look, and every close it asked for. */
    async tick() {
      await its.tick();
      await its.settled();
    },
  };
}
