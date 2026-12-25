/** The second brain of `docs/examples/second-brain`: a day of messages, the night's notes, and questions. */
import { expect, setDefaultTimeout, test } from "bun:test";
import { handIn } from "./assignments-app";
import { eachWithBrain, nthOf } from "./second-brain-app";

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
