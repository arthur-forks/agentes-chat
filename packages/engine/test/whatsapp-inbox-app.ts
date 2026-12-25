/** The WhatsApp inbox of `docs/examples/whatsapp-inbox`, whole and as a person would take it, beside a stand-in for Meta. */

import { afterAll, afterEach, beforeEach, expect } from "bun:test";
import { isNull, schema } from "@agenteschat/db";
import { Glob } from "bun";
import {
  connectAppAccount,
  createAppSchedules,
  drainOutbox,
  FIRING_JOB,
  openPageFile,
  pageUpload,
  startPageUpload,
} from "../src/index";
import type { agentAtWork } from "./assignments-app";
import { executionsSandbox } from "./executions-app";
import { type WebhooksApp, webhooksApp } from "./webhooks-app";
import { ACCOUNTS, standInForMeta } from "./whatsapp-meta";
import { registryWithLibrary } from "./whatsapp-phone";

const HERE = new URL("../../../docs/examples/whatsapp-inbox/", import.meta.url).pathname;
export const SOURCE: Record<string, string> = {};
for (const path of new Glob("**/*").scanSync(HERE)) SOURCE[path] = await Bun.file(HERE + path).text();
// Nobody waits 20 seconds for a stand-in that never answers. On a busy computer it takes most of one to answer.
SOURCE["lib/limits.ts"] = (SOURCE["lib/limits.ts"] as string).replace(/META_MS = [\d_]+/, "META_MS = 2_000");

export const MINUTE = 60_000;

export const recorded = (name: string) => Bun.file(`${import.meta.dir}/fixtures/sounds/${name}`).bytes();
export const PNG = new Uint8Array(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGNoUBAAIgYIBQAVDgLBZdObVwAAAABJRU5ErkJggg==",
    "base64",
  ),
);

/** Files as a person adds and opens them on the page. */
export function filesOf(its: () => Pick<WebhooksApp, "pages" | "asking">, read: () => Promise<{ addTo: string }>) {
  return {
    /** Answers its path. */
    async add(name: string, data: Uint8Array): Promise<string> {
      const { pages, asking } = its();
      const up = await startPageUpload(pages, asking, { to: (await read()).addTo, name, size: data.length });
      await pageUpload(pages, asking, up.id).take(1, async () => data);
      return (await pageUpload(pages, asking, up.id).finish()).path;
    },
    /** What a person's viewer is handed for what the page shows. */
    async opened({ kept }: { kept: { ref: string } }) {
      const { read, size } = await openPageFile(its().pages, its().asking, kept.ref);
      return new Uint8Array(await new Response(await read(0, size)).arrayBuffer());
    },
  };
}

/** An inbox is long to make. One cut off at Bun's 5 s goes on beside the next try, and takes its place. */
const HOOK_MS = 60_000;
/** For a test file: a new inbox for each of its tests, with both accounts connected. */
export async function eachWithInbox(atWork?: ReturnType<typeof agentAtWork>) {
  const registry = await registryWithLibrary();
  const sandbox = executionsSandbox(registry.url);
  afterAll(async () => {
    await sandbox.close();
    await registry.stop();
  });
  const its = {} as { a: WebhooksApp; meta: ReturnType<typeof standInForMeta> };
  beforeEach(async () => {
    its.meta = standInForMeta();
    its.a = await webhooksApp(sandbox, SOURCE, { outside: its.meta.outside, atWork });
    for (const [account, fields] of Object.entries(ACCOUNTS))
      await connectAppAccount(its.a.deps as never, its.a.asking, account, { over: null, fields });
  }, HOOK_MS);
  afterEach(async () => {
    await its.a.close();
    its.meta.close();
  }, HOOK_MS);

  const settle = () => its.a.settle();
  const list = (input: object = {}) => its.a.call("inbox.list", input);
  /** The conversation somebody opens first, as they read it. */
  const read = async (at = 0) => its.a.call("inbox.read", { conversation: (await list()).conversations[at].id });
  return {
    its,
    list,
    read,
    /** Meta calls the webhook, and the app does what there is to do of it. */
    async hears(...parts: object[]) {
      expect(await its.a.send("whatsapp", its.meta.call(...parts))).toMatchObject({ status: 200 });
      await settle();
    },
    /** The app's own word for why it won't. */
    refusal: (tool: string, input: object) => its.a.call(tool, input).catch(({ failure }) => failure.appCode),
    async answer(text: string, more: { files?: string[]; attempt?: string } = {}) {
      const { conversation, seen } = await read();
      const made = await its.a.call("inbox.answer", { conversation: conversation.id, text, seen, ...more });
      await settle();
      return made;
    },
    async later(ms: number) {
      its.a.later(ms);
      await settle();
    },
    /** What stands in people's inbox. */
    async told() {
      // Its jobs are due by the database's own clock, which the test's stands behind.
      its.a.later(MINUTE);
      await settle();
      const inbox = await its.a.f.db.select().from(schema.notifications).where(isNull(schema.notifications.doneAt));
      return inbox.map(({ userId, latest }) => ({ userId, title: latest.title }));
    },
    /** The app's schedules, once. The app's database has the real clock, so what is in it is made older by `ms`. */
    async schedules(ms: number) {
      const found = await its.a.f.pglite?.query<{ of: string }>(
        "select nspname as of from pg_namespace where nspname ~ '^app_'",
      );
      const older = (what: string) => `${what} = ${what} - interval '${ms / 1000} seconds'`;
      const of = found?.rows[0]?.of;
      await its.a.f.pglite?.exec(`update ${of}.messages set ${older("came_at")}; update ${of}.told set ${older("at")}`);
      const schedules = createAppSchedules({
        ...its.a.deps,
        appSandbox: sandbox,
        appDatabases: its.a.databases,
        now: its.a.now,
      } as never);
      // A slot is fired for within a minute, by what each schedule drew.
      its.a.later(ms + MINUTE);
      await schedules.tick();
      await drainOutbox(its.a.f.db, { [FIRING_JOB]: schedules.run }, { now: its.a.now() });
      await settle();
    },
  };
}
