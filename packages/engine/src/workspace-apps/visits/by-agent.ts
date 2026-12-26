/**
 * A kept page while an agent has it (ADR 0411 §10): for one run, the one that does the work the page came with, and from when
 * that begins until it ends. Each thing it does or reads asks first whether the page is its still, and goes to the computer as
 * one of the few there are (`VisitDrive`), which holds it to the app's sites and keeps what the platform typed out of what it
 * is told (`apps/server/runner/visit-page.ts`). The tools it does that with are in `agent-tools.ts`.
 */
import {
  APP_VISIT_SECRET_LEAST,
  type AppDeclaration,
  VISIT_ENDS,
  type VisitDrive,
  type VisitDriven,
  type VisitEnd,
  type VisitLook,
  type VisitSpot,
} from "@agenteschat/adapters";
import { sealSecret, visitSecretAad } from "@agenteschat/adapters/secret-box";
import { and, type Database, eq, isNull, type SQL, schema, sql } from "@agenteschat/db";
import type { CaptchaPage } from "../../browser/captcha-jobs";
import type { MachineCaller } from "../../machine-hub";
import type { AppAccounts } from "../accounts/service";
import { assignments } from "../assignments/state";
import type { AppRef } from "../database";
import { executionAccounts } from "../executions/accounts";
import { actsSql } from "../standing";
import { refOf, testedAs, versionOf } from "../versions";
import { whyNothing } from "./computer";
import { isApprovedSql, type VisitEnding, type VisitRow, visits } from "./state";

const { machines, workspaceAppExecutions: executions, workspaceAppVersions: versions } = schema;

export interface AgentPage {
  visit: string;
  app: AppRef;
  /** Where it is open, for whoever keeps a record of what was done there. */
  machineId: string;
  protocol: number;
  sites: string[];
  /** The account's name, and its fields that the platform types there. */
  account: string | null;
  fields: string[];
  /** What the app asks to have done there. */
  brief: string;
}
/** What of `VisitDriven` is an answer, and not that the page is gone or the thing wasn't done. */
export type PageDid = Exclude<VisitDriven, { gone: true } | { refused: unknown }>;

/** The page did nothing of what it was asked. The words are for the agent. */
export class PageRefusal extends Error {
  override name = "PageRefusal";
  /** `over`: the page isn't the run's any more, or is closed, and no other try gets it back. */
  constructor(
    message: string,
    readonly over = false,
  ) {
    super(message);
  }
}

export interface AgentPages {
  /** The page that came with the run's work, also one that is closed by now. Null: none did. */
  of(runId: string): Promise<AgentPage | null>;
  /** Has the page do one thing, or answer one. Throws `PageRefusal`. */
  drive(runId: string, does: Exclude<VisitDrive, { does: "secret" }>, signal?: AbortSignal): Promise<PageDid>;
  /** Has the platform type a field of the page's account. */
  type(runId: string, at: VisitSpot, field: string, signal?: AbortSignal): Promise<PageDid>;
  /** The page for automatic verification, which goes on while the run rests. Null: the run's work came with none. */
  captchaOf(runId: string): Promise<CaptchaPage | null>;
  /** What it shows now, with dots where a typed value would be. */
  look(runId: string, signal?: AbortSignal): Promise<VisitLook>;
}

export interface AgentPagesDeps {
  db: Database;
  machines: Pick<MachineCaller, "call">;
  accounts?: Pick<AppAccounts, "toType" | "noteUse"> | null;
  end(which: SQL | undefined, ending: VisitEnding): Promise<void>;
  /** Has the computer keep the page for whoever has it now. Null: it closed. */
  tellHolder(row: VisitRow): Promise<VisitRow | null>;
  log?: { warn(message: string, fields?: Record<string, unknown>): void };
  now: () => Date;
}

const OVER =
  "The app's page isn't yours any more: its browser closed, or the work was taken back. It doesn't come back in this work. Hand in what you have, and say in the answer what was left undone.";
const AWAY =
  "The computer this page is open on doesn't answer right now. Wait a little and look at the page again; if it stays away, say so in your answer.";

/** What an agent is told of a refusal. Its codes are the app's code's (ADR 0411 §3). */
function toldOf({ code, what, reason }: Extract<VisitDriven, { refused: unknown }>["refused"]): string {
  const of = what ? ` (${what})` : "";
  if (code === "element_not_found")
    return reason === "page_changed"
      ? "The page changed as this was asked. Read it again (browser_read) and act on what it shows now."
      : `There is no such element to act on${of}${reason ? `: ${reason}` : ""}. Read the page again (browser_read).`;
  if (code === "field_masked")
    return "The platform typed a secret there: that field can't be read, and nothing but the platform changes it.";
  if (code === "insecure_address")
    return `The app's page goes nowhere but to its own sites, over https${of}. Nothing was opened.`;
  if (code === "navigation_stalled" && reason === "certificate")
    return `The page didn't open in time${of}. It may be asking for a certificate, and the app's isn't for that address.`;
  if (code === "navigation_stalled") return `The page didn't open in time${of}.`;
  return `The page didn't take that: ${reason ?? code}${of}.`;
}

export function createAgentPages({
  db,
  machines: hub,
  accounts,
  end,
  tellHolder,
  log,
  now,
}: AgentPagesDeps): AgentPages {
  /** The Visits whose computer this server told that an agent has them. */
  const told = new Set<string>();
  const works = (runId: string) => and(eq(assignments.runId, runId), eq(assignments.state, "running"));
  const isItsSql = (runId: string) => sql`exists (select 1 from ${assignments}
    where ${assignments.visitId} = ${visits.id} and ${works(runId)})`;
  const itsApp = sql`exists (select 1 from workspace_apps join organizations on organizations.id = workspace_apps.org_id
    where workspace_apps.id = ${visits.appId} and ${actsSql()})`;

  /** The row of the page, one more thing done there, or that it isn't the run's. */
  async function take(runId: string): Promise<VisitRow> {
    const [row] = await db
      .update(visits)
      .set({ usedAt: now(), commands: sql`${visits.commands} + 1` })
      .where(and(isNull(visits.endedAt), eq(visits.held, "agent"), isApprovedSql(), itsApp, isItsSql(runId)))
      .returning();
    if (!row) throw new PageRefusal(OVER, true);
    const key = `${row.id} ${runId}`;
    if (told.has(key)) return row;
    const held = await tellHolder(row).catch((error) => unheard(row, "hold", error));
    if (held?.held !== "agent") throw new PageRefusal(OVER, true);
    if (told.size > 1000) told.clear();
    told.add(key);
    return row;
  }

  async function unheard({ id }: VisitRow, what: string, error: unknown): Promise<never> {
    const why = whyNothing(error);
    if (why === "switched_off") {
      await end(eq(visits.id, id), "switched_off");
      throw new PageRefusal(OVER, true);
    }
    if (!why) log?.warn("a Visit's command had no answer", { visit: id, verb: what, error: String(error) });
    throw new PageRefusal(
      why ? AWAY : `${AWAY} Whether the page did what was asked isn't known: look before you repeat it.`,
    );
  }
  async function closed({ id }: VisitRow, reason?: VisitEnd): Promise<never> {
    await end(eq(visits.id, id), VISIT_ENDS.find((one) => one === reason) ?? "browser_gone");
    throw new PageRefusal(OVER, true);
  }

  async function ask(row: VisitRow, drive: VisitDrive, signal?: AbortSignal): Promise<PageDid> {
    const answer = await hub
      .call(row.machineId, { op: "visit.drive", visit: row.id, drive }, { signal })
      .catch((error: unknown) => {
        if (signal?.aborted) throw error;
        return unheard(row, drive.does, error);
      });
    if ("gone" in answer) return closed(row, answer.reason);
    if ("refused" in answer) throw new PageRefusal(toldOf(answer.refused));
    return answer;
  }

  /** The account's own fields of text, by the Version that opened the page. */
  const declaredFields = (declaration: AppDeclaration, account: string | null): string[] =>
    Object.entries((account !== null && declaration.accounts[account]?.fields) || {}).flatMap(([name, { field }]) =>
      field === "secret" || field === "plain" ? [name] : [],
    );

  const drive: AgentPages["drive"] = async (runId, does, signal) => ask(await take(runId), does, signal);
  const pageOf: AgentPages["of"] = async (runId) => {
    const [row] = await db
      .select({
        ...{ visit: visits, protocol: machines.protocol, brief: assignments.brief },
        ...{ version: versions, appId: executions.appId, execution: executions.id },
      })
      .from(assignments)
      .innerJoin(visits, eq(visits.id, assignments.visitId))
      .innerJoin(machines, eq(machines.id, visits.machineId))
      .innerJoin(executions, eq(executions.id, assignments.executionId))
      .innerJoin(versions, eq(versions.id, executions.versionId))
      .where(eq(assignments.runId, runId));
    if (!row) return null;
    const { visit, protocol, brief } = row;
    const version = testedAs(versionOf(row.version), row.appId, row.execution);
    return {
      ...{ visit: visit.id, app: refOf(version), machineId: visit.machineId, protocol, sites: visit.sites, brief },
      account: visit.account,
      fields: declaredFields(version.declaration, visit.account),
    };
  };

  return {
    of: pageOf,
    drive,

    async captchaOf(runId) {
      const page = await pageOf(runId);
      return (
        page && {
          instruction: page.brief,
          async detect() {
            const did = await drive(runId, { does: "captcha" });
            return "captcha" in did ? did.captcha : { status: "none" };
          },
          async apply(request) {
            const did = await drive(runId, { does: "solve", request });
            if ("solved" in did) return did.solved;
            throw new PageRefusal("The page didn't take what solves it.");
          },
          async url() {
            const did = await drive(runId, { does: "see" });
            return ("screen" in did && did.screen?.url) || null;
          },
        }
      );
    },

    async type(runId, at, field, signal) {
      const row = await take(runId);
      const { id, machineId, account, accountPerson, accountKey } = row;
      const [its] = await db
        .select({ id: executions.id, appId: executions.appId, startedBy: executions.startedBy, version: versions })
        .from(executions)
        .innerJoin(versions, eq(versions.id, executions.versionId))
        .where(eq(executions.id, row.executionId));
      if (!account || !accounts || !its)
        throw new PageRefusal(
          "The app opened this page with no account of its own: there is nothing the platform could type.",
        );
      // Of a test's page, the test's: an account that the app signs in to by itself is another there.
      const version = testedAs(versionOf(its.version), its.appId, its.id);
      const app = refOf(version);
      const person = accountPerson ?? undefined;
      const held = await accounts
        .toType(app, executionAccounts(version, its), { account, field, person, key: accountKey ?? undefined })
        .catch((error: unknown) => {
          log?.warn("an account's field wasn't typed for an agent", { visit: id, error: String(error) });
          throw new PageRefusal(
            "The app's account can't be used now: it isn't connected, or was taken back. Say so in your answer.",
          );
        });
      if (held === "no_such_field") {
        const has = declaredFields(version.declaration, account);
        throw new PageRefusal(
          `The app's account has no field ${JSON.stringify(field)} to type. It has: ${has.join(", ") || "none"}.`,
        );
      }
      const { value, hosts, itemId } = held;
      if ([...value].length < APP_VISIT_SECRET_LEAST)
        throw new PageRefusal(
          "What that field holds is too short to be kept out of what the page says: it isn't typed.",
        );
      const { vaultKey } = await hub
        .call(machineId, { op: "visit.key", visit: id })
        .catch((error: unknown) => unheard(row, "secret", error));
      const { keyId, publicKey } = vaultKey;
      const box = await sealSecret(publicKey, value, visitSecretAad({ keyId, visit: id, hosts }));
      const did = await ask(row, { does: "secret", at, hosts, keyId, box }, signal);
      const host = "host" in did ? (did.host ?? null) : null;
      if (itemId) await accounts.noteUse(app, [itemId], host);
      return did;
    },

    async look(runId, signal) {
      const row = await take(runId);
      const seen = await hub
        .call(row.machineId, { op: "visit.look", visit: row.id }, { signal })
        .catch((error: unknown) => unheard(row, "look", error));
      if ("gone" in seen) return closed(row);
      if (!("look" in seen)) throw new PageRefusal(AWAY);
      return seen.look;
    },
  };
}
