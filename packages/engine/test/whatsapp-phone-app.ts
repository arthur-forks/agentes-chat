/** The WhatsApp inbox of `docs/examples/whatsapp-inbox` with a phone paired in place of Meta's API, for its tests. */
import { afterAll, afterEach, beforeEach } from "bun:test";
import {
  APP_HOOKS_PATH,
  type AppWebhookDeps,
  createAppWebhooks,
  drainOutbox,
  EXECUTION_JOB,
  WEBHOOK_CALL_JOB,
  webhookAddress,
} from "../src/index";
import { executionsSandbox } from "./executions-app";
import { type HeldApp, heldApp } from "./held-app";
import type { Server } from "./listeners-app";
import { SOURCE } from "./whatsapp-inbox-app";
import { standInForMeta } from "./whatsapp-meta";
import { NUMBER, type Phones, registryWithLibrary, standInForWhatsApp, standsIn } from "./whatsapp-phone";

export const KEY = `+${NUMBER}`;
export const ADA = "15550100001";
export const LEO = "15550100002";
/** In seconds, as WhatsApp counts. */
export const MINUTE = 60;
export const now = () => Math.floor(Date.now() / 1000);

/** What the phone tells of the time before, as it stands in a part of its history. */
export const before = (id: string, words: string, minutes: number, more: object = {}) => ({
  ...{ id, timestamp: now() - minutes * MINUTE, message: { conversation: words } },
  ...more,
});
export const withThem = (number: string, messages: ReturnType<typeof before>[], name?: string) => ({
  ...{ id: `${number}@s.whatsapp.net`, name, messages },
});

/** A file of the app with some of its waits made shorter, such as `{ DIAL_AGAIN_MS: 500 }`. */
export function hurried(path: string, waits: Record<string, number>) {
  let source = SOURCE[path] ?? "";
  for (const [name, ms] of Object.entries(waits)) {
    const its = new RegExp(`const ${name} = [^;]+;`);
    if (!its.test(source)) throw new Error(`${path} has no ${name}`);
    source = source.replace(its, `const ${name} = ${ms};`);
  }
  return source;
}
const { "index.ts": index = "", ...REST } = SOURCE;
const FILES = {
  ...REST,
  "lib/phone/client.ts": standsIn(hurried("lib/phone/client.ts", { AGAIN_MS: 500 })),
  "lib/phone/line.ts": hurried("lib/phone/line.ts", { DIAL_AGAIN_MS: 500, HISTORY_AGAIN_MS: 200 }),
};

/** For a test file: a new inbox for each of its tests, with nothing connected. */
export async function eachWithPhone() {
  const registry = await registryWithLibrary();
  const sandbox = executionsSandbox(registry.url);
  afterAll(async () => {
    await sandbox.close();
    await registry.stop();
  });
  /** `server`: the one that has the app's Listener now. */
  const its = {} as { h: HeldApp; server: Server; whatsapp: Phones; meta: ReturnType<typeof standInForMeta> };
  beforeEach(async () => {
    its.meta = standInForMeta();
    its.whatsapp = await standInForWhatsApp(its.meta.outside);
    its.h = await heldApp(sandbox, { index, ...FILES }, its.whatsapp);
    its.server = its.h.first;
    // A server looks each second, whatever a test waits for.
    ticking = setInterval(() => void its.server.tick().catch(() => {}), 300);
    // The first builds the app, with the library's types.
  }, 60_000);
  let ticking: ReturnType<typeof setInterval>;
  afterEach(async () => {
    clearInterval(ticking);
    await its.h.close();
    await its.whatsapp.close();
    its.meta.close();
  });

  const call = (tool: string, input: object = {}) => its.h.call(tool, input);
  const state = async () => (await call("setup.state")).phone;
  /** What the workers would do, with the app's own code between. */
  async function settle() {
    await its.server.tick();
    await its.h.settle();
    const { executions, now, f } = its.h;
    const jobs = { [EXECUTION_JOB]: executions.run };
    for (let i = 0; i < 40; i++) {
      await executions.tick();
      if ((await drainOutbox(f.db, jobs, { now: now() })) === 0) return;
    }
  }
  /** Looks again and again, as the servers go on working. */
  async function until<T>(what: () => Promise<T>, is: (found: T) => boolean = Boolean): Promise<T> {
    let last: unknown;
    for (const since = Date.now(); Date.now() - since < 20_000; ) {
      await settle();
      last = await what();
      if (is(last as T)) return last as T;
      await Bun.sleep(50);
    }
    throw new Error(`it never came to be: ${JSON.stringify(last)?.slice(0, 2000)}`);
  }
  const list = async (input: object = {}) => (await call("inbox.list", input)).conversations;
  const read = async (at = 0) => call("inbox.read", { conversation: (await list())[at].id });
  const texts = async (at = 0): Promise<string[]> =>
    (await list()).length > at ? (await read(at)).messages.map(({ text }: { text: string }) => text) : [];
  return {
    /** Straight on the app's tables, for what no stand-in can bring about. */
    async inApp(statement: string) {
      const { pglite } = its.h.f;
      const found = await pglite?.query<{ of: string }>(
        "select nspname as of from pg_namespace where nspname ~ '^app_'",
      );
      await pglite?.exec(`set search_path to ${found?.rows[0]?.of}; ${statement}; reset search_path`);
    },
    ...{ its, call, state, settle, until, list, read, texts, files: FILES, index },
    /** Meta calls the webhook of the number that is connected by its API. */
    async metaSays(...parts: object[]) {
      const { h, meta } = its;
      const deps = { ...h.deps, appDatabases: h.databases, now: h.now } as unknown as AppWebhookDeps;
      const hooks = createAppWebhooks(deps);
      const { address } = await webhookAddress(deps, { ...h.asking, webhook: "whatsapp" });
      const { body, headers } = meta.call(...parts);
      const token = new URL(address).pathname.slice(APP_HOOKS_PATH.length);
      const sent = { token, path: "", method: "POST", query: new URLSearchParams(), ip: "192.0.2.10" };
      const answer = await hooks.receive({ ...sent, headers: new Headers(headers), body: new Blob([body]).stream() });
      if (answer.status !== 200) throw new Error(`the webhook answered ${answer.status}`);
      await hooks.settled();
      await hooks.tick();
      await drainOutbox(h.f.db, { [WEBHOOK_CALL_JOB]: hooks.run }, { now: h.now() });
      await hooks.settled();
    },
    /** From nothing to a phone that is paired, by its code. */
    async pairs() {
      await call("phone.pair", { number: `+1 (555) 010-0000` });
      const { code } = await until(state, (phone) => phone?.code != null);
      await its.whatsapp.type(code);
      await until(async () => (await its.h.account(KEY))?.connectedAs);
    },
    /**
     * The server that has the Listener is lost, as if its computer went dark, and another one takes it. `cutAt`: the new
     * one is lost too, at its so-manieth write to the app's tables, which is made or not as `isMade` says.
     */
    moves(cutAt?: { nth: number; isMade: boolean }) {
      const { h } = its;
      its.server.its.vanish();
      // Past the lease of whoever had it, and long enough for no wait between two copies.
      h.later(5 * 60_000);
      let writes = 0;
      const lost = Promise.withResolvers<void>();
      const run = async (...given: Parameters<typeof h.databases.run>) => {
        if (!cutAt || given[2]?.readOnly || ++writes !== cutAt.nth) return h.databases.run(...given);
        if (cutAt.isMade) await h.databases.run(...given);
        server.its.vanish();
        lost.resolve();
        throw new Error("its server is gone");
      };
      const server = h.server({ appDatabases: Object.assign(Object.create(h.databases), { run }) });
      its.server = server;
      h.executions.deps.listeners = server.door;
      return { lost: lost.promise };
    },
  };
}
