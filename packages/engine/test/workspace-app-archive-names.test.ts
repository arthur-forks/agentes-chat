/** What an app's files are called in the zip a person opens (ADR 0415 §11). */
import { expect, test } from "bun:test";
import { archiveNames } from "../src/workspace-apps/app-files/names";

/** The names, asked for in the order the database reads the paths in. */
const namesOf = (...paths: string[]) => {
  const name = archiveNames();
  const inOrder = [...paths].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
  return Object.fromEntries(inOrder.map((path) => [path, name(path)]));
};

test("a name every computer takes stays as it is", () => {
  const paths = ["a.txt", "contas/2026/nota – ação 😀.pdf", ".env", "contas/2026/.keep", "con-tas/console.log"];
  expect(Object.values(namesOf(...paths)).sort()).toEqual([...paths].sort());
});

test("what Windows refuses is written another way", () => {
  expect(
    namesOf('q: "why?".txt', "a\\b|c*", "con", "NUL.tar.gz", "com1/lpt9.txt", "end. ", "folder./x", "<1>.csv"),
  ).toEqual({
    'q: "why?".txt': "q_ _why__.txt",
    "a\\b|c*": "a_b_c_",
    con: "con_",
    "NUL.tar.gz": "NUL_.tar.gz",
    "com1/lpt9.txt": "com1_/lpt9_.txt",
    "end. ": "end__",
    "folder./x": "folder_/x",
    "<1>.csv": "_1_.csv",
  });
});

test("two names a computer calls the same are told apart, and no file takes another's place", () => {
  const names = namesOf(
    ...["Plan.pdf", "plan.pdf", "plan (2).pdf", "a:b", "a?b", "é", "e\u0301"],
    ...["case", "case/1.txt", "Case/1.txt", "case/1.TXT"],
  );
  const all = Object.values(names).map((name) => name.normalize("NFC").toLowerCase());
  expect(new Set(all).size).toBe(all.length);
  expect(names).toMatchObject({ "Plan.pdf": "Plan.pdf", "plan (2).pdf": "plan (2).pdf", "plan.pdf": "plan (3).pdf" });
  // A folder keeps all of its own together, under one name.
  expect([names["case/1.TXT"], names["case/1.txt"]]).toEqual(["case (3)/1.TXT", "case (3)/1 (2).txt"]);
});

test("a name longer than a computer takes is cut, and keeps its end", () => {
  const long = "é".repeat(200);
  const names = Object.values(namesOf(`${long}1.pdf`, `${long}2.pdf`));
  expect(names.map((name) => Buffer.byteLength(name) <= 255 && name.endsWith(".pdf"))).toEqual([true, true]);
  expect(names[1]).toEndWith(" (2).pdf");
});
