/** What an app makes in the workspace is approved kind by kind, and taken back (ADR 0409 §9, ADR 0401 §3 to §5). */
import { afterAll, afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { eq, schema } from "@agenteschat/db";
import {
  appAccess,
  appVersionPage,
  changeAppAccess,
  createRole,
  decideReachRequest,
  setMemberRoles,
} from "../src/index";
import { type ExecutionsApp, executionsApp, executionsSandbox } from "./executions-app";
import { addMember } from "./fixtures";
import { MAKES } from "./makes-app";
import { placesSource } from "./places-app";

setDefaultTimeout(60_000);
const sandbox = executionsSandbox();
afterAll(() => sandbox.close());

const source = (makes = "") => {
  const files = placesSource("");
  return { ...files, "index.ts": files["index.ts"].replace("needs: {", `${makes}\n  needs: {`) };
};
let a: ExecutionsApp;
let bia = "";
/** Bia manages the workspace's apps. Its owner built the app, and nothing was decided yet. */
const open = async (makes = MAKES) => {
  a = await executionsApp(sandbox, source(makes), undefined, undefined, null);
  const { db, org, owner } = a.f;
  bia = (await addMember(db, org.id, "member", "Bia")).id;
  const keepers = await createRole(db, owner.id, org.id, { name: "Keepers", permissions: ["manage_apps"] });
  await setMemberRoles(db, owner.id, org.id, bia, [keepers.id]);
};
afterEach(() => a?.close());

const access = () => appAccess(a.f.db, a.asking);
const decide = async (...ids: string[]) => {
  const { request } = await access();
  if (!request) throw new Error("nothing is asked");
  return decideReachRequest(
    a.deps,
    { ...a.asking, userId: bia, request: request.id },
    ids.map((id) => ({ id })),
  );
};
const page = () => a.call("act", { code: 'return ctx.makes.pages.create({ title: "Minutes", text: "Said" })' });
const pageRefused = () =>
  page().then(
    () => "made",
    (error: Error) => error.message,
  );

test("each of the three is asked for by itself, in the app's own words, and the Version goes live with them", async () => {
  await open();
  const { request } = await access();
  expect(request?.pieces).toEqual([
    { id: "makes:files", kind: "makes", what: "files", label: "The month's report" },
    { id: "makes:pages", kind: "makes", what: "pages", label: "What was decided" },
    { id: "makes:tasks", kind: "makes", what: "tasks", label: "An invoice to check" },
  ]);
  await decide("makes:files", "makes:pages", "makes:tasks");
  expect((await access()).makes.map(({ what, used }) => [what, used])).toEqual([
    ["files", true],
    ["pages", true],
    ["tasks", true],
  ]);
  await page();
  const { auditLog } = schema;
  const its = eq(auditLog.action, "workspace_app.reach_approved");
  const said = (await a.f.db.select().from(auditLog).where(its)).map(({ actorId, details }) => ({ actorId, details }));
  expect(said).toContainEqual({ actorId: bia, details: expect.objectContaining({ kind: "makes", what: "pages" }) });
});

test("a later Version that makes more waits for that alone, and the live one goes on", async () => {
  await open('makes: { pages: { label: "What was decided" } },');
  await decide("makes:pages");
  expect(await a.submit(source(MAKES), 1)).toMatchObject({ live: false, waits: "approval" });
  expect((await access()).request?.pieces.map(({ id }) => id)).toEqual(["makes:files", "makes:tasks"]);
  const { changes } = await appVersionPage(a.deps, a.asking, 2);
  expect(changes).toContainEqual({ what: "makes", change: "added", name: "files" });
  await page();
  // One of the two isn't enough for it.
  await decide("makes:files");
  expect((await access()).makes.map(({ what, used }) => [what, used])).toEqual([
    ["files", false],
    ["pages", true],
  ]);
});

test("taken back it is over at once, and is asked for again by itself", async () => {
  await open();
  await decide("makes:files", "makes:pages", "makes:tasks");
  await changeAppAccess(a.deps, a.asking, { changes: [], makesOut: ["pages"] });
  expect(await pageRefused()).toContain("not_bound");
  const now = await access();
  expect(now.makes.map(({ what }) => what)).toEqual(["files", "tasks"]);
  expect(now.makesMissing).toEqual([{ what: "pages", label: "What was decided", asked: false }]);
  const { request } = await changeAppAccess(a.deps, a.asking, { changes: [], makesAgain: ["pages"] });
  expect(request?.pieces.map(({ id }) => id)).toEqual(["makes:pages"]);
  await decide("makes:pages");
  await page();
});
