/**
 * An agent's look at a Workspace app's page (ADR 0412 §11), whole: the address the server gives for it, opened in Chrome
 * as an agent's computer opens it, over the built web app, the application server and a fresh PGlite database. The apps
 * are those of `scripts/app-page-e2e.ts`, the one that looks for a way out among them.
 *
 *   bun run --filter @agenteschat/web build
 *   bun run check:app-look [--shots <dir>] [--only /orders]
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromeLaunchArgs } from "../apps/server/runner/browser";
import { lookAtPage } from "../apps/server/runner/browser-look";
import { seedAppPages } from "../apps/server/test/app-page-seed";
import { singleStoreResolver } from "../packages/adapters/src/index";
import { eq, schema } from "../packages/db/src/index";
import { beginLook, endLook, inSourceOf } from "../packages/engine/src/index";
import { findChrome } from "./geometry/check";
import { outside } from "./outside-listener";

const flag = (name: string) => {
  const at = process.argv.indexOf(name);
  return at < 0 ? undefined : process.argv[at + 1];
};
const [shots, only] = [flag("--shots"), flag("--only")];
const web = join(import.meta.dir, "../apps/web/dist");
assert(await Bun.file(join(web, "app-look.html")).exists(), "Build apps/web before running check:app-look");
const PORT = Number(process.env.APP_LOOK_PORT ?? 3988);
const origin = `http://localhost:${PORT}`;

const { t, orgId, userId, close } = await seedAppPages(web, origin);
/** Every address that was asked for, with whatever could say whose it is. */
const asked: { path: string; cookie: string | null }[] = [];
const server = Bun.serve({
  port: PORT,
  hostname: "127.0.0.1",
  fetch: (req, srv) => {
    const { pathname, search } = new URL(req.url);
    asked.push({ path: pathname + search, cookie: req.headers.get("cookie") });
    return t.realtime.fetch(req, srv, (r) => t.app.fetch(r));
  },
  websocket: t.realtime.websocket,
});
const [agent] = await t.db
  .insert(schema.agents)
  .values({ orgId, name: "Builder", handle: "builder", role: "Builds apps", model: "fake/model" })
  .returning();
assert(agent);
const profiles = mkdtempSync(join(tmpdir(), "app-look-e2e-"));
const blobs = singleStoreResolver(t.adapters.platformBlobs);

async function look(handle: string, route: string, { dark = false, width = 1280, height = 800 } = {}) {
  const [app] = await t.db.select().from(schema.workspaceApps).where(eq(schema.workspaceApps.handle, handle));
  assert(app, `No app ${handle}`);
  const { id, ticket } = await beginLook(t.db, { orgId, app: app.id, userId, agentId: agent?.id as string });
  const url = new URL("/app-look.html", origin);
  url.hash = new URLSearchParams({ ticket, route, theme: dark ? "dark" : "light" }).toString();
  const profile = join(profiles, crypto.randomUUID());
  const args = [
    ...chromeLaunchArgs(null, profile, process.platform, null),
    ...(process.env.CI ? ["--no-sandbox"] : []),
  ];
  const request = { url: url.href, width, height, dark };
  const seen = await lookAtPage({ exe: findChrome(), args, profile, request }).catch((error: Error) => error);
  const { opened, refused, faults } = await endLook(t.db, id);
  assert(opened, "The page never opened");
  const builtAs = app.liveVersionId ?? undefined;
  const said = faults.map((fault) => ({ ...fault, builtAs }));
  return { seen, refused, faults: await inSourceOf({ db: t.db, blobs }, orgId, said) };
}
type Look = Awaited<ReturnType<typeof look>>;
const shown = ({ seen }: Look) => {
  if (seen instanceof Error) throw seen;
  return seen;
};

const wrong: string[] = [];
async function check(name: string, path: string, run: () => Promise<Look>, holds: (one: Look) => void = () => {}) {
  if (only && !path.startsWith(only)) return;
  const started = Date.now();
  try {
    const one = await run();
    if (shots && !(one.seen instanceof Error)) {
      mkdirSync(shots, { recursive: true });
      const file = join(shots, `look${path.replaceAll("/", "-")}.jpg`);
      writeFileSync(file, Buffer.from(one.seen.look.picture, "base64"));
    }
    holds(one);
    console.log(`ok    ${name} (${Date.now() - started} ms)`);
  } catch (error) {
    wrong.push(name);
    console.log(`WRONG ${name}: ${(error as Error).message}`);
  }
}
const hostile = (way: string, holds?: (one: Look) => void) => () =>
  check(
    `the hostile page finds no way out of a look (${way})`,
    `/hostile/${way}`,
    async () => {
      const out = await outside();
      try {
        const one = await look("hostile", `/${way}?out=${out.port}`);
        // What was asked for a moment ago still arrives.
        await Bun.sleep(300);
        assert.deepEqual(out.reached, [], "It reached the outside");
        return one;
      } finally {
        out.stop();
      }
    },
    holds,
  );
const failed = (one: Look) => assert.equal(shown(one).state, "failed");

const checks = [
  () =>
    check(
      "a page is drawn with the app's own data",
      "/orders",
      () => look("orders", "/"),
      (one) => {
        const { state, look: its } = shown(one);
        assert.equal(state, "drawn", JSON.stringify(one));
        assert.match(its.text, /Orders[\s\S]*Order milk[\s\S]*Tea[\s\S]*Rice/);
        assert.deepEqual([one.refused, one.faults], [[], []]);
      },
    ),
  () =>
    check(
      "at a phone's width, in the dark, where it was asked for",
      "/orders/1",
      () => look("orders", "/orders/1", { dark: true, width: 390, height: 844 }),
      (one) => assert.match(shown(one).look.text, /Order 1[\s\S]*Tea/),
    ),
  () =>
    check(
      "pictures of the app's own are in it",
      "/photos",
      () => look("photos", "/"),
      (one) => assert.equal(shown(one).state, "drawn"),
    ),
  () =>
    check(
      "one that breaks names the file and the line of its source",
      "/prices",
      () => look("prices", "/"),
      (one) => {
        const [fault] = one.faults;
        assert.match(String(fault?.message), /No price of Rice/);
        assert.match(String(fault?.stack), /lib\/prices\.ts:6:/);
        assert.match(String(fault?.stack), /page\.tsx:4:/);
      },
    ),
  // What it runs by itself that changes something is refused: `sing` makes files.
  hostile("writes", ({ refused }) => assert.deepEqual(refused, ["sing"])),
  ...["sounds", "sends", "connects", "reaches", "files", "things", "frame-calls", "moves", "connect", "spoof"].map(
    (way) => hostile(way),
  ),
  ...["top", "top-replace", "parent", "top-link"].map((way) =>
    hostile(way, (one) => assert.equal(shown(one).state, "drawn")),
  ),
  ...["self", "self-app", "self-data", "self-blob", "self-blank", "refresh", "write", "form", "download"].map((way) =>
    hostile(way, failed),
  ),
  hostile("spin", (one) => assert.equal(shown(one).state, "late")),
];
try {
  await Promise.all(
    [1, 2, 3].map(async () => {
      for (let next = checks.shift(); next; next = checks.shift()) await next();
    }),
  );
  // Whatever its pages tried, nobody was signed in, and the server heard of nothing but looks and what they are drawn with.
  assert(asked.length > 0);
  for (const { path, cookie } of asked) {
    assert.equal(cookie, null, `${path} came with a cookie`);
    assert.match(
      path,
      /^\/(app-look\.html|assets\/|api\/app-look\/[a-z]+$|api\/app-kit\/|favicon)/,
      `It asked for ${path}`,
    );
  }
  assert.equal(await t.db.$count(schema.workspaceAppStoredFiles), 0, "A look left files in the app");
  assert.equal(await t.db.$count(schema.workspaceAppLooks), 0, "A look was left behind");
} finally {
  server.stop(true);
  await close();
  rmSync(profiles, { recursive: true, force: true });
}
if (wrong.length) {
  console.error(`${wrong.length} went wrong: ${wrong.join("; ")}`);
  process.exit(1);
}
console.log("A look shows the page and changes nothing");
process.exit(0);
