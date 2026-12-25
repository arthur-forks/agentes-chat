/** The second brain of `docs/examples/second-brain`: a day of messages, the night's notes, and questions. */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { eq, schema } from "@agenteschat/db";
import type { FakeReply } from "@agenteschat/providers/testing";
import { changeAppAccess, markThreadConfidential } from "../src/index";
import { handIn } from "./assignments-app";
import { MINUTE } from "./executions-app";
import { eachWithBrain, nthOf, read } from "./second-brain-app";

setDefaultTimeout(60_000);
const its = eachWithBrain();

test("a day of messages becomes notes at night, each with the messages it rests on", async () => {
  const { b } = its;
  const asked = await b.said("When do we ship the lamps?");
  await b.said("On Friday, the carrier confirmed", { threadId: asked });
  await b.said("Good morning everyone");
  await b.settle();
  expect(await b.notes()).toEqual([]);
  b.agent((request) =>
    handIn({
      notes: [
        {
          title: "The lamps ship on Friday",
          text: "The carrier confirmed that the lamps ship on Friday.",
          sources: [nthOf(request, "When do we ship"), nthOf(request, "On Friday, the carrier")],
        },
      ],
    }),
  );
  await b.night();
  const [note, ...rest] = await b.notes();
  expect(rest).toEqual([]);
  expect(note).toMatchObject({ title: "The lamps ship on Friday", place: "Team talk" });
  const { text, sources } = await b.note(note?.id as string);
  expect(text).toContain("The carrier confirmed");
  expect(sources).toMatchObject([
    { message: asked, text: "When do we ship the lamps?" },
    { text: "On Friday, the carrier confirmed" },
  ]);
});

/** The agent makes one note of each message it is given that holds one of these words, and answers from whatever holds them. */
const about = (...words: string[]) =>
  its.b.agent((request) => {
    const text = read(request);
    const held = words.filter((word) => text.includes(word));
    if (text.includes("Answer a question"))
      return handIn({ answer: `It says ${held.join(" and ")}`, sources: held.map((word) => nthOf(request, word)) });
    return handIn({
      notes: held.map((word) => ({
        title: `About ${word}`,
        text: `${word} was said.`,
        sources: [nthOf(request, word)],
      })),
    });
  });
/** The agent answers this once that has happened. */
const thinking = (answer: FakeReply, hold: Promise<unknown>): FakeReply => ({ ...answer, chunks: ["Hm. "], hold });
const titles = async (userId?: string) => (await its.b.notes(userId)).map(({ title }) => title).sort();

test("a note is seen by who may read its channel now, and an answer is made of what the asker may read", async () => {
  const { b } = its;
  await b.said("The rent is 4100", { channelId: b.decisions });
  await b.said("The kiosk opens at nine");
  await b.settle();
  about("4100", "nine");
  await b.night();
  expect(await titles(b.bia)).toEqual(["About 4100", "About nine"]);
  expect(await titles(b.caio)).toEqual(["About nine"]);
  const [secret] = (await b.notes(b.bia)).filter(({ title }) => title === "About 4100");
  expect(await b.refusal("notes.read", { note: secret?.id }, b.caio)).toBe("no_such_note");

  const theirs = await b.ask("What is the rent, and when does the kiosk open?", b.caio);
  expect(await b.answer(theirs, b.caio)).toMatchObject({ state: "answered", answer: "It says nine" });
  const hers = await b.ask("What is the rent, and when does the kiosk open?", b.bia);
  const answer = await b.answer(hers, b.bia);
  expect(answer).toMatchObject({ state: "answered", answer: "It says 4100 and nine" });
  expect(answer.sources.map(({ place }: { place: string }) => place).sort()).toContain("Decisions");
  // Hers alone, also to whoever owns the app and reads the same channels.
  expect(await b.refusal("questions.read", { question: hers }, b.owner)).toBe("no_such_question");

  // She leaves the channel: what was made of it closes to her at once.
  await b.leave(b.decisions, b.bia);
  expect(await titles(b.bia)).toEqual(["About nine"]);
  expect(await b.answer(hers, b.bia)).toMatchObject({ state: "closed", answer: null, sources: [] });
});

test("a channel that turns private shows to nobody until a member lets the app in, and then to its members", async () => {
  const { b } = its;
  await b.said("The rent is 4100");
  await b.settle();
  about("4100");
  await b.night();
  const asked = await b.ask("What is the rent?", b.caio);
  expect(await b.answer(asked, b.caio)).toMatchObject({ answer: "It says 4100" });
  for (const who of [b.owner, b.bia]) await b.join(b.team, who);
  await b.turnPrivate(b.team);
  for (const who of [b.owner, b.bia, b.caio]) expect(await titles(who)).toEqual([]);
  expect(await b.answer(asked, b.caio)).toMatchObject({ state: "closed", answer: null, sources: [] });
  expect((await b.call("notes.places", {}, b.caio)).places[0]).toEqual({
    ...{ place: "Team talk", stands: "private", waiting: null, night: null },
  });
  await b.letIn("team", b.owner);
  expect(await titles(b.bia)).toEqual(["About 4100"]);
  expect(await titles(b.caio)).toEqual([]);
  expect(await b.answer(asked, b.caio)).toMatchObject({ state: "closed", answer: null });
});

describe("what was made of it is forgotten once a message", () => {
  const ways: Record<string, (id: string) => Promise<unknown>> = {
    "is deleted": (id) => its.b.change(id, { deletedAt: new Date() }),
    "is edited into something else": (id) => its.b.change(id, { body: "Never mind" }),
    "is in a thread that becomes confidential": (id) =>
      markThreadConfidential(its.b.f.db, { orgId: its.b.f.org.id, channelId: its.b.team, rootId: id }),
    "is in a channel that is taken back": () =>
      changeAppAccess(its.b.a.deps, its.b.a.asking, { changes: [], placesOut: ["team"] }),
    "is in a channel that is deleted": () =>
      its.b.f.db.update(schema.channels).set({ archivedAt: new Date() }).where(eq(schema.channels.id, its.b.team)),
  };
  for (const [how, goes] of Object.entries(ways))
    test(how, async () => {
      const { b } = its;
      const id = await b.said("The rent is 4100");
      await b.said("The kiosk opens at nine", { channelId: b.decisions });
      await b.settle();
      about("4100", "nine");
      await b.night();
      // One answer rests on the note, and one on the message, as it was said since.
      const old = await b.ask("What is the rent, and when does the kiosk open?", b.bia);
      expect(await b.answer(old, b.bia)).toMatchObject({ answer: "It says 4100 and nine" });
      await goes(id);
      await b.settle();
      await b.later(5 * MINUTE);
      expect(await titles(b.bia)).toEqual(["About nine"]);
      expect(await b.answer(old, b.bia)).toMatchObject({ state: "changed", answer: null, sources: [] });
      expect(await b.holds("4100")).toEqual([]);
      await b.night();
      expect(await titles(b.bia)).toEqual(["About nine"]);
    });
});

test("what changes while the agent writes is not kept, and what stands is written another night", async () => {
  const { b } = its;
  const rent = await b.said("The rent is 4100");
  const kiosk = await b.said("The kiosk opens at nine");
  const door = await b.said("The door is green");
  await b.settle();
  let isFirst = true;
  b.agent((request) => {
    const nth = (word: string) => nthOf(request, word);
    if (isFirst) {
      isFirst = false;
      const notes = [
        { title: "Rent and hours", text: "4100, from nine", sources: [nth("4100"), nth("nine")] },
        { title: "The door", text: "It is green", sources: [nth("green")] },
      ];
      // While the agent thinks, one is deleted and one says something else.
      const meanwhile = async () => {
        await b.change(rent, { deletedAt: new Date() });
        await b.change(door, { body: "The door is blue" });
        await b.hears();
      };
      return thinking(handIn({ notes }), meanwhile());
    }
    expect(read(request)).not.toContain("4100");
    return handIn({
      notes: [
        { title: "Hours", text: "From nine", sources: [nth("nine")] },
        { title: "The door", text: "It is blue", sources: [nth("blue")] },
      ],
    });
  });
  await b.night();
  expect(await b.notes()).toEqual([]);
  await b.night();
  expect(await titles()).toEqual(["Hours", "The door"]);
  const [hours] = (await b.notes()).filter(({ title }) => title === "Hours");
  expect((await b.note(hours?.id as string)).sources).toMatchObject([{ message: kiosk }]);
  expect(await b.holds("4100")).toEqual([]);
  expect(await b.holds("green")).toEqual([]);
});

test("an answer isn't kept of what is deleted while the agent writes it", async () => {
  const { b } = its;
  const rent = await b.said("The rent is 4100");
  await b.settle();
  let hasAnswered = false;
  b.agent((request) => {
    const meanwhile = async () => {
      await b.change(rent, { deletedAt: new Date() });
      await b.hears();
      hasAnswered = true;
    };
    return thinking(handIn({ answer: "4100", sources: [nthOf(request, "4100")] }), meanwhile());
  });
  const asked = await b.ask("What is the rent?");
  expect(hasAnswered).toBe(true);
  expect(await b.answer(asked)).toMatchObject({ state: "changed", answer: null, sources: [] });
  expect(await b.holds("4100")).toEqual([]);
});

test("a page of the wiki answers too, until it is changed, limited or deleted", async () => {
  const { b } = its;
  const { id } = await b.page({ title: "Rent", body: "The rent is 4100 a month." });
  await b.index("wiki", id);
  await b.later(5 * MINUTE);
  about("4100");
  const asked = await b.ask("How much is the rent?", b.caio);
  const answer = await b.answer(asked, b.caio);
  expect(answer).toMatchObject({ state: "answered", sources: [{ place: "Wiki", page: id, title: "Rent" }] });
  await b.a.f.db
    .update(schema.wikiPages)
    .set({ body: "The rent changed.", version: 2 })
    .where(eq(schema.wikiPages.id, id));
  await b.later(5 * MINUTE);
  expect(await b.answer(asked, b.caio)).toMatchObject({ state: "changed", answer: null });
  expect(await b.holds("4100")).toEqual([]);
});

test("without an agent the messages wait for the next night, and people read why", async () => {
  const { b } = its;
  await b.said("The rent is 4100");
  await b.settle();
  await b.allow(false);
  about("4100");
  await b.night();
  const [team] = (await b.call("notes.places", {}, b.caio)).places;
  expect(team).toMatchObject({ waiting: 1, night: { notes: 0 } });
  expect(team.night.problem).toContain("Whoever manages the agent");
  const asked = await b.ask("What is the rent?", b.caio);
  expect(await b.answer(asked, b.caio)).toMatchObject({ state: "failed", answer: null });
  await b.allow(true);
  await b.night();
  expect(await titles(b.caio)).toEqual(["About 4100"]);
});

test("an answer with no passage behind it is not shown, and neither is a note with a number nobody gave", async () => {
  const { b } = its;
  await b.said("The rent is 4100");
  await b.settle();
  b.agent((request) =>
    read(request).includes("Answer a question")
      ? handIn({ answer: "It is 5000, everyone knows", sources: [99] })
      : handIn({ notes: [{ title: "Rent", text: "It is 5000", sources: [nthOf(request, "4100"), 99] }] }),
  );
  const asked = await b.ask("What is the rent?");
  expect(await b.answer(asked)).toMatchObject({ state: "nothing", answer: null, sources: [] });
  await b.night();
  expect(await b.notes()).toEqual([]);
});

test("what a person finds in what they see is shown to them alone, and kept nowhere", async () => {
  const { b } = its;
  const own = await b.channel({ name: "bia-only", visibility: "private" });
  await b.join(own.id, b.bia);
  const id = await b.said("The rent is 4100", { channelId: own.id });
  await b.index("message", id);
  expect(await b.refusal("questions.yours", { words: "rent" }, b.bia)).toBe("not_lent");
  await b.lend(b.bia);
  await b.lend(b.caio);
  expect((await b.call("questions.yours", { words: "rent" }, b.bia)).found).toMatchObject([
    { id, channel: "bia-only" },
  ]);
  expect((await b.call("questions.yours", { words: "rent" }, b.caio)).found).toEqual([]);
  expect(await b.holds("4100")).toEqual([]);
});

test("what was said long ago goes once no note rests on it, and old questions too", async () => {
  const { b } = its;
  await b.said("The rent is 4100");
  await b.said("Good morning");
  await b.settle();
  about("4100");
  await b.night();
  await b.ask("What is the rent?");
  await b.older(31);
  await b.night();
  expect(await b.holds("Good morning")).toEqual([]);
  expect((await b.call("questions.list")).questions).toEqual([]);
  expect(await titles()).toEqual(["About 4100"]);
});
