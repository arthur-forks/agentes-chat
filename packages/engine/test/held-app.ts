/**
 * An app that pairs phones at a service by itself (ADR 0408 §8, ADR 0407 §9), for the tests of it: its source is the example
 * of the Building guide, and the service is a server on this computer that keeps who is signed in.
 */
import { request as httpRequest } from "node:http";
import { and, eq, schema } from "@agenteschat/db";
import {
  ACCOUNT_CHANGE_JOB,
  APP_HALTED_JOB,
  type AppAccountChanges,
  appChanged,
  createAppAccountChanges,
  drainOutbox,
  listAppAccounts,
  tellOfHaltedNow,
} from "../src/index";
import { APP_CHANGED_JOB } from "../src/workspace-apps/database/changes";
import type { executionsSandbox, Outside } from "./executions-app";
import { type ListenersApp, listenersApp } from "./listeners-app";

export const HOST = "phones.example.com";

/** The service: a pairing waits for its phone, a sign-in lasts until somebody ends it. */
export function phoneService() {
  const pairings = new Map<string, { code: string; phone: string | null }>();
  const signedIn = new Map<string, string>();
  const loggedOut: string[] = [];
  let answers = true;
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(req) {
      const { pathname, searchParams } = new URL(req.url);
      const token = searchParams.get("token") ?? "";
      if (!answers) return new Response("down", { status: 503 });
      if (pathname === "/pairings" && req.method === "POST") {
        const id = crypto.randomUUID();
        const code = `CODE-${pairings.size + 1}`;
        pairings.set(id, { code, phone: null });
        return Response.json({ id, code });
      }
      if (pathname.startsWith("/pairings/")) {
        const pairing = pairings.get(pathname.slice("/pairings/".length));
        if (!pairing) return new Response("no such pairing", { status: 404 });
        if (!pairing.phone) return Response.json({ paired: false });
        const made = crypto.randomUUID();
        signedIn.set(made, pairing.phone);
        return Response.json({ paired: true, token: made, phone: pairing.phone });
      }
      if (pathname === "/logout") {
        if (!signedIn.has(token)) return new Response("not signed in", { status: 401 });
        loggedOut.push(signedIn.get(token) ?? "");
        signedIn.delete(token);
        return new Response("bye");
      }
      return signedIn.has(token) ? Response.json({ messages: [] }) : new Response("signed out", { status: 401 });
    },
  });
  return {
    signedIn,
    loggedOut,
    /** Somebody scans the code with this phone. */
    scan(code: string, phone: string) {
      const found = [...pairings.values()].find((one) => one.code === code);
      if (!found) throw new Error(`no pairing shows ${code}`);
      found.phone = phone;
    },
    /** The phone's owner removes the device there. */
    remove: (phone: string) => {
      for (const [token, its] of signedIn) if (its === phone) signedIn.delete(token);
    },
    answers: (does: boolean) => {
      answers = does;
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
  };
}
export type PhoneService = ReturnType<typeof phoneService>;

export type HeldApp = Awaited<ReturnType<typeof heldApp>>;
export async function heldApp(
  sandbox: ReturnType<typeof executionsSandbox>,
  files: { index: string } & Record<string, string>,
  service: { outside: Outside },
  approves?: Parameters<typeof listenersApp>[2] extends infer M
    ? M extends { approves?: infer A }
      ? A
      : never
    : never,
) {
  const { index, ...others } = files;
  const l: ListenersApp = await listenersApp(sandbox, index, {
    tables: others,
    outside: service.outside,
    ...(approves === undefined ? {} : { approves }),
  });
  const { db, pubsub } = l.f;
  const changes: AppAccountChanges = createAppAccountChanges({
    ...l.deps,
    executions: l.executions.deps,
    appDatabases: l.databases,
    now: l.now,
  } as unknown as Parameters<typeof createAppAccountChanges>[0]);
  const inbox = { db, pubsub, now: l.now, appAccountChanges: changes };
  type Job = { payload: Record<string, unknown>; orgId: string | null };
  const of = ({ payload, orgId }: Job) => ({ id: String(payload.appId), orgId: String(orgId) });
  const jobs = {
    [ACCOUNT_CHANGE_JOB]: changes.run,
    [APP_HALTED_JOB]: (job: Job) => tellOfHaltedNow(inbox, of(job), job.payload),
    [APP_CHANGED_JOB]: (job: Job) => appChanged(inbox, of(job), { state: job.payload.state === true }),
  };
  const h = {
    ...l,
    changes,
    /** What the workers would do now, and the copies that a change starts or ends. */
    async settle() {
      for (let i = 0; i < 60; i++) {
        await l.first.tick();
        await changes.tick();
        const now = new Date(Math.max(Date.now(), l.now().getTime()) + 5000);
        if ((await drainOutbox(db, jobs, { now })) === 0) return;
      }
      throw new Error("it never came to rest");
    },
    changesLeft: () =>
      db.select().from(schema.workspaceAppAccountChanges).orderBy(schema.workspaceAppAccountChanges.id),
    account: async (key: string, name = "phone") => {
      const { workspaceAppAccounts: accounts } = schema;
      const [row] = await db
        .select()
        .from(accounts)
        .where(and(eq(accounts.account, name), eq(accounts.key, key)));
      return row;
    },
    view: async (userId = l.f.owner.id, name = "phone") => {
      const found = (await listAppAccounts(db, { ...l.asking, userId })).find(({ account }) => account === name);
      if (!found) throw new Error("the app has no such account");
      return found;
    },
  };
  return h;
}
