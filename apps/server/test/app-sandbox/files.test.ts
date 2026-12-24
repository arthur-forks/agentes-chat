/**
 * An app's files of 256 MiB, on the App sandbox's real service (ADR 0415 §3): what the server's process and the app's grow
 * by while one goes in, comes out, is sent out and is packed, on a folder and on a bucket; and what is left of a write
 * that broke off for real: the service that gave it, the app's process, the server's connection to it.
 *
 * Only `scripts/app-sandbox-test.sh files` runs it.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { request as httpRequest, type RequestOptions } from "node:http";
import {
  APP_FILE_BYTES,
  type BlobStore,
  createDiskBlobStore,
  createMemoryRateLimiter,
  createS3BlobStore,
  singleStoreResolver,
} from "@agenteschat/adapters";
import type { AppCall, AppProgram } from "@agenteschat/adapters/app-sandbox";
import { type Database, schema } from "@agenteschat/db";
import { createTestDatabase } from "@agenteschat/db/testing";
import { accountsAsked, createAppOutbound, sweepStoredFiles } from "@agenteschat/engine";
import { built, source } from "../../../../packages/adapters/test/app-build-contract";
import { answerApp } from "../../../../packages/engine/src/workspace-apps/ask";
import { sourceOf } from "./files-outside";
import { LIMITS_URL, MB, sandbox, seen } from "./limits-apps";

const OUTSIDE = "http://outside:9000";
const HOST = "files.example.com";
/** The most of a file that one request carries out: a service takes a larger one in parts. */
const SENT = 64 * MB;

const APP = `import { defineApp, mutation, z } from "@agenteschat/app";
const MB = 2 ** 20;
const at = (path: string) => "https://${HOST}" + path;
const tool = (run: (ctx: any) => unknown) => mutation({ description: "Runs", input: z.object({}) }, run);
export default defineApp({
  name: "Files", description: "Keeps large files", language: "en", hosts: ["${HOST}"],
  tools: {
    write: tool(async (ctx) => ctx.files.write("large.bin", await fetch(at("/source?mb=256")))),
    copy: tool((ctx) => ctx.files.write("copy.bin", { file: "large.bin" })),
    read: tool(async (ctx) => {
      const hash = new (crypto as any).DigestStream("SHA-256");
      await (await ctx.files.read("large.bin")).pipeTo(hash);
      return [...new Uint8Array(await hash.digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
    }),
    send: tool(async (ctx) => {
      const { size } = await ctx.files.stat("large.bin");
      for (let start = 0; start < size; start += ${SENT})
        await ctx.files.send(at("/take"), { method: "PUT", body: { file: "large.bin", start, end: start + ${SENT} } });
    }),
    pack: tool((ctx) => ctx.files.pack({ to: "all.zip", from: ["large.bin", "copy.bin"] })),
    small: tool((ctx) => ctx.files.write("kept.txt", "the old one")),
    kept: tool(async (ctx) => (await ctx.files.read("kept.txt")).text()),
    breaks: tool(async (ctx) => {
      try { await ctx.files.write("kept.txt", await fetch(at("/breaks"))); return "it wrote"; } catch (error) { return String(error); }
    }),
    floods: tool(async (ctx) => {
      const body = new ReadableStream({ async pull(stream) { stream.enqueue(new Uint8Array(MB)); await new Promise((go) => setTimeout(go, 20)); } });
      void ctx.files.write("kept.txt", body).catch(() => {});
      await new Promise((go) => setTimeout(go, 1000));
      const kept = [];
      for (;;) kept.push(new Uint8Array(8 * MB).fill(1));
    }),
  },
});
`;

describe.skipIf(!LIMITS_URL)("files far larger than what moves them", () => {
  let db: Database;
  let close: () => Promise<void>;
  let program: AppProgram;
  const app = { id: crypto.randomUUID(), orgId: "" };
  beforeAll(async () => {
    ({ db, close } = await createTestDatabase());
    const [org] = await db.insert(schema.organizations).values({ name: "Acme" }).returning();
    app.orgId = org?.id as string;
    await db.insert(schema.workspaceApps).values({ ...app, handle: "files", name: "Files" });
    await db.insert(schema.workspaceAppHosts).values({ host: HOST, postReads: false, orgId: app.orgId, appId: app.id });
    program = built(await sandbox.build({ orgId: app.orgId, files: source({ "index.ts": APP }) })).program;
  }, 120_000);
  afterAll(() => close());

  const outbound = () =>
    createAppOutbound({
      db,
      rateLimiter: createMemoryRateLimiter(),
      resolve: async () => [{ address: "93.184.216.34", family: 4 }],
      request: (({ method, path, headers, agent }: RequestOptions, answer: never) => {
        const { hostname, port } = new URL(OUTSIDE);
        return httpRequest({ hostname, port, method, path, headers, agent } as never, answer);
      }) as never,
    });

  const stores: Record<string, () => BlobStore> = {
    "a folder": () => createDiskBlobStore("/files"),
    "a bucket": () =>
      createS3BlobStore({
        ...{ endpoint: OUTSIDE, region: "auto", bucket: "bucket", pathStyle: true },
        ...{ accessKeyId: "AK", secretAccessKey: "SK" },
      }),
  };
  for (const [name, make] of Object.entries(stores))
    describe(name, () => {
      const blobs = singleStoreResolver(make());
      const run = async (tool: string) => {
        const over = new AbortController();
        const asking = {
          ...accountsAsked({ accounts: {} }, { via: "agent" as const }),
          ...{ hosts: [{ host: HOST, postReads: false }], readOnly: false, over: over.signal },
        };
        const call: AppCall = {
          version: { id: `files-${name}`, appId: app.id, orgId: app.orgId },
          program: () => program,
          ...{ kind: "tool", name: tool, input: {}, caller: { via: "agent" } },
          ask: answerApp({ db, blobs, outbound: outbound() }, app, asking),
        };
        return sandbox.call(call).finally(() => over.abort());
      };
      const grew: number[] = [];
      /**
       * Runs it, and says how long it took and by how much each process grew at the most. The server's is what it holds:
       * its garbage is collected at each look, for left alone Bun lets a couple of hundred MB of it lie, whatever the file.
       */
      const measured = async (tool: string) => {
        Bun.gc(true);
        const [ours, theirs] = [process.memoryUsage().rss, await seen()];
        let [server, its, supervisor] = [0, 0, 0];
        const look = setInterval(() => {
          Bun.gc(true);
          server = Math.max(server, process.memoryUsage().rss - ours);
        }, 50);
        let on = true;
        const looks = (async () => {
          while (on) {
            const now = await seen();
            its = Math.max(its, now.largest - theirs.largest);
            supervisor = Math.max(supervisor, now.supervisor - theirs.supervisor);
            await Bun.sleep(25);
          }
        })();
        const from = performance.now();
        const answer = await run(tool);
        const seconds = ((performance.now() - from) / 1000).toFixed(1);
        on = false;
        clearInterval(look);
        await looks;
        const most = [server, its, supervisor].map((bytes) => Math.round(bytes / MB));
        const [a, b, c] = most;
        console.log(`${name}, ${tool}: ${seconds} s; grew by at most: server ${a} MB, app ${b} MB, supervisor ${c} MB`);
        if (!answer.ok) throw new Error(JSON.stringify(answer));
        grew.push(...most);
        return answer.value;
      };

      test("256 MiB goes in, is copied, comes out, is sent out in parts and is packed, held whole by nobody", async () => {
        const hash = new Bun.CryptoHasher("sha256");
        for await (const piece of sourceOf(APP_FILE_BYTES)) hash.update(piece);
        const sha256 = hash.digest("hex");
        expect(await measured("write")).toMatchObject({ size: APP_FILE_BYTES, sha256 });
        expect(await measured("copy")).toMatchObject({ size: APP_FILE_BYTES, sha256 });
        expect(await measured("read")).toBe(sha256);
        await fetch(`${OUTSIDE}/taken`);
        await measured("send");
        const taken = await (await fetch(`${OUTSIDE}/taken`)).json();
        expect(taken).toEqual({ size: APP_FILE_BYTES, times: APP_FILE_BYTES / SENT, sha256 });
        const zip = (await measured("pack")) as { size: number };
        expect(zip.size).toBeGreaterThan(2 * APP_FILE_BYTES);
        // Held whole anywhere, it would be 256. A file on its way is a few parts of 8 MB.
        expect(Math.max(...grew)).toBeLessThan(100);
      }, 240_000);

      test("a service that breaks off and an app that is killed leave the old file, and nothing of the new one", async () => {
        const rows = () => db.$count(schema.workspaceAppStoredFiles, undefined);
        expect(await run("small")).toMatchObject({ ok: true });
        const before = await rows();
        const answer = await run("breaks");
        expect(answer).toMatchObject({ ok: true });
        expect(answer.ok && answer.value).not.toBe("it wrote");
        expect(await run("floods")).toMatchObject({ ok: false, error: { code: "unreachable" } });
        for (let i = 0; i < 200 && (await rows()) > before; i++) await Bun.sleep(25);
        expect(await rows()).toBe(before);
        expect(await run("kept")).toMatchObject({ ok: true, value: "the old one" });
      }, 60_000);

      test("what was replaced is gone once nobody reads it", async () => {
        await db.delete(schema.workspaceAppStoredTotals);
        await db.update(schema.workspaceAppStoredFiles).set({ state: "dropped", dropAfter: new Date() });
        expect(await sweepStoredFiles({ db, blobs })).toMatchObject({ failed: 0 });
        expect(await db.$count(schema.workspaceAppStoredFiles)).toBe(0);
      });
    });
});
