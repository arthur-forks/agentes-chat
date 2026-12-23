import { expect, test } from "bun:test";
import { barFigures } from "../src/widgets/format";

test("figures over narrow bars are said short, all of them, before one runs into the next", () => {
  const values = [11_851_848, 340, 7];
  expect(barFigures(values, "en", 120)).toEqual(["11,851,848", "340", "7"]);
  expect(barFigures(values, "en", 42)).toEqual(["12M", "340", "7"]);
  expect(barFigures(values, "pt-BR", 0)).toEqual(["11.851.848", "340", "7"]);
  expect(barFigures([], "en", 42)).toEqual([]);
});
