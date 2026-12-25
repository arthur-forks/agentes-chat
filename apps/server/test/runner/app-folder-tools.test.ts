/**
 * An app's source edited as files on a computer (ADR 0412 §2), whole: the two tools through the Tool Gateway, the runner that
 * a computer has, on a disk, and a build. Only the socket between server and runner isn't there.
 */
import { expect, setDefaultTimeout, test } from "bun:test";
import { readdirSync, renameSync, rmSync } from "node:fs";
import path from "node:path";
import { APP_FOLDER_PROTOCOL } from "@agenteschat/adapters/machine-protocol";
import { eq, schema } from "@agenteschat/db";
import { MachineRequestError, setAppHold } from "@agenteschat/engine";
import { APP } from "../../../../packages/adapters/test/app-build-contract";
import { codeOf, EXTRA, everything, onComputer, put, read } from "./app-folder-harness";

setDefaultTimeout(60_000);
const it = onComputer();

test("an app fetched as files, edited there and submitted is its next Version, and the folder goes on from it", async () => {
  const { ctx, app, folder, answer, submit } = await it.fetched();
  expect(folder.startsWith(it.ws)).toBe(true);
  expect(answer.content).toContain(folder);
  for (const [file, text] of Object.entries(APP)) expect(read(folder, `source/${file}`)).toBe(text);
  // The types and the Building guide are beside the source.
  expect(read(folder, "reference/types/@agenteschat/app/index.ts")).toContain("defineApp");
  expect(read(folder, "reference/guide/SKILL.md")).toContain("Workspace app");

  put(folder, "source/lib/extra.ts", EXTRA);
  put(folder, "source/index.ts", `${APP["index.ts"]}\n// counted\n`);
  const sent = await submit();
  expect(codeOf(sent)).toBe("done");
  expect(sent.content).toContain("Version 2");
  expect(sent.content).toContain('changed "index.ts"; new "lib/extra.ts"');
  expect(await it.versions()).toEqual([1, 2]);
  expect((await it.call(ctx, "read_app", { app, path: "index.ts" })).content).toContain("// counted");
  expect((await it.call(ctx, "read_app", { app, path: "lib/extra.ts" })).content).toContain(EXTRA);

  // Without fetching again: the folder is Version 2 now.
  rmSync(path.join(folder, "source/lib/extra.ts"));
  const later = await submit();
  expect(later.content).toContain('deleted "lib/extra.ts"');
  expect(codeOf(await it.call(ctx, "read_app", { app, path: "lib/extra.ts" }))).toBe("workspace_app.no_file");
  expect(codeOf(await submit())).toBe("workspace_app.no_changes");
  expect(await it.versions()).toEqual([1, 2, 3]);
});

test("a submit from an old base is refused, and set aside nothing of what was edited is lost", async () => {
  const { ctx, app, folder, submit, fetch } = await it.fetched();
  put(folder, "source/lib/mine.ts", "export const mine = 1;\n");
  expect(codeOf(await it.change(ctx, app, { "lib/theirs.ts": "export const theirs = 1;\n" }, 1))).toBe("done");
  const before = everything(folder);

  const refused = await submit();
  expect(codeOf(refused)).toBe("workspace_app.stale_base");
  expect(refused.content).toContain("set_aside");
  expect(await it.versions()).toEqual([1, 2]);
  // Neither does fetching write over the edits.
  const kept = await fetch();
  expect(codeOf(kept)).toBe("workspace_app.unsubmitted");
  expect(kept.content).toContain("lib/mine.ts");
  expect(everything(folder)).toEqual(before);

  const anew = await fetch({ set_aside: true });
  expect(codeOf(anew)).toBe("done");
  const [aside = ""] = readdirSync(path.dirname(folder)).filter((name) => name !== path.basename(folder));
  expect(anew.content).toContain(aside);
  expect(everything(path.join(path.dirname(folder), aside))).toEqual(before);
  expect(read(folder, "source/lib/theirs.ts")).toContain("theirs");
  expect(Object.keys(everything(folder))).not.toContain("source/lib/mine.ts");
  put(folder, "source/lib/mine.ts", "export const mine = 1;\n");
  expect(codeOf(await submit())).toBe("done");
});

test("fetched again with nothing edited it is brought up to date, and edits on the newest stay", async () => {
  const { ctx, app, folder, submit, fetch } = await it.fetched();
  await it.change(ctx, app, { "lib/extra.ts": EXTRA }, 1);
  expect(codeOf(await fetch())).toBe("done");
  expect(read(folder, "source/lib/extra.ts")).toBe(EXTRA);

  put(folder, "source/lib/extra.ts", "export const extra = 2;\n");
  const again = await fetch();
  expect(again.content).toContain("aren't submitted");
  expect(read(folder, "source/lib/extra.ts")).toBe("export const extra = 2;\n");
  expect(codeOf(await submit())).toBe("done");

  // An older one is to read, and what the newest has beside it goes.
  expect((await fetch({ version: 1 })).content).toContain("no change is taken");
  expect(Object.keys(everything(folder))).not.toContain("source/lib/extra.ts");
  put(folder, "source/lib/extra.ts", EXTRA);
  expect(codeOf(await submit())).toBe("workspace_app.stale_base");
  expect(codeOf(await fetch({ version: 9 }))).toBe("workspace_app.no_version");
});

test("a change to what is only read isn't submitted, and is said", async () => {
  const { ctx, app, folder, submit, fetch } = await it.fetched();
  const types = read(folder, "reference/types/@agenteschat/app/index.ts");
  put(folder, "reference/types/@agenteschat/app/index.ts", "export {};\n");
  put(folder, "notes.md", "to do");
  const alone = await submit();
  expect(codeOf(alone)).toBe("workspace_app.no_changes");
  expect(alone.content).toContain("only read");
  put(folder, "source/lib/extra.ts", EXTRA);
  const sent = await submit();
  expect(codeOf(sent)).toBe("done");
  expect(sent.content).toContain("@agenteschat/app/index.ts");
  expect(sent.content).toContain("notes.md");
  expect((await it.call(ctx, "read_app", { app })).content).not.toContain("notes.md");
  // The types are the build's again, and what somebody put beside them stays.
  await fetch();
  expect(read(folder, "reference/types/@agenteschat/app/index.ts")).toBe(types);
  expect(read(folder, "notes.md")).toBe("to do");
});

test("an app with no Version is written as files from the first", async () => {
  const ctx = await it.turn();
  await it.call(ctx, "create_app", { name: "Bills", handle: "bills" });
  const { data, content } = await it.call(ctx, "fetch_app", { app: "bills" });
  expect(content).toContain("no Version yet");
  for (const [file, text] of Object.entries(APP)) put(data?.path ?? "", `source/${file}`, text);
  expect(codeOf(await it.call(ctx, "submit_app", { app: "bills", message: "It keeps bills" }))).toBe("done");
  expect(await it.versions()).toEqual([1]);
});

test("a build that fails keeps nothing, says where the files are, and is mended there", async () => {
  const { folder, submit } = await it.fetched();
  put(folder, "source/lib/extra.ts", 'export const extra: number = "one";\n');
  put(folder, "source/index.ts", `import "./lib/extra";\n${APP["index.ts"]}`);
  const failed = await submit();
  expect(codeOf(failed)).toBe("workspace_app.build_failed");
  expect(failed.content).toContain("lib/extra.ts");
  expect(failed.content).toContain(`${folder}/source`);
  expect(await it.versions()).toEqual([1]);
  put(folder, "source/lib/extra.ts", EXTRA);
  expect(codeOf(await submit())).toBe("done");
});

test("an edit made while the build ran stays, as one that isn't submitted", async () => {
  const { folder, submit, fetch } = await it.fetched();
  put(folder, "source/lib/extra.ts", EXTRA);
  let read_ = false;
  it.runner.before = (request) => {
    if (request.op !== "app.folder") return;
    if (request.action === "read" && request.paths[0]?.startsWith("source/")) read_ = true;
    else if (read_ && request.action === "write") put(folder, "source/lib/extra.ts", "export const extra = 4;\n");
  };
  expect(codeOf(await submit())).toBe("done");
  it.runner.before = undefined;
  expect((await fetch()).content).toContain("aren't submitted");
  expect(read(folder, "source/lib/extra.ts")).toBe("export const extra = 4;\n");
});

test("two agents on one computer have a folder each, and one finds its own after the app's handle changed", async () => {
  const [bia] = await it.f.db
    .insert(schema.agents)
    .values({ ...it.f.agent, id: Bun.randomUUIDv7(), handle: "bia", name: "Bia" })
    .returning();
  await it.f.db.insert(schema.agentScopes).values({ orgId: it.f.org.id, agentId: bia?.id ?? "", scope: "apps:build" });
  const { ctx, folder, submit } = await it.fetched();
  const hers = await it.call(await it.turn(bia?.id), "fetch_app", { app: "orders" });
  expect(codeOf(hers)).toBe("done");
  expect(hers.data?.path).not.toBe(folder);
  put(folder, "source/lib/extra.ts", EXTRA);
  expect(Object.keys(everything(hers.data?.path ?? ""))).not.toContain("source/lib/extra.ts");
  await it.call(ctx, "change_app", { app: "orders", handle: "sales" });
  expect(codeOf(await submit({ app: "sales" }))).toBe("done");
});

test("where there is no folder to have, it says so and what to do", async () => {
  const { ctx, app, folder, submit, fetch } = await it.fetched();
  renameSync(folder, `${folder}.gone`);
  expect(codeOf(await submit())).toBe("workspace_app.no_folder");
  it.runner.protocol = APP_FOLDER_PROTOCOL - 1;
  const old = await fetch();
  expect(codeOf(old)).toBe("workspace_app.old_computer");
  expect(old.content).toContain("Studio");
  it.runner = { protocol: APP_FOLDER_PROTOCOL, online: false };
  expect(codeOf(await fetch())).toBe("workspace_app.no_computer");
  it.runner.online = true;
  // A turn that has none of its own file tools.
  await it.f.db
    .update(schema.machines)
    .set({ access: { folders: [], tools: { claude: true, codex: false, commands: false } } })
    .where(eq(schema.machines.id, it.machine.id));
  expect(codeOf(await fetch())).toBe("workspace_app.no_file_tools");
  // An agent that is on no computer isn't offered it.
  const { bridge: _, ...chat } = ctx;
  expect(await it.listed(ctx)).toContain("fetch_app");
  expect(await it.listed(chat)).not.toContain("fetch_app");
  expect(await it.listed(chat)).toContain("change_app");
  expect((await it.call(ctx, "read_app", { app })).isError).toBeFalsy();
});

test("nothing of an app the operator holds comes to a computer or from it, nor for an agent that may not build", async () => {
  const { app, folder, submit, fetch } = await it.fetched();
  put(folder, "source/lib/extra.ts", EXTRA);
  const [{ id } = { id: "" }] = await it.f.db
    .select()
    .from(schema.workspaceApps)
    .where(eq(schema.workspaceApps.handle, app));
  const deps = { db: it.f.db };
  const hold = (held: boolean) => setAppHold(deps, it.f.org.id, id, { held, reason: null, notice: "silent" });
  await hold(true);
  expect([codeOf(await fetch({ set_aside: true })), codeOf(await submit())]).toEqual(
    Array(2).fill("workspace_app.held"),
  );
  await hold(false);
  await it.f.db.delete(schema.agentScopes).where(eq(schema.agentScopes.scope, "apps:build"));
  expect((await submit()).isError).toBe(true);
  expect(await it.versions()).toEqual([1]);
  expect(read(folder, "source/lib/extra.ts")).toBe(EXTRA);
});

test("a fetch that is cut off leaves nothing to submit by mistake, and is made again", async () => {
  const { ctx, app, folder, submit, fetch } = await it.fetched();
  await it.change(ctx, app, { "lib/extra.ts": EXTRA, "lib/other.ts": EXTRA }, 1);
  await fetch();
  // An older Version's files come in, and the computer goes away before it is done.
  let writes = 0;
  it.runner.before = (request) => {
    if (request.op === "app.folder" && request.action === "write" && ++writes > 2)
      throw new MachineRequestError("offline" as never, "The computer went away");
  };
  expect(codeOf(await fetch({ version: 1 }))).toBe("workspace_app.no_computer");
  it.runner.before = undefined;
  expect(Object.keys(everything(folder))).not.toContain("source/lib/extra.ts");
  expect(codeOf(await submit())).toBe("workspace_app.half_fetched");
  expect(codeOf(await fetch())).toBe("done");
  expect(read(folder, "source/lib/extra.ts")).toBe(EXTRA);
  expect(codeOf(await submit())).toBe("workspace_app.no_changes");
});

test("a Version kept though the computer went away is told so, and the folder catches up", async () => {
  const { folder, submit, fetch } = await it.fetched();
  put(folder, "source/lib/extra.ts", EXTRA);
  let wasRead = false;
  it.runner.before = (request) => {
    if (request.op !== "app.folder") return;
    if (request.action === "read" && request.paths[0]?.startsWith("source/")) wasRead = true;
    else if (wasRead) throw new MachineRequestError("offline" as never, "The computer went away");
  };
  const sent = await submit();
  expect(codeOf(sent)).toBe("done");
  expect(sent.content).toContain("call fetch_app before the next change");
  it.runner.before = undefined;
  expect(codeOf(await fetch())).toBe("done");
  put(folder, "source/lib/extra.ts", "export const extra = 5;\n");
  expect(codeOf(await submit())).toBe("done");
});
