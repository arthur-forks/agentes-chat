/** What claims to be an App package and is none, or is one made to harm whoever opens it (ADR 0403 §11). */
import { afterAll, afterEach, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { createMemoryBlobStore, createMemoryRateLimiter, singleStoreResolver } from "@agenteschat/adapters";
import { createFakeAppSandbox } from "@agenteschat/adapters/app-sandbox-fake";
import { schema } from "@agenteschat/db";
import { running } from "../../adapters/test/app-build-contract";
import { type AppVersionDeps, importAppPackage, lookAtAppPackage, zip } from "../src/index";
import { packed, says } from "./app-package";
import { type Fixture, setup } from "./fixtures";

setDefaultTimeout(60_000);

const sandbox = createFakeAppSandbox({ npmRegistry: null });
let f: Fixture;
let who: { orgId: string; userId: string };
let kept: AppVersionDeps;
beforeAll(async () => {
  f = await setup();
  who = { orgId: f.org.id, userId: f.owner.id };
  kept = {
    ...{ db: f.db, blobs: singleStoreResolver(createMemoryBlobStore()), appSandbox: sandbox },
    rateLimiter: createMemoryRateLimiter(),
  };
}, 60_000);
afterAll(async () => {
  await sandbox.close();
  await f.close();
});
afterEach(async () => {
  expect(await f.db.select().from(schema.workspaceApps)).toEqual([]);
  expect(await f.db.select().from(schema.workspaceAppFiles)).toEqual([]);
});
/** What a promise was refused with. */
const refusal = (of: Promise<unknown>) =>
  of.then(
    () => {
      throw new Error("it wasn't refused");
    },
    (error) => error.code ?? String(error),
  );

const at = (bytes: Uint8Array, signature: number, nth = 0) => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 0; i < bytes.length - 4; i++)
    if (view.getUint32(i, true) === signature && nth-- === 0) return { view, i };
  throw new Error("no such record");
};
/** The list's entry of the file at `nth`, with one of its fields another. */
const lying = (bytes: Uint8Array, nth: number, field: number, value: number) => {
  const { view, i } = at(bytes, 0x02014b50, nth);
  view.setUint32(i + field, value, true);
  return bytes;
};
const cases: [string, () => Uint8Array, string][] = [
  ["no zip", () => new TextEncoder().encode("hello"), "not_one"],
  ["an empty file", () => new Uint8Array(), "not_one"],
  ["a zip of something else", () => zip([["index.ts", running("return 1;")]]), "not_one"],
  ["a team's package", () => zip([["agentes-app.json", '{"version":1}']]), "not_one"],
  ["one of a later server", () => packed(undefined, { formatVersion: 2, name: undefined, app: {} }), "newer"],
  ["one that says nothing of itself", () => zip([["agentes-app.json", "{"]]), "damaged"],
  ["one with no origin", () => packed(undefined, { origin: { id: "here", version: 0 } }), "damaged"],
  ["another file's checksum", () => lying(packed(), 1, 16, 1), "damaged"],
  ["a link", () => lying(packed(), 1, 38, 0o120777 * 0x10000), "damaged"],
  [
    "a file twice",
    () =>
      zip([
        ["agentes-app.json", says()],
        ["a.ts", "1"],
        ["a.ts", "2"],
      ]),
    "damaged",
  ],
  [
    "two that say what it is",
    () =>
      zip([
        ["agentes-app.json", says()],
        ["agentes-app.json", says()],
      ]),
    "damaged",
  ],
  ["more than it says it unpacks to", () => lying(packed({ a: "x".repeat(1_000_000) }), 1, 24, 10), "damaged"],
  ["a file that unpacks to too much", () => packed({ "index.ts": "x".repeat(2_000_001) }), "too_large"],
  [
    "files that together do",
    () => packed(Object.fromEntries(Array.from({ length: 9 }, (_, n) => [`${n}.txt`, "x".repeat(1_900_000)]))),
    "too_large",
  ],
  [
    "too many files",
    () => packed(Object.fromEntries(Array.from({ length: 4097 }, (_, n) => [`${n}.txt`, ""]))),
    "too_large",
  ],
  ["a file larger than any package", () => new Uint8Array(24 * 1024 * 1024 + 1), "too_large"],
];
for (const [what, made, code] of cases)
  test(`${what} is refused before a build, and nothing is kept`, async () => {
    const deps = { ...kept, appSandbox: { ...sandbox, build: () => Promise.reject(new Error("a build")) } };
    expect(await refusal(importAppPackage(deps, who, made()))).toBe(`workspace_app.package_${code}`);
    expect(await refusal(lookAtAppPackage(deps, who, made()))).toBe(`workspace_app.package_${code}`);
  });

test("a path out of the source is refused by the build", async () => {
  for (const path of ["../out.ts", "/etc/passwd", "a//b.ts", "C:\\a.ts", "node_modules/x.js", "Agentes-App.json"])
    expect(await importAppPackage(kept, who, packed({ "index.ts": running("return 1;"), [path]: "1" }))).toMatchObject({
      ok: false,
      problems: [{ kind: "path", file: path }],
    });
});
