import { defineApp, need } from "@agenteschat/app";
import { night, write, writeNow } from "./lib/night";
import { notes } from "./lib/notes";
import { answer, questions } from "./lib/questions";
import { hear, look, takenBack } from "./lib/reading";

export default defineApp({
  name: "Second brain",
  description: "Turns what the team says into notes each night, and answers questions with their sources.",
  language: "en",
  mark: { color: "blue" },
  needs: {
    // The names of `CHANNELS` and `SHELVES` in `lib/places.ts`.
    team: need.channel({ label: "What the team talks about, for the notes of each night", read: "from_now" }),
    decisions: need.channel({ label: "Where what was decided is written down, for the notes", read: "from_now" }),
    papers: need.folder({ label: "Files that answers may come from" }),
    handbook: need.wiki({ label: "Pages that answers may come from" }),
    writer: need.agent({ label: "Writes the notes of each night, and answers questions from what the app hands it" }),
  },
  lentView: { label: "Shows you, beside each answer, what else you can find yourself. None of it is kept." },
  on: { message: hear, takenBack },
  durable: { write, answer },
  schedules: { night, look },
  tools: { notes: { ...notes, writeNow }, questions },
});
