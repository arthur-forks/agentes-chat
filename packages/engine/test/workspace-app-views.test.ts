/**
 * A Lent view (ADR 0409 §7, §8): what an app reads in a person's name, what it never does, how long it may, and what that
 * person alone reads of it. End to end on the fakes.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { APP_REACH_LOOK_MS } from "@agenteschat/adapters";
import { eq, schema } from "@agenteschat/db";
import {
  changeAppAccess,
  markThreadConfidential,
  openDm,
  openPersonAgentDm,
  removeMember,
  takeBackView,
} from "../src/index";
import { executionsSandbox } from "./executions-app";
import { makeAdmin } from "./fixtures";
import { AWAY, IN_USE, VIEW_OF, type ViewsApp, viewsApp } from "./views-app";

const sandbox = executionsSandbox();
afterAll(() => sandbox.close());

const WORD = "kestrel";
/** Everything there is to read through a view, and each of `ids` by name on every method that takes one. */
const EVERYTHING = (person: string, ids: string[]) => `
  const view = ${VIEW_OF(person)}, all = [], ids = ${JSON.stringify(ids)};
  const whole = async (list, key) => {
    for (let after; after !== null; ) { const page = await list({ after, limit: 100 }); all.push(...page[key]); after = page.next; }
  };
  const said = async (what) => { try { return await what(); } catch (error) { return { refused: error.code }; } };
  await whole(view.channels.list, "channels");
  for (const { id } of [...all]) await whole((asked) => view.channels.history(id, asked), "messages");
  await whole(view.files.list, "files");
  await whole(view.pages.list, "pages");
  await whole(view.tasks.list, "tasks");
  all.push(await view.search("${WORD}"), await view.search("${WORD} plan", { limit: 30 }));
  const got = [];
  for (const id of ids) {
    got.push(await said(async () => (await view.files.read(id)).text()));
    got.push(await said(() => view.files.copy(id, "taken/" + id)));
    got.push(await said(() => view.files.show(id)));
    got.push(await said(() => view.pages.read(id)));
    got.push(await said(() => view.channels.history(id)));
  }
  return { all, got };`;

describe("what never reaches an app in a person's name", () => {
  let p: ViewsApp;
  beforeAll(async () => {
    p = await viewsApp(sandbox);
    // One who holds every key there is, the workspace's own owner included.
    await makeAdmin(p.f.db, p.f.org.id, p.bia);
    for (const who of [p.bia, p.f.owner.id]) await p.lend(who, AWAY);
  });
  afterAll(() => p.a.close());

  const about = `the ${WORD} plan`;
  type Made = { id: string; kind?: "message" | "file" | "issue" | "wiki_page" }[];
  /** A message, an answer, a file and a task of a channel. */
  const inChannel = async (channelId: string): Promise<Made> => {
    const root = await p.said({ channelId, body: about });
    const reply = await p.said({ channelId, body: `${about}, again`, threadId: root.id });
    const file = await p.file({ channelId, title: `${WORD}.txt`, share: "conversation" });
    const task = await p.task({ channelId, title: about, description: about });
    return [{ id: channelId }, { id: root.id }, { id: reply.id }, { id: file.id }, { id: task.id }];
  };
  const never: Record<string, () => Promise<Made>> = {
    "a direct conversation they are in": async () => {
      const { id } = await openDm(p.f.db, p.bia, p.f.org.id, { userId: p.f.owner.id });
      return inChannel(id);
    },
    "their own conversation with an agent": async () => {
      const made: Made = [];
      for (const who of [p.bia, p.f.owner.id]) {
        const { id } = (await openPersonAgentDm(p.f.db, p.f.org.id, who, p.f.agent.id)) as { id: string };
        made.push(...(await inChannel(id)));
      }
      return made;
    },
    "a file in the conversation about a task or a file of a direct conversation": async () => {
      const { id: channelId } = await openDm(p.f.db, p.bia, p.f.org.id, { userId: p.f.owner.id });
      const talk = async (kind: "task" | "file") => (await p.channel({ kind, visibility: "private" })).id;
      const [ofTask, ofFile] = [await talk("task"), await talk("file")];
      const task = await p.task({ channelId, title: about, conversationChannelId: ofTask });
      const file = await p.file({
        channelId,
        title: `${WORD}.txt`,
        share: "conversation",
        conversationChannelId: ofFile,
      });
      return [{ id: task.id }, { id: file.id }, ...(await inChannel(ofTask)), ...(await inChannel(ofFile))];
    },
    "a private channel they only administer, and a task limited to others": async () => {
      const task = await p.task({
        channelId: p.team,
        title: about,
        restricted: true,
        audienceUserIds: [p.caio],
      } as never);
      return [{ id: task.id }, ...(await inChannel((await p.channel({ visibility: "private" })).id))];
    },
    "what is said in a public channel they aren't in": async () => {
      const { id: channelId } = await p.channel({});
      const root = await p.said({ channelId, body: about });
      return [
        { id: channelId },
        { id: root.id },
        { id: (await p.said({ channelId, body: about, threadId: root.id })).id },
      ];
    },
    "a private file or page of somebody else's": async () => {
      const [owner, more] = [p.caio, { createdByType: "person" as const, createdById: p.caio }];
      const file = await p.file({ title: `${WORD}.txt`, share: "private", ownerUserId: owner, ...more } as never);
      const page = await p.page({ title: about, body: about, restricted: true, audienceUserIds: [owner], ...more });
      return [{ id: file.id }, { id: page.id }];
    },
    "a confidential thread of a channel they are in, with its files": async () => {
      const root = await p.said({ channelId: p.team, body: about });
      const file = await p.file({ channelId: p.team, threadId: root.id, title: `${WORD}.txt` });
      const on = await p.file({ channelId: p.team, title: `${WORD}.txt` });
      const reply = await p.said({
        ...{ channelId: p.team, threadId: root.id, body: about, meta: { artifacts: [{ id: on.id }] } },
      });
      await p.f.db.transaction((tx) =>
        markThreadConfidential(tx, { orgId: p.f.org.id, channelId: p.team, rootId: root.id }),
      );
      const late = await p.said({ channelId: p.team, threadId: root.id, body: about });
      return [root, reply, late, file, on].map(({ id }) => ({ id }));
    },
    "a deleted message, file, page or task": async () => {
      const gone = { deletedAt: new Date() };
      const made = [
        await p.said({ channelId: p.team, body: about, ...gone }),
        await p.file({ channelId: p.team, title: `${WORD}.txt`, ...gone } as never),
        await p.page({ title: about, ...gone }),
      ];
      return made.map(({ id }) => ({ id }));
    },
  };
  for (const [what, make] of Object.entries(never))
    test(what, async () => {
      p.freshMinute();
      const ids = (await make()).map(({ id }) => id);
      for (const who of [p.bia, p.f.owner.id]) {
        const heard = await p.by(who, EVERYTHING(who, ids));
        expect(heard.code).toBeUndefined();
        expect(JSON.stringify(heard)).not.toContain(WORD);
        for (const id of ids) expect(JSON.stringify(heard.gave.all)).not.toContain(id);
        for (const one of heard.gave.got)
          expect([{ refused: "ENOENT" }, { refused: "not_bound" }, null]).toContainEqual(one);
        expect(heard.gave.got).toHaveLength(ids.length * 5);
      }
    });
});

/** A Step or a page's call that reads once, waits until it is let go on, and reads again. */
const TWICE = (read: string) => `const read = async () => { try { return await (async () => { ${read} })(); }
    catch (error) { return { code: error.code, what: error.what, reason: error.reason }; } };
  const first = await read();
  await ctx.sql.exec("insert into notes (what) values ('{\\"held\\":1}')");
  while ((await ctx.sql.exec("select 1 from notes where what = '{\\"go\\":1}'")).rows.length === 0)
    await new Promise((done) => setTimeout(done, 10));
  return [first, await read()];`;

describe("for how long, and for whom", () => {
  let p: ViewsApp;
  beforeEach(async () => {
    p = await viewsApp(sandbox);
  });
  afterEach(() => p.a.close());

  const NOT_LENT = { code: "not_lent", what: "channels", reason: "view" };
  const names = (who: string) => `return (await ${VIEW_OF(who)}.channels.list()).channels.map(({ name }) => name);`;
  const lent = (who: string) => `return ctx.workspace.lent(${JSON.stringify(who)});`;

  test("nothing before they say yes, and then in a call they are behind", async () => {
    expect(await p.by(p.bia, names(p.bia))).toMatchObject({ name: "PlatformError", ...NOT_LENT });
    expect((await p.by(p.bia, lent(p.bia))).gave).toBe(false);
    await p.lend(p.bia, IN_USE);
    expect((await p.by(p.bia, names(p.bia))).gave).toEqual(["team"]);
    expect((await p.by(p.bia, lent(p.bia))).gave).toBe(true);
    // Not in somebody else's call, whatever its level, the owner's among them, nor with nobody there.
    for (const who of [p.caio, p.f.owner.id]) {
      expect(await p.by(who, names(p.bia))).toMatchObject(NOT_LENT);
      expect((await p.by(who, lent(p.bia))).gave).toBe(false);
    }
    expect(await p.away(names(p.bia))).toMatchObject(NOT_LENT);
    await p.lend(p.bia, AWAY);
    expect((await p.away(names(p.bia))).gave).toEqual(["team"]);
    expect(await p.by(p.caio, names(p.bia))).toMatchObject(NOT_LENT);
  });

  test("an execution that they started reads nothing of theirs unless they lend it while away", async () => {
    await p.lend(p.bia, IN_USE);
    expect(await p.away(names(p.bia), p.bia)).toMatchObject(NOT_LENT);
    await p.lend(p.bia, AWAY);
    expect((await p.away(names(p.bia), p.bia)).gave).toEqual(["team"]);
  });

  test("what each read refuses names what it was of", async () => {
    const refused = async (read: string) => (await p.by(p.bia, `return ${VIEW_OF(p.bia)}.${read};`)).what;
    expect(await refused("files.list()")).toBe("files");
    expect(await refused("pages.list()")).toBe("wiki");
    expect(await refused("tasks.list()")).toBe("tasks");
    expect(await refused('search("x")')).toBe("workspace");
    expect(await refused(`channels.history("${p.team}")`)).toBe("channels");
  });

  test("from now on alone, until they give what was there before too, and from that day on again after", async () => {
    await p.said({ channelId: p.team, body: "before" });
    const day = { createdAt: new Date(Date.now() - 60_000) };
    const file = await p.file({ title: "old.txt", ...day });
    await p.page({ title: "old page", ...day });
    await p.task({ channelId: p.team, title: "old task", ...day });
    await p.f.db.update(schema.messages).set(day).where(eq(schema.messages.channelId, p.team));
    await p.lend(p.bia, { away: false, history: false });
    await p.said({ channelId: p.team, body: "after" });
    await p.file({ title: "new.txt" });
    const all = async () =>
      (
        await p.by(
          p.bia,
          `const view = ${VIEW_OF(p.bia)};
          return [(await view.channels.history("${p.team}")).messages.map(({ text }) => text), (await view.files.list()).files.map(({ name }) => name),
            (await view.pages.list()).pages.map(({ title }) => title), (await view.tasks.list()).tasks.map(({ title }) => title)];`,
        )
      ).gave;
    expect(await all()).toEqual([["after"], ["new.txt"], [], []]);
    // By its id neither.
    expect(await p.by(p.bia, `return (await ${VIEW_OF(p.bia)}.files.read("${file.id}")).text()`)).toMatchObject({
      code: "ENOENT",
    });
    await p.lend(p.bia, { away: false, history: true });
    expect(await all()).toEqual([["after", "before"], ["old.txt", "new.txt"], ["old page"], ["old task"]]);
    await p.lend(p.bia, { away: false, history: false });
    expect(await all()).toEqual([[], [], [], []]);
  });

  /** Runs `code` by whoever, or with nobody there, ends the view as it waits, and answers with both of its reads. */
  const across = async (
    run: (code: string) => Promise<{ gave?: unknown }>,
    read: string,
    end: () => Promise<unknown>,
  ) => {
    const running = run(TWICE(read));
    for (let i = 0; !(await p.a.notes()).includes('{"held":1}'); i++) {
      if (i > 400) throw new Error("it never read");
      await Bun.sleep(10);
    }
    await end();
    await p.a.call("note", { what: '{"go":1}' });
    return running;
  };
  const history = (who: string) => `return (await ${VIEW_OF(who)}.channels.history("${p.team}")).messages.length;`;
  const ENDINGS: Record<string, () => Promise<unknown>> = {
    "they take it back": () => takeBackView(p.a.deps, p.as(p.bia)),
    "nobody approves any more that the app asks": () =>
      changeAppAccess(p.a.deps, p.a.asking, { changes: [], viewOut: true }),
    "their account is blocked": () =>
      p.f.db.update(schema.users).set({ blockedAt: new Date() }).where(eq(schema.users.id, p.bia)),
    "the app isn't open to them any more": () =>
      changeAppAccess(p.a.deps, p.a.asking, { changes: [{ who: { type: "person", id: p.bia }, level: null }] }),
    "they leave the workspace": () => removeMember(p.f.db, p.f.owner.id, p.f.org.id, p.bia),
    "they lend it only for while they are there": () => p.lend(p.bia, IN_USE),
  };
  for (const [what, end] of Object.entries(ENDINGS))
    test(`the next read of a call that runs is refused once ${what}`, async () => {
      await p.said({ channelId: p.team, body: "one" });
      await p.lend(p.bia, AWAY);
      expect((await across(p.away, history(p.bia), end)).gave).toEqual([1, NOT_LENT]);
    });

  test("in a call of their own page too", async () => {
    await p.lend(p.bia, IN_USE);
    const run = (code: string) => p.by(p.bia, code);
    expect((await across(run, history(p.bia), ENDINGS["they take it back"] as never)).gave).toEqual([0, NOT_LENT]);
  });

  for (const what of ["read(ID)).bytes()", 'copy(ID, "taken.bin"))'])
    test(`a file on its way is cut: files.${what.split("(")[0]}`, async () => {
      const { id } = await p.file({ title: "long.bin", bytes: new Uint8Array(17 * 1024 * 1024) });
      await p.lend(p.bia, AWAY);
      // The store gives its first part, and the next once the view was taken back.
      const { store } = await p.f.artifactDeps.blobs.forOrg(p.f.org.id);
      const [begun, over] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
      store.stream = async (key, range) => {
        if (range?.start) {
          begun.resolve();
          await over.promise;
        }
        const whole = (await store.get(key))?.body as Uint8Array<ArrayBuffer>;
        return new Blob([whole.subarray(range?.start, (range?.end ?? whole.length) + 1)]).stream();
      };
      const running = p.away(`return (await ${VIEW_OF(p.bia)}.files.${what.replace("ID", JSON.stringify(id))};`);
      await begun.promise;
      await takeBackView(p.a.deps, p.as(p.bia));
      await Bun.sleep(APP_REACH_LOOK_MS + 200);
      over.resolve();
      const heard = await running;
      expect(heard.gave).toBeUndefined();
      expect(
        await p.f.db.$count(schema.workspaceAppStoredFiles, eq(schema.workspaceAppStoredFiles.state, "live")),
      ).toBe(0);
    });

  test("a channel they leave, or that is archived, is read no more", async () => {
    await p.lend(p.bia, IN_USE);
    await p.f.db.update(schema.channels).set({ archivedAt: new Date() }).where(eq(schema.channels.id, p.team));
    expect((await p.by(p.bia, names(p.bia))).gave).toEqual([]);
    await p.f.db.update(schema.channels).set({ archivedAt: null }).where(eq(schema.channels.id, p.team));
    await p.f.db.delete(schema.channelMembers).where(eq(schema.channelMembers.userId, p.bia));
    expect(await p.by(p.bia, history(p.bia))).toMatchObject({ code: "not_bound", what: "channel" });
  });

  test("a blocked account's view is used again once it isn't blocked, and an ended one is gone", async () => {
    await p.lend(p.bia, AWAY);
    const block = (blockedAt: Date | null) =>
      p.f.db.update(schema.users).set({ blockedAt }).where(eq(schema.users.id, p.bia));
    await block(new Date());
    expect(await p.away(names(p.bia))).toMatchObject(NOT_LENT);
    await block(null);
    expect((await p.away(names(p.bia))).gave).toEqual(["team"]);
    await p.openTo([p.bia], null);
    expect(await p.f.db.$count(schema.workspaceAppViews)).toBe(0);
    await p.openTo([p.bia]);
    expect(await p.away(names(p.bia))).toMatchObject(NOT_LENT);
  });

  test("an app that declares none is told so, and lends nobody", async () => {
    const q = await viewsApp(sandbox, { more: "", needs: `results: need.channel({ label: "Results", post: true }),` });
    try {
      expect(await q.by(q.bia, names(q.bia))).toMatchObject({ message: expect.stringContaining("lentView") });
      expect((await q.by(q.bia, lent(q.bia))).gave).toBe(false);
      await expect(q.lend(q.bia)).rejects.toMatchObject({ code: "workspace_app.view_not_asked" });
    } finally {
      await q.a.close();
    }
  });
});
