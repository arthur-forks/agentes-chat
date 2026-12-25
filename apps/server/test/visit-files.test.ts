/** The address a Visit's computer sends a file to (ADR 0411 §11), over HTTP, with the token of that computer alone. */
import { afterEach, expect, test } from "bun:test";
import { eq, schema } from "@agenteschat/db";
import { browser, createTestServer, pairComputer, seedOrg, signUp, type TestServer } from "./harness";

let t: TestServer;
afterEach(() => t.close());

const RUNNER = { hostname: "box", os: "linux", arch: "x64", version: "0.1.0", protocol: 1, workspace: "/srv/agentes" };

test("a part of a file is taken from the computer it was asked of, at its own size, while its Visit is open", async () => {
  t = await createTestServer({ env: { ALLOW_SIGNUP: "true" }, reply: () => ({ chunks: ["ok"] }) });
  const owner = browser(t);
  await signUp(owner, "owner@example.com");
  const { orgId } = await seedOrg(owner);
  const api = (path: string, init?: Parameters<typeof owner>[1]) =>
    owner(`/api/app/organizations/${orgId}${path}`, init);
  const pair = (name: string) => pairComputer(t, api, { ...RUNNER, exec: true }, { name });
  const [its, another] = [await pair("Studio"), await pair("Another")];
  const [appId, versionId, executionId, id] = Array.from({ length: 4 }, () => crypto.randomUUID()) as [
    string,
    string,
    string,
    string,
  ];
  const { db } = t;
  await db.insert(schema.workspaceApps).values({ id: appId, orgId, handle: "papers", name: "Papers" });
  await db.insert(schema.workspaceAppVersions).values({
    ...{ id: versionId, orgId, appId, number: 1, message: "First" },
    ...{
      protocol: 1,
      pieces: [],
      appPackage: "1",
      compatibilityDate: "2026-12-01",
      compatibilityFlags: [],
      declaration: {} as never,
    },
  });
  await db.insert(schema.workspaceAppExecutions).values({
    ...{ id: executionId, orgId, appId, versionId, name: "month", input: "{}" },
    ...{ startedBy: { via: "page" }, state: "running" },
  });
  const [visit] = await db
    .insert(schema.workspaceAppVisits)
    .values({
      ...{ orgId, appId, executionId, stepId: crypto.randomUUID(), claim: crypto.randomUUID(), need: "shop" },
      ...{ machineId: its.machineId, sites: ["shop.example.com"], usedAt: new Date() },
    })
    .returning();
  const { store, prefix, storageConfigId } = await t.engine.artifacts.blobs.forOrg(orgId);
  const upload = { key: `${prefix}workspace-apps/${appId}/files/${id}`, partSize: 4 };
  const storeUploadId = await store.parts.start(upload.key, { contentType: "text/plain" });
  await db.insert(schema.workspaceAppStoredFiles).values({
    ...{ id, orgId, appId, path: "a.txt", state: "writing", size: 7, contentType: "text/plain", sha256: "", crc: 0 },
    ...{ storageConfigId, blobKey: upload.key, storeUploadId, partSize: 4, visitId: visit?.id },
  });
  const put = async (number: number | string, body: string, { token = its.token, file = id } = {}) => {
    const headers = { authorization: `Bearer ${token}` };
    const sent = await t.app.request(`/api/machines/visit-files/${file}/parts/${number}`, {
      ...{ method: "PUT", headers, body },
    });
    return sent.status;
  };
  expect(await put(1, "Fort", { token: "agm_nobody" })).toBe(401);
  expect(await put(1, "Fort", { token: another.token })).toBe(404);
  expect(await put(1, "Fort", { file: crypto.randomUUID() })).toBe(404);
  expect(await put(1, "Fort", { file: "..%2Fuploads" })).toBe(404);
  expect(await put(1, "Forty lamps")).toBe(400);
  expect(await put(3, "Fort")).toBe(400);
  expect(await put("x", "Fort")).toBe(400);
  expect(await put(1, "Fort")).toBe(204);
  expect(await put(2, "y l")).toBe(204);
  expect((await store.parts.list({ ...upload, id: storeUploadId })).map(({ size }) => size)).toEqual([4, 3]);
  await db.update(schema.workspaceAppVisits).set({ endedAt: new Date(), ending: "closed" });
  expect(await put(1, "Fort")).toBe(404);
  await db.delete(schema.workspaceAppStoredFiles).where(eq(schema.workspaceAppStoredFiles.id, id));
});
