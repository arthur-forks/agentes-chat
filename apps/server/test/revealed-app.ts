/** A Workspace app with something in every field that the operator's reveal door reads of one (ADR 0414 §11). */
import { createHash } from "node:crypto";
import { type BlobStoreResolver, createMemoryBlobStore } from "@agenteschat/adapters";
import { type Database, eq, schema } from "@agenteschat/db";

const SKILL = "skills/refunds/SKILL.md";

export async function revealedApp(db: Database, { orgId, ownerId }: { orgId: string; ownerId: string }) {
  const store = createMemoryBlobStore();
  const fileStores = { forConfig: async () => store } as unknown as BlobStoreResolver;
  const ids = {
    ...{ app: crypto.randomUUID(), version: crypto.randomUUID(), next: crypto.randomUUID() },
    ...{ halted: crypto.randomUUID(), wentOn: crypto.randomUUID(), clean: crypto.randomUUID() },
    ...{ step: crypto.randomUUID(), body: crypto.randomUUID(), call: crypto.randomUUID(), other: crypto.randomUUID() },
  };
  const of = { orgId, appId: ids.app };
  await db
    .insert(schema.workspaceApps)
    .values({ id: ids.app, orgId, handle: "refunds", name: "canary-app-name", ownerUserId: ownerId });
  const declaration = {
    description: "canary-app-description",
    tools: [
      { path: ["orders", "list"], description: "canary-tool-other" },
      { path: ["canary-tool-name"], title: "Refund an order", description: "canary-tool-description" },
    ],
  };
  const version = (id: string, number: number, over: object = {}) =>
    db.insert(schema.workspaceAppVersions).values({
      ...{ ...of, id, number, declaration: { ...declaration, ...over }, pieces: [], protocol: 1, appPackage: "1" },
      ...{ compatibilityDate: "2026-12-01", compatibilityFlags: [], message: "canary-app-change" },
    });
  await version(ids.version, 1);
  // One that is newer and isn't live: what an app says is the live one's.
  await version(ids.next, 2, { description: "canary-not-live" });
  await db.update(schema.workspaceApps).set({ liveVersionId: ids.version }).where(eq(schema.workspaceApps.id, ids.app));
  /** Puts a file of the live Version's source in place of the one at that path. */
  const file = async (path: string, text: string, from = path) => {
    const data = new TextEncoder().encode(text);
    const blobKey = `orgs/${orgId}/workspace-apps/${crypto.randomUUID()}`;
    await store.put(blobKey, data, { contentType: "text/plain" });
    const sha256 = createHash("sha256").update(data).digest("hex");
    // Once per app, whatever its paths are.
    const [kept] = await db
      .insert(schema.workspaceAppFiles)
      .values({ ...of, sha256, size: data.length, blobKey })
      .onConflictDoUpdate({
        target: [schema.workspaceAppFiles.appId, schema.workspaceAppFiles.sha256],
        set: { blobKey },
      })
      .returning();
    const inPlace = eq(schema.workspaceAppVersionFiles.path, from);
    await db.delete(schema.workspaceAppVersionFiles).where(inPlace);
    await db
      .insert(schema.workspaceAppVersionFiles)
      .values({ orgId, versionId: ids.version, role: "source", path, fileId: kept?.id as string });
  };
  await file("index.ts", "source-line-one\nsource-line-two\nsource-line-three");
  await file(SKILL, "the skill's text");
  await db.insert(schema.workspaceAppHosts).values([
    { ...of, host: "*" },
    { ...of, host: "canary-host.example.com" },
  ]);

  const [webhook] = await db
    .insert(schema.workspaceAppWebhooks)
    .values({ ...of, name: "canary-webhook", methods: ["POST"], keyId: crypto.randomUUID() })
    .returning();
  const call = (id: string) =>
    db.insert(schema.workspaceAppWebhookCalls).values({
      ...{ ...of, id, webhookId: webhook?.id as string, method: "POST", status: 200, state: "halted", why: "failed" },
      ...{ receivedAt: new Date("2026-12-01T10:00:00Z"), bytes: 40, bodyBytes: 12, attempts: 3 },
      error: { code: "failed", message: "canary-call-error" },
    });
  await call(ids.call);
  await call(ids.other);
  await db
    .insert(schema.workspaceAppWebhookBodies)
    .values({ orgId, callId: ids.call, told: '{"path":"canary-never"}', body: Buffer.from("canary-never") });

  const execution = (id: string, over: Partial<typeof schema.workspaceAppExecutions.$inferInsert>) =>
    db.insert(schema.workspaceAppExecutions).values({
      ...{ ...of, id, versionId: ids.version, name: "canary-never", title: "canary-never", input: '"canary-never"' },
      ...{ startedBy: { via: "page" }, state: "done" },
      ...over,
    });
  await execution(ids.halted, {
    ...{ state: "halted", haltedAt: new Date(), webhookCallId: ids.call },
    halt: { why: "body_failed", error: { code: "failed", message: "canary-halt-error" } },
    // A long one: its days are counted from when it Halted.
    createdAt: new Date(Date.now() - 40 * 86_400_000),
  });
  await execution(ids.wentOn, { endedAt: new Date() });
  await execution(ids.clean, { endedAt: new Date() });
  const step = (executionId: string, name: string, error?: string, id?: string) =>
    db.insert(schema.workspaceAppExecutionSteps).values({
      ...(id ? { id } : {}),
      ...{ orgId, executionId, kind: "do", name, nth: 0, state: error ? "failed" : "done", result: '"canary-never"' },
      ...(error ? { error: { code: "app_error", appCode: "no_money", message: error } } : {}),
    });
  await step(ids.halted, "first");
  await step(ids.halted, "second", "canary-step-error-of-app");
  await step(ids.wentOn, "first", "canary-went-on");
  await step(ids.clean, "first");
  const log = (id: string, executionId: string, at: number, ...lines: string[]) =>
    db.insert(schema.workspaceAppExecutionLogs).values({
      ...{ ...of, id, executionId, at: new Date(Date.now() - at), changes: { canary_never: 1 }, bytes: 10 },
      lines: lines.map((text) => ({ level: "warn", text, at: new Date().toISOString() })),
    });
  await log(ids.body, ids.halted, 2000, "canary-log-one", "canary-log-two");
  await log(ids.step, ids.halted, 1000, "canary-log-three");
  await log(crypto.randomUUID(), ids.wentOn, 1000, "canary-went-on-log");

  const setVersion = (over: object) =>
    db
      .update(schema.workspaceAppVersions)
      .set({ declaration: { ...declaration, ...over } })
      .where(eq(schema.workspaceAppVersions.id, ids.version));
  /** Of each field, by its name in the door's table: which record is asked for, what it holds, and how it is given a text. */
  const fields: Record<
    string,
    { id: string; which?: Record<string, number>; text: string; put: (text: string) => Promise<unknown> }
  > = {
    "app.name": {
      ...{ id: ids.app, text: "canary-app-name" },
      put: (name) => db.update(schema.workspaceApps).set({ name }).where(eq(schema.workspaceApps.id, ids.app)),
    },
    "app.description": {
      ...{ id: ids.app, text: "canary-app-description" },
      put: (description) => setVersion({ description }),
    },
    "app_tool.name": {
      ...{ id: ids.app, which: { seq: 1 }, text: "canary-tool-name\nRefund an order" },
      put: (title) => setVersion({ tools: [{}, { path: ["refund"], title, description: "x" }] }),
    },
    "app_tool.description": {
      ...{ id: ids.app, which: { seq: 1 }, text: "canary-tool-description" },
      put: (description) => setVersion({ tools: [{}, { path: ["refund"], description }] }),
    },
    "app_skill.text": {
      ...{ id: ids.app, which: { seq: 0 }, text: "the skill's text" },
      put: (text) => file(SKILL, text),
    },
    "app_host.host": {
      ...{ id: ids.app, which: { seq: 0 }, text: "canary-host.example.com" },
      put: (host) =>
        db
          .update(schema.workspaceAppHosts)
          .set({ host })
          .where(eq(schema.workspaceAppHosts.host, "canary-host.example.com")),
    },
    "app_execution.log": {
      ...{ id: ids.halted, which: { seq: 2 }, text: "warn: canary-log-three" },
      put: (text) =>
        db
          .update(schema.workspaceAppExecutionLogs)
          .set({ lines: [{ level: "warn", text, at: "" }] })
          .where(eq(schema.workspaceAppExecutionLogs.id, ids.step)),
    },
    "app_execution.error": {
      ...{ id: ids.halted, which: { seq: 1 }, text: "app_error: no_money: canary-step-error-of-app" },
      put: (message) =>
        db
          .update(schema.workspaceAppExecutionSteps)
          .set({ error: { code: "failed", message } })
          .where(eq(schema.workspaceAppExecutionSteps.name, "second")),
    },
    "app_webhook_call.record": {
      id: ids.call,
      text: [
        "webhook: canary-webhook",
        "method: POST",
        "receivedAt: 2026-12-01T10:00:00.000Z",
        ...["state: halted", "status: 200", "times: 1", "attempts: 3", "bodyBytes: 12", "why: failed"],
        "error: failed: canary-call-error",
      ].join("\n"),
      put: (message) =>
        db
          .update(schema.workspaceAppWebhookCalls)
          .set({ error: { code: "failed", message } })
          .where(eq(schema.workspaceAppWebhookCalls.id, ids.call)),
    },
    "app_version.source": {
      id: ids.app,
      which: { seq: 1, file: 0, fromLine: 2, toLine: 2 },
      text: "source-line-two",
      put: (text) => file("index.ts", text),
    },
    "app_version.files": {
      ...{ id: ids.app, which: { seq: 1 }, text: `0: index.ts (49)\n1: ${SKILL} (16)` },
      // Named so that it is listed where the other one was.
      put: (path) => file(`a ${path}`, "x", "index.ts"),
    },
  };
  return { ids, fileStores, fields };
}
export type RevealedApp = Awaited<ReturnType<typeof revealedApp>>;
