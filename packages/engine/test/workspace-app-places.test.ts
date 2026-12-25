/**
 * What a Workspace app reads of the workspace (ADR 0409 §6), end to end on the fakes: an app's real code asks through its
 * Needs. What never reaches an app comes first, on every way to read.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type BlobStore, type BlobStoreResolver, CARD_META_KEYS } from "@agenteschat/adapters";
import { eq, schema, sql } from "@agenteschat/db";
import {
  createArtifact,
  indexSource,
  markThreadConfidential,
  openDm,
  openPersonAgentDm,
  setUserBlocked,
} from "../src/index";
import { executionsApp, executionsSandbox } from "./executions-app";
import { addMember } from "./fixtures";
import { message, type PlacesApp, page, placesApp } from "./places-app";

const sandbox = executionsSandbox();
afterAll(() => sandbox.close());

/** In all of what an app may never read, and in nothing else. */
const WORD = "kestrel";
/** Every list, everything that changed, a search, and each of `ids` by name on every method that takes one. */
const EVERYTHING = (ids: string[], since: object) => `
  const ids = ${JSON.stringify(ids)}, since = ${JSON.stringify(since)}, all = [];
  const whole = async (list, change, key) => {
    for (let after; after !== null; ) { const page = await list({ after, limit: 100 }); all.push(page[key]); after = page.next; }
    const changed = await change();
    all.push(changed.changed);
    // What became unreadable is named by its id alone.
    all.push({ gone: changed.gone.length });
  };
  const said = async (what) => { try { return await what(); } catch (error) { return { refused: error.code }; } };
  for (const need of ["room", "archive"]) {
    const it = ctx.needs[need];
    await whole(it.history, () => it.changes(since[need]), "messages");
    await whole(it.tasks.list, () => it.tasks.changes(since[need + "Tasks"]), "tasks");
  }
  for (const need of ["papers", "drive"]) await whole(ctx.needs[need].list, () => ctx.needs[need].changes(since[need]), "files");
  await whole(ctx.needs.handbook.list, () => ctx.needs.handbook.changes(since.handbook), "pages");
  all.push(await ctx.workspace.search("${WORD}"), await ctx.workspace.search("${WORD} plan", { limit: 30 }));
  const got = [];
  for (const id of ids) {
    for (const need of ["room", "archive", "papers", "drive"]) {
      got.push(await said(async () => new TextDecoder().decode(await (await ctx.needs[need].read(id)).bytes())));
      if (${"typeof ctx.files.write"} === "function") got.push(await said(() => ctx.needs[need].copy(id, "taken/" + need + "/" + id)));
    }
    got.push(await said(() => ctx.needs.handbook.read(id)));
    for (const kind of ["file", "page", "task"]) got.push(await ctx.workspace.canSee(ctx.me, { [kind]: id }));
  }
  return { all, got };`;
/** This moment, of every list. */
const SINCE = `
  const { room, archive, papers, drive, handbook } = ctx.needs;
  const at = async (list) => (await list({ limit: 1 })).since;
  return {
    room: await at(room.history), archive: await at(archive.history), papers: await at(papers.list), drive: await at(drive.list),
    handbook: await at(handbook.list), roomTasks: await at(room.tasks.list), archiveTasks: await at(archive.tasks.list),
  };`;

describe("what never reaches an app, whatever is approved", () => {
  let p: PlacesApp;
  beforeAll(async () => {
    p = await placesApp(sandbox);
  });
  afterAll(() => p.a.close());

  type Kind = Parameters<PlacesApp["index"]>[0];
  type Made = { id: string; kind?: Kind }[];
  const { insert } = { insert: <T>(rows: Promise<T[]>) => rows.then(([one]) => one as T) };
  const about = `the ${WORD} plan`;
  const inChannel = async (channelId: string, more: object = {}): Promise<Made> => {
    const root = await p.said({ channelId, body: about });
    const reply = await p.said({ channelId, body: `${about}, again`, threadId: root.id });
    const file = await p.file({ channelId, title: `${WORD}.txt`, share: "conversation", ...more });
    const task = await p.task({ channelId, title: about, description: about });
    return [
      ...[root, reply].map(({ id }) => ({ id, kind: "message" as const })),
      { id: file.id, kind: "file" },
      { id: task.id, kind: "issue" },
    ];
  };

  const never: Record<string, () => Promise<Made>> = {
    "a direct conversation of two people": async () => {
      const other = await p.person();
      const { id } = await openDm(p.f.db, p.f.owner.id, p.f.org.id, { userId: other.id });
      return inChannel(id);
    },
    "a person's own conversation with an agent": async () => {
      const { id } = (await openPersonAgentDm(p.f.db, p.f.org.id, p.f.owner.id, p.f.agent.id)) as { id: string };
      return inChannel(id);
    },
    "a routine's own room": async () =>
      inChannel((await p.channel({ kind: "channel", dmKey: "routine:one", visibility: "private" })).id),
    "the conversation about a task or a file": async () => [
      ...(await inChannel((await p.channel({ kind: "task" })).id)),
      ...(await inChannel((await p.channel({ kind: "file" })).id)),
    ],
    "a private channel nobody gave it": async () => inChannel((await p.channel({ visibility: "private" })).id),
    "a public channel nobody gave it, its messages and tasks": async () => {
      const { id } = await p.channel({});
      return (await inChannel(id, { inDrive: false })).filter(({ kind }) => kind !== "file");
    },
    "a confidential thread in a channel it reads": async () => {
      const made: Made = [];
      for (const channelId of [p.room, p.archive]) {
        const root = await p.said({ channelId, body: about });
        const reply = await p.said({ channelId, body: about, threadId: root.id });
        const file = await p.file({ channelId, threadId: root.id, title: `${WORD}.txt`, folderId: p.papers });
        await p.f.db.transaction((tx) => markThreadConfidential(tx, { orgId: p.f.org.id, channelId, rootId: root.id }));
        // As one that a run wrote there after the mark, not sealed yet.
        const late = await p.said({ channelId, body: about, threadId: root.id });
        made.push(...[root, reply, late].map(({ id }) => ({ id, kind: "message" as const })), {
          id: file.id,
          kind: "file",
        });
      }
      return made;
    },
    // What a person attaches says nothing of the thread: only the message holds it.
    "a file somebody attached in a confidential thread, before its mark or after": async () => {
      const made = [];
      for (const channelId of [p.room, p.archive]) {
        const upload = () => p.file({ channelId, title: `${WORD}.txt`, folderId: p.papers });
        const [first, second, third] = [await upload(), await upload(), await upload()];
        const on = (file: { id: string }) => ({ meta: { artifacts: [{ id: file.id }] } });
        const root = await p.said({ channelId, body: "Look", ...on(first) });
        await p.said({ channelId, body: "And this", threadId: root.id, ...on(second) });
        await p.f.db.transaction((tx) => markThreadConfidential(tx, { orgId: p.f.org.id, channelId, rootId: root.id }));
        await p.said({ channelId, body: "This too", threadId: root.id, ...on(third) });
        // On another message, shared with everyone or with the app by name, it is still that thread's.
        await p.said({ channelId, body: "Again", ...on(first) });
        await p.f.db
          .insert(schema.workspaceAppSharedFiles)
          .values({ orgId: p.f.org.id, appId: p.a.app.id, artifactId: second.id });
        await p.f.db
          .update(schema.artifacts)
          .set({ share: "everyone", channelId: null, threadId: null })
          .where(eq(schema.artifacts.id, third.id));
        made.push(first, second, third);
      }
      return made.map(({ id }) => ({ id, kind: "file" }));
    },
    "a deleted message": async () => {
      const { id } = await p.said({ channelId: p.room, body: about });
      await p.f.db.update(schema.messages).set({ deletedAt: new Date() }).where(eq(schema.messages.id, id));
      return [{ id, kind: "message" }];
    },
    "cards of approvals, questions, secrets and the like": async () => {
      const cards = [...CARD_META_KEYS, "secretRequestId", "deviceWait", "routineBrief", "notice"];
      const made = [];
      for (const card of cards)
        made.push(await p.said({ channelId: p.room, body: about, meta: { [card]: crypto.randomUUID() } }));
      return made.map(({ id }) => ({ id, kind: "message" }));
    },
    "an agent's memory, of a person or of the channel": async () => {
      const made = [];
      for (const [scopeType, scopeId] of [
        ["org", p.f.org.id],
        ["channel", p.room],
        ["person", p.f.owner.id],
      ])
        made.push(
          await insert(
            p.f.db
              .insert(schema.contextItems)
              .values({
                orgId: p.f.org.id,
                kind: "decision",
                scopeType,
                scopeId,
                title: about,
                content: about,
              } as never)
              .returning(),
          ),
        );
      return made.map(({ id }) => ({ id, kind: "context_item" }));
    },
    "the Vault, the audit log, a routine and an agent's instructions": async () => {
      const { id: orgId } = p.f.org;
      const login = await insert(
        p.f.db
          .insert(schema.vaultItems)
          .values({ orgId, kind: "login", title: about, ownerUserId: p.f.owner.id } as never)
          .returning(),
      );
      const entry = await insert(
        p.f.db
          .insert(schema.auditLog)
          .values({
            orgId,
            actorType: "person",
            actorId: p.f.owner.id,
            action: about,
            targetType: "x",
            details: { about },
          } as never)
          .returning(),
      );
      await p.f.db.update(schema.agents).set({ instructions: about }).where(eq(schema.agents.id, p.f.agent.id));
      return [{ id: login.id }, { id: String(entry.id) }, { id: p.f.agent.id }];
    },
    "a limited file, one in the trash, a vote and a file of another's folder": async () => {
      const mine = { title: `${WORD}.txt`, excerpt: about, folderId: p.papers };
      const theirs = await p.folder("Payroll");
      const made = [
        await p.file({ ...mine, share: "conversation" }),
        await p.file({ ...mine, share: "people", shareUserIds: [p.f.owner.id] }),
        await p.file({ ...mine, deletedAt: new Date() }),
        await p.file({ ...mine, inDrive: false }),
        await p.file({ ...mine, kind: "poll" }),
        await p.file({ ...mine, share: "conversation", folderId: theirs.id }),
      ];
      return made.map(({ id }) => ({ id, kind: "file" }));
    },
    "a limited page of the wiki and one in the trash": async () => {
      const made = [
        await p.page({ title: about, body: about, restricted: true }),
        await p.page({ title: about, body: about, deletedAt: new Date() }),
      ];
      return made.map(({ id }) => ({ id, kind: "wiki" }));
    },
    "a limited task of a channel it reads, and one of none": async () => {
      const made = [
        await p.task({ channelId: p.room, title: about, restricted: true, audienceUserIds: [p.f.owner.id] }),
        await p.task({ channelId: null, title: about }),
      ];
      return made.map(({ id }) => ({ id, kind: "issue" }));
    },
    "what was said before it was approved from now on": async () => {
      const createdAt = new Date(Date.now() - 86_400_000);
      const old = await p.file({ channelId: p.room, title: `${WORD}.txt`, share: "conversation", createdAt });
      const root = await p.said({
        ...{ channelId: p.room, body: about, createdAt },
        meta: { artifacts: [{ id: old.id }] },
      });
      const task = await p.task({ channelId: p.room, title: about, createdAt });
      // Edited since: that makes nothing of it new.
      await p.f.db
        .update(schema.messages)
        .set({ body: `${about}!`, editedAt: new Date() })
        .where(eq(schema.messages.id, root.id));
      await p.f.db.update(schema.issues).set({ status: "done" }).where(eq(schema.issues.id, task.id));
      return [
        { id: root.id, kind: "message" },
        { id: old.id, kind: "file" },
        { id: task.id, kind: "issue" },
      ];
    },
    "another workspace": async () => {
      const [org] = await p.f.db
        .insert(schema.organizations)
        .values({ name: "Other", slug: `other-${Date.now()}` } as never)
        .returning();
      const orgId = org?.id as string;
      const page = await p.page({ orgId, title: about, body: about });
      const file = await p.file({ title: `${WORD}.txt` });
      await p.f.db.update(schema.artifacts).set({ orgId }).where(eq(schema.artifacts.id, file.id));
      return [
        { id: page.id, kind: "wiki" },
        { id: file.id, kind: "file" },
      ];
    },
    "a file of a direct conversation, named on a message of a channel it reads": async () => {
      const other = await p.person();
      const { id } = await openDm(p.f.db, p.f.owner.id, p.f.org.id, { userId: other.id });
      const file = await p.file({ channelId: id, title: `${WORD}.txt`, share: "conversation" });
      await p.said({ channelId: p.room, body: "Look at this", meta: { artifacts: [{ id: file.id }] } });
      return [{ id: file.id, kind: "file" }];
    },
  };

  test.each(Object.keys(never))("%s", async (name) => {
    p.freshMinute();
    const since = await p.look(SINCE);
    const made = await (never[name] as () => Promise<Made>)();
    for (const { id, kind } of made) if (kind) await p.index(kind, id);
    // An index that hasn't heard of the change yet holds the words still.
    for (const { id, kind } of made)
      if (kind)
        await p.f.db.execute(sql`insert into search_documents (org_id, kind, source_id, channel_ids, title, body, source_created_at)
          values (${p.f.org.id}, ${kind}, ${id}, ${`{${p.room}}`}::uuid[], ${about}, ${about}, now()) on conflict do nothing`);
    const code = `ctx.me = ${JSON.stringify(p.f.owner.id)}; ${EVERYTHING(
      made.map(({ id }) => id),
      since,
    )}`;
    const heard = await p.act(code.replace("ctx.me = ", "const me = ").replaceAll("ctx.me", "me"));
    expect(JSON.stringify(heard)).not.toContain(WORD);
    // By its id, nothing of it is there, on any method, nor whether somebody sees it.
    for (const one of heard.got) expect([{ refused: "ENOENT" }, null, false]).toContainEqual(one);
    expect(heard.got.length).toBe(made.length * 12);
  });

  test("a file of a thread that was confidential before a server knew of apps, and of what a run reported outside it", async () => {
    p.freshMinute();
    const { db, org, agent } = p.f;
    const attached = async (more: Partial<typeof schema.messages.$inferInsert>) => {
      const file = await p.file({ title: `${WORD}.txt`, folderId: p.papers });
      const message = await p.said({ ...more, body: "Look", meta: { ...more.meta, artifacts: [{ id: file.id }] } });
      return { file, message };
    };
    const { file, message: root } = await attached({ channelId: p.room });
    await db.transaction((tx) => markThreadConfidential(tx, { orgId: org.id, channelId: p.room, rootId: root.id }));
    const run = await insert(
      db
        .insert(schema.agentRuns)
        .values({
          orgId: org.id,
          agentId: agent.id,
          channelId: p.room,
          threadRootId: root.id,
          triggerMessageId: root.id,
          trigger: "mention",
          hop: 0,
        } as never)
        .returning(),
    );
    const report = await attached({
      ...{ channelId: p.archive, authorType: "agent", authorUserId: null, authorAgentId: agent.id, agentRunId: run.id },
      meta: { confidential: true },
    });
    await db.delete(schema.workspaceAppSealedFiles);
    const names = () => p.look("return (await ctx.needs.papers.list()).files.map(({ id }) => id)");
    expect(await names()).toEqual(expect.arrayContaining([file.id, report.file.id]));
    // What the migration does with the threads it finds.
    const folder = join(import.meta.dir, "../../db/migrations");
    const files = readdirSync(folder).filter((name) => name.endsWith("_workspace_apps.sql"));
    const fill = readFileSync(join(folder, files[0] as string), "utf8")
      .split("--> statement-breakpoint")
      .filter((one) => /^(\s*--.*\n)*\s*select workspace_app_seal_/i.test(one));
    expect(fill).toHaveLength(2);
    for (const one of fill) await db.execute(sql.raw(one));
    expect(JSON.stringify(await names())).not.toMatch(`${file.id}|${report.file.id}`);
  });

  test("another app's files and tables", async () => {
    p.freshMinute();
    // The only way to a file of an app is its own `ctx.files`: no Need takes the id of one.
    await p.act(`await ctx.files.write("mine.txt", "${WORD}")`);
    const [kept] = await p.f.db.select().from(schema.workspaceAppStoredFiles);
    const heard = await p.heard(`return ctx.needs.drive.read(${JSON.stringify(kept?.id)})`);
    expect(heard.code).toBe("ENOENT");
  });
});

describe("what it reads of what it was given", () => {
  let p: PlacesApp;
  beforeAll(async () => {
    p = await placesApp(sandbox);
  });
  afterAll(() => p.a.close());
  beforeEach(() => p.freshMinute());
  const update = (id: string, set: Partial<typeof schema.messages.$inferInsert>) =>
    p.f.db.update(schema.messages).set(set).where(eq(schema.messages.id, id));

  test("a channel's history, thread replies among it, a page at a time with none twice nor missed", async () => {
    const at = new Date();
    // All at one moment, as an import writes them.
    const root = await p.said({ channelId: p.room, body: "root", createdAt: at });
    for (let i = 1; i < 7; i++)
      await p.said({ channelId: p.room, body: `m${i}`, createdAt: at, threadId: i % 2 ? root.id : null });
    const pages = await p.look(`
      const pages = [];
      for (let after; after !== null; ) {
        const page = await ctx.needs.room.history({ after, limit: 3 });
        pages.push(page); after = page.next;
      }
      return pages;`);
    expect(pages.map(({ messages }: { messages: unknown[] }) => messages.length)).toEqual([3, 3, 1]);
    const all = pages.flatMap(({ messages }: { messages: { text: string }[] }) => messages);
    expect(all.map(({ text }: { text: string }) => text).sort()).toEqual(["m1", "m2", "m3", "m4", "m5", "m6", "root"]);
    expect(new Set(pages.map(({ since }: { since: string }) => since)).size).toBe(1);
    expect(all.find(({ text }: { text: string }) => text === "m1")).toEqual({
      ...{ id: expect.any(String), thread: root.id, text: "m1", at: at.toISOString(), editedAt: null, files: [] },
      author: { type: "person", id: p.f.owner.id, name: "ana" },
    });
  });

  test("at most 100 messages a read", async () => {
    expect((await p.heard("return ctx.needs.room.history({ limit: 101 })")).message).toContain("limit");
    await p.f.db.insert(schema.messages).values(
      Array.from({ length: 101 }, (_, i) => ({
        ...{ orgId: p.f.org.id, channelId: p.archive, authorType: "agent" as const, authorAgentId: p.f.agent.id },
        body: `line ${i}`,
      })),
    );
    const { count, next } = await p.look(
      "const { messages, next } = await ctx.needs.archive.history(); return { count: messages.length, next: next !== null }",
    );
    expect({ count, next }).toEqual({ count: 100, next: true });
  });

  test("with its history, what was said before it was approved", async () => {
    const createdAt = new Date(Date.now() - 400 * 86_400_000);
    await p.said({ channelId: p.archive, body: "long ago", createdAt });
    const found = await p.look(`
      for (let after; after !== null; ) {
        const { messages, next } = await ctx.needs.archive.history({ after });
        if (messages.some(({ text }) => text === "long ago")) return true;
        after = next;
      }
      return false;`);
    expect(found).toBe(true);
  });

  test("a voice message is its words, and the files of a message are read and copied without passing through the app", async () => {
    const bytes = crypto.getRandomValues(new Uint8Array(70_000));
    const file = await p.file({
      channelId: p.room,
      title: "photo.png",
      share: "conversation",
      bytes,
      type: "image/png",
    });
    await p.said({
      channelId: p.room,
      body: "the words that were heard",
      meta: { voice: { clipId: crypto.randomUUID() }, artifacts: [{ id: file.id, title: "photo.png" }] },
    });
    const heard = await p.act(`
      const [{ text, files: [file] }] = (await ctx.needs.room.history({ limit: 1 })).messages;
      const read = await (await ctx.needs.room.read(file.id)).bytes();
      const copy = await ctx.needs.room.copy(file.id, "kept/photo.png");
      const kept = await (await ctx.files.read("kept/photo.png")).bytes();
      return { text, file, copy, same: read.length === kept.length && read.every((one, i) => one === kept[i]), size: kept.length };`);
    expect(heard).toMatchObject({
      text: "the words that were heard",
      file: { id: file.id, name: "photo.png", type: "image/png", size: 70_000, version: 1 },
      copy: { path: "kept/photo.png", size: 70_000 },
      ...{ same: true, size: 70_000 },
    });
    // Nothing is written by what only reads.
    expect(await p.heard(`return ctx.needs.room.copy("${file.id}", "again.png")`, p.look)).toMatchObject({
      code: "read_only",
    });
    // A message that names no file of its own gives none.
    const alone = await p.file({ channelId: p.room, share: "conversation" });
    expect((await p.heard(`return ctx.needs.room.read("${alone.id}")`)).code).toBe("ENOENT");
  });

  test("a message that somebody forwarded, quoted under their own words or alone", async () => {
    const passed = (body: string) => ({
      forwarded: {
        ...{ messageId: crypto.randomUUID(), author: { type: "person", id: null }, authorName: "Rui" },
        ...{ body, createdAt: new Date().toISOString() },
      },
    });
    await p.said({ channelId: p.room, body: "Look at this", meta: passed("The boiler is out\nagain") });
    await p.said({ channelId: p.room, body: "", meta: passed("Call the plumber") });
    const { messages } = await p.look("return ctx.needs.room.history()");
    expect(messages.slice(0, 2).map(({ text }: { text: string }) => text)).toEqual([
      "> **Rui:** Call the plumber",
      "Look at this\n\n> **Rui:** The boiler is out\n> again",
    ]);
  });

  test("a folder with the ones in it, each where it is, and nothing beside it", async () => {
    const deep = await p.folder("2026", p.papers);
    const other = await p.folder("Other");
    await p.file({ folderId: p.papers, title: "top.pdf" });
    await p.file({ folderId: deep.id, title: "deep.pdf" });
    const beside = await p.file({ folderId: other.id, title: "beside.pdf" });
    const { files } = await p.look("return ctx.needs.papers.list()");
    expect(files.map(({ name, folder }: Record<string, string>) => [folder, name])).toEqual([
      ["", "top.pdf"],
      ["2026", "deep.pdf"],
    ]);
    expect((await p.heard(`return ctx.needs.papers.read("${beside.id}")`)).code).toBe("ENOENT");
    const all = await p.look("return ctx.needs.drive.list()");
    expect(all.files.map(({ folder }: { folder: string }) => folder)).toEqual(["Invoices", "Invoices/2026", "Other"]);
  });

  test("a document of the workspace is read as Markdown", async () => {
    const doc = await createArtifact(p.f.artifactDeps, { type: "person", userId: p.f.owner.id }, p.f.org.id, {
      title: "Plan",
      content: { kind: "document", format: "markdown", markdown: "# Plan\n\nShip it." },
    });
    const heard = await p.look(`
      const file = (await ctx.needs.drive.list()).files.find(({ id }) => id === "${doc.id}");
      return { type: file.type, size: file.size, text: await (await ctx.needs.drive.read(file.id)).text() };`);
    expect(heard).toEqual({ type: "text/markdown", size: null, text: expect.stringContaining("Ship it.") });
  });

  test("the wiki's pages and a channel's tasks", async () => {
    const page = await p.page({ title: "Refunds", body: "Within 14 days", folder: "Support", tags: ["money"] });
    const task = await p.task({ channelId: p.room, title: "Call back", dueDate: "2026-12-30", labels: ["urgent"] });
    await p.f.db
      .insert(schema.issueAssignees)
      .values({ orgId: p.f.org.id, issueId: task.id, assigneeType: "agent", assigneeId: p.f.agent.id } as never);
    const heard = await p.look(`return {
      page: await ctx.needs.handbook.read("${page.id}"),
      pages: (await ctx.needs.handbook.list()).pages,
      tasks: (await ctx.needs.room.tasks.list()).tasks,
    }`);
    const { text, ...listed } = heard.page;
    expect(heard.page).toMatchObject({ title: "Refunds", folder: "Support", tags: ["money"], version: 1 });
    expect(text).toBe("Within 14 days");
    expect(heard.pages).toEqual([listed]);
    expect(heard.tasks).toMatchObject([
      {
        ...{ title: "Call back", status: "todo", due: "2026-12-30", labels: ["urgent"] },
        assignees: [{ type: "agent", id: p.f.agent.id, name: p.f.agent.name }],
      },
    ]);
  });

  test("a search finds what is in its places and says which, and an edit is found by its new words alone", async () => {
    const message = await p.said({ channelId: p.room, body: "The walrus invoice is late" });
    const elsewhere = await p.said({ channelId: (await p.channel({})).id, body: "Another walrus" });
    const page = await p.page({ title: "Walrus care", body: "Feed the walrus" });
    const task = await p.task({ channelId: p.archive, title: "Wash the walrus" });
    const file = await p.file({ folderId: p.papers, title: "walrus.pdf" });
    await p.index("message", message.id);
    await p.index("message", elsewhere.id);
    await p.index("wiki", page.id);
    await p.index("issue", task.id);
    await p.index("file", file.id);
    const found = await p.look('return ctx.workspace.search("walrus")');
    expect(found.map(({ need, kind, id }: Record<string, string>) => [need, kind, id]).sort()).toEqual(
      [
        ["room", "message", message.id],
        ["handbook", "page", page.id],
        ["archive", "task", task.id],
        // In both of its places, it is found through the first.
        ["drive", "file", file.id],
      ].sort(),
    );
    // The index hears of an edit a moment later: what it finds by the old words is told as it is now.
    await update(message.id, { body: "The seal invoice is late" });
    const old = await p.look('return ctx.workspace.search("walrus invoice")');
    expect(JSON.stringify(old)).not.toContain("walrus invoice");
  });

  test("who it is open to, and who sees what themselves", async () => {
    const [inside, outside] = [await p.person(), await p.person()];
    await p.f.db
      .insert(schema.workspaceAppAudience)
      .values({ orgId: p.f.org.id, appId: p.a.app.id, userId: inside.id, level: "use" });
    const people = await p.look("return ctx.workspace.people()");
    expect(people.map(({ id }: { id: string }) => id).sort()).toEqual([p.f.owner.id, inside.id].sort());
    expect(Object.keys(people[0]).sort()).toEqual(["handle", "id", "name", "picture"]);
    const file = await p.file({ channelId: p.room, share: "conversation" });
    await p.said({ channelId: p.room, body: "here", meta: { artifacts: [{ id: file.id }] } });
    const sees = (person: string, thing: object) =>
      p.look(`return ctx.workspace.canSee(${JSON.stringify(person)}, ${JSON.stringify(thing)})`);
    expect(await sees(outside.id, { need: "room" })).toBe(true);
    expect(await sees(outside.id, { file: file.id })).toBe(true);
    expect(await sees("nobody", { need: "room" })).toBe(false);
    // A private one is seen by its members and by administrators, as in the workspace itself.
    const admin = await addMember(p.f.db, p.f.org.id, "admin");
    const its = { visibility: "private" as const };
    await p.f.db.update(schema.channels).set(its).where(eq(schema.channels.id, p.archive));
    await p.f.db
      .update(schema.workspaceAppBoundPlaces)
      .set({ asPrivate: true, stopped: null })
      .where(eq(schema.workspaceAppBoundPlaces.channelId, p.archive));
    expect(await sees(outside.id, { need: "archive" })).toBe(false);
    expect(await sees(admin.id, { need: "archive" })).toBe(true);
    // Whoever is blocked is in no audience, and nobody who sees anything, until they are let back (ADR 0414 §5).
    const block = (blocked: boolean) => setUserBlocked({ db: p.f.db }, inside.id, { blocked, reason: null });
    await block(true);
    expect((await p.look("return ctx.workspace.people()")).map(({ id }: { id: string }) => id)).toEqual([p.f.owner.id]);
    expect(await sees(inside.id, { need: "room" })).toBe(false);
    await block(false);
    expect(await sees(inside.id, { need: "room" })).toBe(true);
  });

  test("a Need the app doesn't have, and one that was taken back", async () => {
    await p.f.db.delete(schema.workspaceAppBoundPlaces).where(eq(schema.workspaceAppBoundPlaces.need, "handbook"));
    expect(await p.heard("return ctx.needs.handbook.list()")).toMatchObject({ code: "not_bound", what: "handbook" });
  });
});

describe("what changed since a moment", () => {
  let p: PlacesApp;
  beforeAll(async () => {
    p = await placesApp(sandbox);
  });
  afterAll(() => p.a.close());
  beforeEach(() => p.freshMinute());
  const now = (list: string) => p.look(`return (await ctx.needs.${list}({ limit: 1 })).since`);
  const changes = (place: string, since: string) =>
    p.look(`return ctx.needs.${place}.changes(${JSON.stringify(since)})`);
  const { messages, artifacts, issues, wikiPages, channels } = schema;
  const edit = (id: string, set: Partial<typeof messages.$inferInsert>) =>
    p.f.db.update(messages).set(set).where(eq(messages.id, id));
  const move = (id: string, set: Partial<typeof artifacts.$inferInsert>) =>
    p.f.db.update(artifacts).set(set).where(eq(artifacts.id, id));

  test("of a channel: what is new, what was edited and the ids of what is gone, each once", async () => {
    const [edited, gone, seen] = [
      await p.said({ channelId: p.room, body: "one" }),
      await p.said({ channelId: p.room, body: "two" }),
      await p.said({ channelId: p.room, body: "three" }),
    ];
    const since = await now("room.history");
    await edit(edited.id, { body: "one!", editedAt: new Date() });
    await edit(edited.id, { body: "one!!", editedAt: new Date() });
    await edit(gone.id, { deletedAt: new Date(), body: "" });
    // What an app is told nothing of: a reaction, or who read it.
    await edit(seen.id, { meta: { reactionsSeen: true } });
    const reply = await p.said({ channelId: p.room, body: "four", threadId: edited.id });
    const heard = await changes("room", since);
    expect(heard).toMatchObject({ startOver: false, gone: [gone.id], more: false });
    expect(heard.changed.map(({ id, text }: Record<string, string>) => [id, text])).toEqual([
      [edited.id, "one!!"],
      [reply.id, "four"],
    ]);
    const after = await changes("room", heard.since);
    expect(after).toMatchObject({ startOver: false, changed: [], gone: [], more: false });
  });

  test("a message from before it was given is told of neither as it is edited nor as it is deleted", async () => {
    const old = await p.said({ channelId: p.room, body: "before", createdAt: new Date(Date.now() - 86_400_000) });
    const since = await now("room.history");
    await edit(old.id, { body: "before!", editedAt: new Date() });
    await edit(old.id, { deletedAt: new Date() });
    expect(await changes("room", since)).toMatchObject({ changed: [], gone: [] });
  });

  test("a thread that becomes confidential leaves the app's list", async () => {
    const root = await p.said({ channelId: p.room, body: "a figure" });
    const reply = await p.said({ channelId: p.room, body: "another", threadId: root.id });
    const since = await now("room.history");
    await p.f.db.transaction((tx) =>
      markThreadConfidential(tx, { orgId: p.f.org.id, channelId: p.room, rootId: root.id }),
    );
    const { changed, gone } = await changes("room", since);
    expect({ changed, gone: gone.sort() }).toEqual({ changed: [], gone: [root.id, reply.id].sort() });
  });

  test("so do the files on its messages, and another message that holds one is told of again", async () => {
    const file = await p.file({ channelId: p.room, folderId: p.papers });
    const on = { meta: { artifacts: [{ id: file.id }] } };
    const root = await p.said({ channelId: p.room, body: "a figure", ...on });
    const other = await p.said({ channelId: p.room, body: "as I said", ...on });
    const [room, papers] = [await now("room.history"), await now("papers.list")];
    await p.f.db.transaction((tx) =>
      markThreadConfidential(tx, { orgId: p.f.org.id, channelId: p.room, rootId: root.id }),
    );
    expect(await changes("papers", papers)).toMatchObject({ changed: [], gone: [file.id] });
    expect(await changes("room", room)).toMatchObject({ changed: [{ id: other.id, files: [] }], gone: [root.id] });
  });

  test("a message is told of again once the channel its file lives in turns private", async () => {
    const lives = await p.channel({});
    const file = await p.file({ channelId: lives.id, share: "conversation" });
    const message = await p.said({ channelId: p.room, body: "see", meta: { artifacts: [{ id: file.id }] } });
    const since = await now("room.history");
    await p.f.db.update(channels).set({ visibility: "private" }).where(eq(channels.id, lives.id));
    expect((await changes("room", since)).changed).toMatchObject([{ id: message.id, files: [] }]);
  });

  test("a message is told of again once a file of it is another, or gone", async () => {
    const file = await p.file({ channelId: p.room, share: "conversation" });
    const message = await p.said({ channelId: p.room, body: "see", meta: { artifacts: [{ id: file.id }] } });
    const since = await now("room.history");
    await move(file.id, { deletedAt: new Date() });
    expect((await changes("room", since)).changed).toMatchObject([{ id: message.id, files: [] }]);
  });

  test("of a folder: what came, what has another name, and what was moved out, deleted or closed to others", async () => {
    const inner = await p.folder("Inner", p.papers);
    const away = await p.folder("Away");
    const file = (title: string, folderId = p.papers) => p.file({ title, folderId });
    const [named, moved, binned, closed, along, stays] = [
      await file("named"),
      await file("moved"),
      await file("binned"),
      await file("closed"),
      await file("along", inner.id),
      await file("stays"),
    ];
    const since = await now("papers.list");
    const added = await file("added");
    await move(named.id, { title: "renamed" });
    await move(moved.id, { folderId: away.id });
    await move(binned.id, { deletedAt: new Date() });
    await move(closed.id, { share: "people" });
    // A folder takes what is in it along.
    await p.f.db.update(schema.driveFolders).set({ parentId: away.id }).where(eq(schema.driveFolders.id, inner.id));
    const heard = await changes("papers", since);
    expect(heard.changed.map(({ name }: { name: string }) => name).sort()).toEqual(["added", "renamed"]);
    expect(heard.gone.sort()).toEqual([moved.id, binned.id, closed.id, along.id].sort());
    expect([added, stays].map(({ id }) => heard.gone.includes(id))).toEqual([false, false]);
    // And back, under another name: each is where it is now.
    await p.f.db
      .update(schema.driveFolders)
      .set({ parentId: p.papers, name: "Back" })
      .where(eq(schema.driveFolders.id, inner.id));
    expect((await changes("papers", heard.since)).changed).toMatchObject([{ id: along.id, folder: "Back" }]);
    await p.f.db.delete(schema.driveFolders).where(eq(schema.driveFolders.id, inner.id));
    expect(await changes("papers", heard.since)).toMatchObject({ changed: [], gone: [along.id] });
  });

  test("of the wiki and of tasks", async () => {
    const [page, limited] = [await p.page({ title: "A" }), await p.page({ title: "B" })];
    const [task, away] = [await p.task({ channelId: p.room }), await p.task({ channelId: p.room })];
    const [pages, tasks] = [await now("handbook.list"), await now("room.tasks.list")];
    const db = p.f.db;
    await db.update(wikiPages).set({ body: "New words", version: 2 }).where(eq(wikiPages.id, page.id));
    await db.update(wikiPages).set({ restricted: true }).where(eq(wikiPages.id, limited.id));
    await db.update(issues).set({ status: "done" }).where(eq(issues.id, task.id));
    await db.update(issues).set({ channelId: p.archive }).where(eq(issues.id, away.id));
    expect(await changes("handbook", pages)).toMatchObject({
      changed: [{ id: page.id, version: 2 }],
      gone: [limited.id],
    });
    expect(await changes("room.tasks", tasks)).toMatchObject({
      changed: [{ id: task.id, status: "done" }],
      gone: [away.id],
    });
  });

  test("a great many at one moment come a page at a time, none twice", async () => {
    const since = await now("room.history");
    const rows = Array.from({ length: 230 }, (_, i) => ({
      ...{ orgId: p.f.org.id, channelId: p.room, authorType: "person" as const, authorUserId: p.f.owner.id },
      body: `n${i}`,
    }));
    await p.f.db.insert(messages).values(rows);
    const told = await p.look(`
      const told = [];
      for (let since = ${JSON.stringify(since)}, more = true; more; ) {
        const heard = await ctx.needs.room.changes(since);
        told.push(heard.changed.map(({ text }) => text)); ({ since, more } = heard);
      }
      return told;`);
    expect(told.map(({ length }: string[]) => length)).toEqual([100, 100, 30]);
    expect(new Set(told.flat()).size).toBe(230);
  });

  test("what an app was given anew, or can't be told any more, it reads from the start", async () => {
    const since = await now("handbook.list");
    const { workspaceAppBoundPlaces: places } = schema;
    // Another list's, and one that was made up.
    expect((await p.heard(`return ctx.needs.room.changes(${JSON.stringify(since)})`)).message).toContain(
      "another list",
    );
    expect((await p.heard('return ctx.needs.room.changes("yesterday")')).message).toContain("since is what");
    const [old] = await p.f.db.delete(places).where(eq(places.need, "handbook")).returning();
    await p.f.db
      .insert(places)
      .values({ ...(old as NonNullable<typeof old>), id: crypto.randomUUID(), settledXact: null });
    expect(await changes("handbook", since)).toEqual({ startOver: true });
  });

  test("a channel that turns private, or is archived, gives nothing from then on", async () => {
    const since = await now("room.history");
    await p.f.db.update(channels).set({ visibility: "private" }).where(eq(channels.id, p.room));
    for (const code of [`room.changes(${JSON.stringify(since)})`, "room.history()", "room.tasks.list()"])
      expect(await p.heard(`return ctx.needs.${code}`)).toMatchObject({
        code: "not_bound",
        what: "room",
        reason: "private",
      });
    await p.f.db.update(channels).set({ archivedAt: new Date() }).where(eq(channels.id, p.archive));
    expect(await p.heard("return ctx.needs.archive.history()")).toMatchObject({ code: "not_bound", reason: "gone" });
    // Open to all again, it stays stopped until a person says so.
    await p.f.db.update(channels).set({ visibility: "public" }).where(eq(channels.id, p.room));
    expect(await p.heard("return ctx.needs.room.history()")).toMatchObject({ reason: "private" });
  });
});

describe("how much it reads", () => {
  let p: PlacesApp;
  beforeAll(async () => {
    p = await placesApp(sandbox);
  });
  afterAll(() => p.a.close());
  beforeEach(() => p.freshMinute());
  const { workspaceAppReadDays: days } = schema;

  test("600 a minute and 50,000 a day, each counted by its place", async () => {
    await p.look("await ctx.needs.handbook.list(); await ctx.needs.handbook.list(); await ctx.workspace.search('x')");
    const counted = await p.f.db.select().from(days);
    expect(counted.map(({ need, reads }) => [need, reads]).sort()).toEqual([
      ["", 1],
      ["handbook", 2],
    ]);
    await p.f.db.update(days).set({ reads: 49_998 }).where(eq(days.need, "handbook"));
    expect(await p.heard("await ctx.needs.room.history(); return 1")).toMatchObject({ gave: 1 });
    expect(await p.heard("return ctx.needs.room.history()")).toMatchObject({
      code: "rate_limited",
      what: "reads_a_day",
    });
    await p.f.db.delete(days);
    p.freshMinute();
    const last = await p.look(`
      let count = 0;
      try { for (;;) { await ctx.needs.handbook.read("none"); count++; } } catch (error) { return { count, code: error.code }; }`);
    expect(last).toEqual({ count: 600, code: "rate_limited" });
  });

  test("a file it reads ends once its place is taken back", async () => {
    const file = await p.file({ folderId: p.papers, bytes: new Uint8Array(40 * 2 ** 20) });
    // Its store is slow, so that the app is still reading as somebody takes the place back.
    const { blobs } = p.a.deps.places as { blobs: BlobStoreResolver };
    const forConfig: typeof blobs.forConfig = async (...of) =>
      new Proxy(await blobs.forConfig(...of), {
        get: (store, key: keyof BlobStore) =>
          key === "get"
            ? async (at: string) => {
                await Bun.sleep(500);
                return store.get(at);
              }
            : store[key],
      });
    Object.assign(p.a.deps.places as object, { blobs: { ...blobs, forConfig } });
    const reading = p.heard(`return (await (await ctx.needs.papers.read("${file.id}")).bytes()).length`);
    await Bun.sleep(600);
    await p.f.db.delete(schema.workspaceAppBoundPlaces).where(eq(schema.workspaceAppBoundPlaces.need, "papers"));
    const { gave, message } = await reading;
    expect(gave).toBeUndefined();
    expect(message).toBe("terminated");
    Object.assign(p.a.deps.places as object, { blobs });
  });

  test("a Step that is tried again copies a file once", async () => {
    const file = await p.file({ share: "everyone", bytes: new Uint8Array(1000) });
    const id = await p.a.start(
      "steps",
      `
      const copy = await ctx.needs.drive.copy("${file.id}", "once.bin");
      if (!(await ctx.files.list("")).files.some(({ path }) => path === "tried")) { await ctx.files.write("tried", "x"); throw new Error("again"); }
      return copy.size;`,
    );
    await p.a.settle();
    p.a.later(5_000);
    await p.a.settle();
    expect(await p.a.row(id)).toMatchObject({ state: "done", result: 1000 });
    expect(await p.f.db.$count(schema.workspaceAppStoredFiles)).toBe(2);
    const [read] = await p.f.db.select().from(days).where(eq(days.need, "drive"));
    expect(read?.reads).toBe(1);
  });
});

test("the Building guide's own example keeps what is written in its channel, and lets go of what is deleted", async () => {
  const guide = await Bun.file(new URL("../../app/skills/places.md", import.meta.url)).text();
  const [, index = ""] = /```ts\n([\s\S]*?)```/.exec(guide) ?? [];
  const [, tables = ""] = /```sql\n([\s\S]*?)```/.exec(guide) ?? [];
  const a = await executionsApp(
    sandbox,
    { "index.ts": index, "migrations/0001_requests.sql": tables },
    undefined,
    (f) => f.artifactDeps.blobs,
    (f, pieces) =>
      pieces.map(({ id }) => ({ id, ...(id === "place:room" ? { place: { channel: f.general.id } } : {}) })),
  );
  const kept = async () => {
    await a.call("refresh", {});
    return a.call("requests", {});
  };
  await message(a.f, { body: "From before", createdAt: new Date(Date.now() - 60_000) });
  const first = await message(a.f, { body: "Two boxes" });
  expect(await kept()).toEqual(["Two boxes"]);
  await message(a.f, { body: "And a ribbon" });
  await a.f.db.update(schema.messages).set({ deletedAt: new Date() }).where(eq(schema.messages.id, first.id));
  expect(await kept()).toEqual(["And a ribbon"]);
  const handled = await page(a.f, { title: "Boxes", body: "Boxes leave on Fridays" });
  await indexSource(
    { db: a.f.db, search: a.f.search, gateway: a.f.gateway },
    { orgId: a.f.org.id, kind: "wiki", sourceId: handled.id },
  );
  expect(await a.call("how", { words: "boxes" })).toMatchObject([{ title: "Boxes" }]);
  await a.close();
});
