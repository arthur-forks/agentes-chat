/** The two packages against each other: the MIT types a page is checked with, and the kit a frame draws it with. */
import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { iconShapes } from "../../ui/src/icons/data";
import { listed, PROMISING } from "../scripts/promise";

const TYPES = join(import.meta.dir, "../../app-kit");
const read = (file: string) => readFileSync(join(TYPES, file), "utf8");
const promised = [...listed((PROMISING[0] as (typeof PROMISING)[0]).dir)];
/** What a type of the package can be: `IconName: "agent"`. */
const namesOf = (type: string) =>
  promised.flatMap((fact) => (fact.startsWith(`${type}: "`) ? [fact.slice(type.length + 3, -1)] : [])).sort();

test("what the types promise is in the kit, and the kit gives a page nothing else", async () => {
  // A type of a function (`Lay`) is told apart from a function by a line of its own.
  const functions = new Set(promised.flatMap((fact) => /^(\w+)\(\): /.exec(fact)?.[1] ?? []));
  for (const name of functions) if (promised.includes(`${name}: a function`)) functions.delete(name);
  for (const [entry, module] of [
    ["", import("../src")],
    ["/table", import("../src/pieces/table")],
    ["/chart", import("../src/pieces/chart")],
    ["/date", import("../src/pieces/date")],
    ["/files", import("../src/pieces/files")],
    ["/things", import("../src/pieces/things")],
  ] as const) {
    const from = `@agenteschat/app-kit${entry} has `;
    const names = promised.flatMap((fact) => (fact.startsWith(from) ? [fact.slice(from.length)] : []));
    expect(Object.keys(await module).sort()).toEqual(names.filter((name) => functions.has(name)).sort());
  }
});

test("a part takes what the types say when a prop is left out", () => {
  // The value a part writes for a prop it wasn't handed: `({ variant = "quiet", … }) =>`.
  const written = ["parts", "pieces"].flatMap((folder) => {
    const at = join(import.meta.dir, "../src", folder);
    return readdirSync(at).flatMap((file) =>
      [...readFileSync(join(at, file), "utf8").matchAll(/: typeof Kit\.(\w+) = \(\{([^}]*)\}/g)].flatMap(
        ([, part, props]) =>
          [...(props ?? "").matchAll(/(\w+) = ("\w+"|\d+|true|false)/g)].map(
            ([, prop, value]) => `${part}Props.${prop} is ${value} when left out`,
          ),
      ),
    );
  });
  expect(written.sort()).toEqual(promised.filter((fact) => /^\w+Props\..* when left out$/.test(fact)).sort());
});

test("an icon and a token a page may name exist", () => {
  expect(namesOf("IconName")).toEqual(Object.keys(iconShapes).sort());
  const css = ["../../ui/src/styles/tokens.css", "../src/frame/frame.css"]
    .map((file) => readFileSync(join(import.meta.dir, file), "utf8"))
    .join("\n");
  expect(namesOf("TokenName").filter((token) => !css.includes(`${token}:`))).toEqual([]);
  expect(namesOf("TokenName").length).toBeGreaterThan(40);
});

test("the types ship under the MIT License, and take nothing from the rest of the product", () => {
  const manifest = JSON.parse(read("package.json"));
  expect(manifest.license).toBe("MIT");
  expect(read("LICENSE")).toBe(readFileSync(join(import.meta.dir, "../../setup/LICENSE"), "utf8"));
  // Types alone: no code goes out with them, and what they need is React's own types.
  const shipped = readdirSync(TYPES).filter((file) =>
    manifest.files.some((pattern: string) => new Bun.Glob(pattern).match(file)),
  );
  expect(shipped.filter((file) => !file.endsWith(".d.ts")).sort()).toEqual(["LICENSE", "README.md"]);
  expect(Object.keys(manifest.dependencies)).toEqual(["@types/react"]);
  for (const file of shipped.filter((name) => name.endsWith(".d.ts"))) {
    const named = [...read(file).matchAll(/(?:from|import|import\()\s*"([^"]+)"/g)].map(([, from]) => from);
    expect(named.filter((from) => from !== "react" && !/^\.\/\w+$/.test(from as string))).toEqual([]);
    expect(read(file)).not.toContain("reference path");
  }
});
