import { createMemoryRateLimiter } from "@agenteschat/adapters";
import { schema } from "@agenteschat/db";
import { type AppPrincipal, type AppsServices, createAppsMcpHandler } from "../src";
import type { Fixture } from "./fixtures";

/** `/mcp` as one person's app calls it: each call's whole answer, as text and as data. */
export async function mcpAppOf(f: Fixture) {
  const [grant] = await f.db
    .insert(schema.appGrants)
    .values({
      orgId: f.org.id,
      userId: f.owner.id,
      kind: "token",
      displayKind: "token",
      displayName: "Test app",
      scopes: ["read", "write", "manage"],
    })
    .returning({ id: schema.appGrants.id });
  const principal: AppPrincipal = {
    grantId: grant?.id ?? "",
    orgId: f.org.id,
    orgName: "Acme",
    userId: f.owner.id,
    personName: "Ana",
    scopes: ["read", "write", "manage", "files"],
    app: { name: "Test app", brand: null, host: null, kind: "token" },
    refusal: null,
  };
  const serve = createAppsMcpHandler(
    {
      db: f.db,
      pubsub: f.pubsub,
      rateLimiter: createMemoryRateLimiter(),
      publicUrl: "https://chat.example.com",
      services: { artifacts: () => f.artifactDeps } as unknown as AppsServices,
    },
    { version: "test", maxBodyBytes: 131_072 },
  );
  let id = 0;
  return async (name: string, args: Record<string, unknown>) => {
    const res = await serve(
      new Request("https://chat.example.com/mcp", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method: "tools/call", params: { name, arguments: args } }),
      }),
      principal,
    );
    const text = await res.text();
    const { result } = JSON.parse(text) as {
      result?: { isError?: boolean; structuredContent?: Record<string, unknown> };
    };
    if (!result || result.isError) throw new Error(`${name}: ${text}`);
    return { text, data: result.structuredContent ?? {} };
  };
}
