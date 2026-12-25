/** The routes an account that holds a certificate is connected with (ADR 0408 §5): a file goes in, and no answer has it. */
import { afterAll, expect, setDefaultTimeout, test } from "bun:test";
import { singleStoreResolver } from "@agenteschat/adapters";
import { createFakeAppSandbox } from "@agenteschat/adapters/app-sandbox-fake";
import { schema } from "@agenteschat/db";
import { submitAppVersion } from "@agenteschat/engine";
import { source } from "../../../packages/adapters/test/app-build-contract";
import { hasOpenssl, makeCertificate, packCertificate } from "../../../packages/engine/test/certificate-files";
import { fakeAppDatabases } from "./fake-app-databases";
import { browser, createTestServer, seedOrg, signUp } from "./harness";

setDefaultTimeout(60_000);

const INDEX = `
import { account, certificate, defineApp, mutation, secrets, z } from "@agenteschat/app";
const bank = account({ scope: "app", hosts: ["bank.example.com"], auth: secrets({ file: certificate({ label: "Company" }) }) });
export default defineApp({ name: "Payments", description: "Pays the bank", language: "en", accounts: { bank },
  tools: {
    sign: mutation({ description: "Signs", input: z.object({ text: z.string() }) }, async (ctx, { text }) =>
      Buffer.from(await (await ctx.accounts.bank.get()).file.sign(new TextEncoder().encode(text), "rsa-pkcs1-sha256")).toString("base64")),
  } });
`;
const sandbox = createFakeAppSandbox();
afterAll(() => sandbox.close());

test.skipIf(!hasOpenssl)("a certificate's file connects an account, and nothing of its key is answered", async () => {
  const { appDatabases, start } = fakeAppDatabases();
  const t = await createTestServer({ appSandbox: sandbox, appDatabases, env: { ALLOW_SIGNUP: "true" } });
  try {
    await start(t);
    const owner = browser(t);
    await signUp(owner, "owner@example.com");
    const { orgId } = await seedOrg(owner);
    const { db } = t;
    const [user] = await db.select().from(schema.users);
    const [app] = await db
      .insert(schema.workspaceApps)
      .values({ orgId, handle: "payments", name: "Payments", ownerUserId: user?.id })
      .returning();
    const kept = await submitAppVersion(
      {
        ...{ db, blobs: singleStoreResolver(t.adapters.platformBlobs), appSandbox: sandbox },
        rateLimiter: t.adapters.rateLimiter,
      },
      {
        ...{ orgId, appId: app?.id ?? "", base: null, files: source({ "index.ts": INDEX }) },
        ...{ message: "First", by: { userId: user?.id ?? null } },
      },
    );
    if (!kept.ok) throw new Error(JSON.stringify(kept));
    const its = `/api/app/organizations/${orgId}/workspace-apps/payments`;
    const said: string[] = [];
    const ask = async (path: string, init?: Parameters<typeof owner>[1]) => {
      const res = await owner(`${its}${path}`, init);
      const text = await res.text();
      said.push(text);
      return { status: res.status, ...JSON.parse(text || "{}") };
    };
    const { request } = await ask("/access");
    expect(request.pieces).toMatchObject([{ kind: "account", fields: [{ name: "file", kind: "certificate" }] }]);
    await owner(`/api/app/organizations/${orgId}/workspace-app-requests/${request.id}/decide`, {
      json: { approve: request.pieces.map(({ id }: { id: string }) => ({ id })) },
    });

    const made = makeCertificate({ name: "/CN=Example Company", kind: "rsa" });
    const file = Buffer.from(packCertificate(made, { password: "file-password" })).toString("base64");
    const connect = (given: { file: string; password: string }) =>
      ask("/accounts/bank", { method: "PUT", json: { over: null, fields: { file: given } } });
    expect(await connect({ file, password: "another" })).toMatchObject({
      status: 400,
      error: { code: "workspace_app.certificate_password" },
    });
    expect((await connect({ file: "not base64!", password: "" })).status).toBe(400);
    expect(await connect({ file: btoa("x".repeat(65 * 1024)), password: "" })).toMatchObject({
      status: 400,
      error: { code: "workspace_app.certificate_too_large" },
    });

    expect((await connect({ file, password: "file-password" })).status).toBe(200);
    const { accounts } = await ask("/accounts");
    expect(accounts).toMatchObject([
      {
        state: "connected",
        form: { fields: [{ kind: "certificate", takes: null, kept: { certificate: { subject: "Example Company" } } }] },
      },
    ]);
    const signed = await ask("/page/call", { json: { tool: "sign", input: { text: "hello" }, watch: false } });
    expect(signed.status).toBe(200);
    // The body of the key and of the file, whichever way their lines are broken.
    const key = made.key.replace(/-----[^-]+-----|\s/g, "");
    const all = said.join("\n").replace(/\\n|\s/g, "");
    for (const secret of [key.slice(40, 120), file.slice(40, 120), "file-password"]) expect(all).not.toContain(secret);
  } finally {
    await t.close();
  }
});
