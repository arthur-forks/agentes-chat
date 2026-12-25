/** The page of `docs/examples/second-brain` with a host that answers from memory. */
import { afterEach, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { cleanup } from "@testing-library/react";
import { refuse } from "../testing";
import { askedFor, body, press, show, type } from "./around";
import { examplePage } from "./example-page";

const Brain = await examplePage("second-brain");
afterEach(cleanup);

const AT = "2026-12-01T12:00:00Z";
const said = { place: "Team talk", title: "Ana Souza", text: "The lamps ship on Friday", page: null, file: null };
const question = {
  ...{ question: "When do the lamps ship?", state: "answered", answer: "On Friday.", problem: null },
  sources: [
    { ...said, note: null, message: "m_1" },
    { ...said, title: "Shipping", note: "4", message: null },
  ],
};
const tools = {
  "notes.list": { notes: [{ id: "4", place: "Team talk", title: "Shipping", at: AT }], more: false },
  "notes.read": {
    ...{ id: "4", place: "Team talk", title: "Shipping", at: AT, text: "The lamps ship on Friday." },
    sources: [{ message: "m_1", who: "Ana Souza", text: "The lamps ship on Friday", at: AT }],
  },
  "notes.places": { places: [{ place: "Team talk", stands: "open", waiting: 3, night: null }] },
  "questions.list": { questions: [] },
  "questions.read": question,
  "questions.ask": { id: "9" },
  "questions.find": { found: [{ ...said, note: null, message: "m_1" }] },
  "questions.yours": { found: [] },
};

test("somebody asks, and opens what the answer rests on where it was said", async () => {
  const { host } = await show(Brain, { route: "/questions", tools });
  await type(body().getByLabelText("Your question"), "When do the lamps ship?");
  await press(body().getByRole("button", { name: "Ask" }));
  expect(askedFor(host, "call")).toEqual([["questions.ask", { question: "When do the lamps ship?" }]]);
  expect(body().getByText("On Friday.")).toBeTruthy();
  await press(body().getByText("Ana Souza"));
  expect(askedFor(host, "open")).toEqual([["message", "m_1"]]);
});

test("an answer that closed is asked again in one press, and the old question goes", async () => {
  const closed = { ...question, state: "closed", answer: null, sources: [] };
  const { host } = await show(Brain, {
    route: "/questions/7",
    tools: { ...tools, "questions.read": closed, "questions.drop": null },
  });
  await press(body().getByRole("button", { name: "Ask again" }));
  expect(askedFor(host, "call")).toEqual([
    ["questions.ask", { question: "When do the lamps ship?" }],
    ["questions.drop", { question: "7" }],
  ]);
});

test("whoever doesn't lend what they see still reads their answer", async () => {
  const notLent = refuse("not_lent", "You don't let this app read that", { what: "workspace" });
  await show(Brain, { route: "/questions/7", tools: { ...tools, "questions.yours": notLent } });
  expect(body().getByText("On Friday.")).toBeTruthy();
  expect(body().getByRole("button", { name: "Review" })).toBeTruthy();
});

test("only who may edit the app deletes a note or starts the night", async () => {
  for (const level of ["use", "edit"] as const) {
    const viewer = { id: "u_ana", name: "Ana Souza", level };
    await show(Brain, { route: "/notes/4", tools, viewer });
    expect(body().queryAllByRole("button", { name: "Delete" })).toHaveLength(level === "edit" ? 1 : 0);
    cleanup();
    await show(Brain, { route: "/places", tools, viewer });
    expect(body().queryAllByRole("button", { name: "Write the notes now" })).toHaveLength(level === "edit" ? 1 : 0);
    cleanup();
  }
});
