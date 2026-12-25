/**
 * An app with one set of a portal's credentials for each client (ADR 0408 §7), for the tests of a collection that people
 * fill in: a user name, a password its code never sees and, where asked, a certificate. The portal is a server on this
 * computer that knows who has which password.
 */
import { request as httpRequest } from "node:http";
import type { Outside } from "./executions-app";

export const portalApp = ({ certificate = false, extra = "", readable = false } = {}) => `
import { account, ${certificate ? "certificate, " : ""}defineApp, mutation, plain, query, secret, secrets, z } from "@agenteschat/app";
type Any = any;
const PORTAL = "https://portal.example.com";
const Key = z.object({ key: z.string() });
export default defineApp({ name: "Portals", description: "The clients' portals", language: "en",
  accounts: {
    portal: account({ scope: "app", many: true, hosts: ["portal.example.com"],
      auth: secrets({
        user: plain({ label: "User" }),
        password: secret({ label: "Password"${readable ? ", readable: true" : ""} }),
        ${certificate ? 'company: certificate({ label: "Certificate" }),' : ""}
        ${extra}
      }),
      check: async (ctx: Any, key: string) => {
        const { user, password } = await ctx.accounts.portal.get(key);
        const answer = await fetch(PORTAL + "/me", { headers: { "x-user": user, "x-password": password }, signal: ctx.signal });
        const text = await answer.text();
        if (!answer.ok) throw new Error(text);
        return { as: text };
      },
      onChange: async (ctx: Any, { key, state }: Any) => {
        await ctx.sql.exec("insert into heard (what) values ($1)", key + " " + state);
      },
    }),
  },
  tools: {
    heard: query({ description: "What it heard", input: z.object({}) }, async (ctx: Any) =>
      (await ctx.sql.exec("select what from heard order by id")).rows.map(({ what }: Any) => what)),
    list: query({ description: "Its clients", input: z.object({}) }, (ctx: Any) => ctx.accounts.portal.list()),
    holds: query({ description: "What one holds", input: Key }, (ctx: Any, { key }) => ctx.accounts.portal.get(key)),
    visit: mutation({ description: "Calls the portal as one", input: Key }, async (ctx: Any, { key }) => {
      const { user, password } = await ctx.accounts.portal.get(key);
      const answer = await fetch(PORTAL + "/me", { headers: { "x-user": user, "x-password": password } });
      return { status: answer.status, text: await answer.text() };
    }),
    sends: mutation({ description: "Sends a word as it is", input: z.object({ word: z.string() }) }, async (_: Any, { word }) =>
      (await fetch(PORTAL + "/me", { headers: { "x-user": "ada", "x-password": word } })).status),
    drop: mutation({ description: "Drops one", input: Key }, (ctx: Any, { key }) => ctx.accounts.portal.remove(key)),
    dead: mutation({ description: "Says one is over", input: Key }, (ctx: Any, { key }) =>
      ctx.accounts.portal.needsReconnect(key, "The portal wants a new password")),
    says: mutation({ description: "Says a word in its log", input: z.object({ word: z.string() }) }, async (_: Any, { word }) => {
      console.log("the word is " + word);
      throw new Error("no luck with " + word);
    }),
  },
});
`;
export const PORTAL_TABLES = {
  "migrations/0001_heard.sql":
    "create table heard (id bigint generated always as identity primary key, what text not null);",
};

/** The portal: `doors` says which password opens it for whom. */
export function portalService() {
  const doors = new Map<string, string>();
  const seen: { user: string; password: string }[] = [];
  let wait: (user: string) => Promise<unknown> = async () => {};
  let answers = (user: string, password: string) =>
    doors.get(user) === password
      ? new Response(`Client of ${user}`)
      : new Response(`Wrong password ${password} for ${user}`, { status: 401 });
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(req) {
      const user = req.headers.get("x-user") ?? "";
      const password = req.headers.get("x-password") ?? "";
      seen.push({ user, password });
      await wait(user);
      return answers(user, password);
    },
  });
  return {
    doors,
    seen,
    /** What it waits for before it answers. */
    waits: (until: typeof wait) => {
      wait = until;
    },
    answers: (as: typeof answers) => {
      answers = as;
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
export type PortalService = ReturnType<typeof portalService>;
