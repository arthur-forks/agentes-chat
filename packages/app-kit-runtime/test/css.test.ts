import { expect, test } from "bun:test";
import { classesIn, cutCss, dropUnplayed, parseCss, printCss, without } from "../scripts/css";

const cut = (css: string, script: string) => printCss(cutCss(parseCss(css), classesIn(script)));

test("a rule stays when the script can write every class it asks for", () => {
  // biome-ignore lint/suspicious/noTemplateCurlyInString: the script holds a template
  const script = 'cx("ac-btn", `ac-btn--${variant}`, open && "is-open")';
  expect(cut(".ac-btn{a:b}.ac-btn--main:hover{a:b}.is-open .ac-btn{a:b}", script)).toBe(
    ".ac-btn{a:b}.ac-btn--main:hover{a:b}.is-open .ac-btn{a:b}",
  );
  expect(cut(".ac-chat{a:b}.ac-btn .ac-chat{a:b}.ac-btn{a:b}", script)).toBe(".ac-btn{a:b}");
});

test("a list keeps the selectors that can match, and `:not` asks for nothing", () => {
  const script = '"ac-btn"';
  expect(cut(".ac-btn,.ac-chat{a:b}", script)).toBe(".ac-btn{a:b}");
  expect(cut(".ac-btn:not(.ac-chat){a:b}:is(.ac-chat,.ac-btn) b{a:b}", script)).toBe(
    ".ac-btn:not(.ac-chat){a:b}:is(.ac-chat,.ac-btn) b{a:b}",
  );
  expect(cut(":is(.ac-chat,.ac-feed) b{a:b}", script)).toBe("");
});

test("a name of the script's own is no class", () => {
  expect(cut(".wg{a:b}", "let wg=1;wg+=2")).toBe("");
});

test("conditions stay around what is left, and go with the last of it", () => {
  const css = "@media (max-width: 640px) { .ac-btn { a: b } .ac-chat { a: b } } @media print { .ac-chat { a: b } }";
  expect(cut(css, '"ac-btn"')).toBe("@media (max-width: 640px){.ac-btn{a:b}}");
});

test("braces, semicolons and comments inside a text are text", () => {
  const css = `.ac-btn::after { content: "};/* no */"; } /* } */ .ac-btn { a: b }`;
  expect(cut(css, '"ac-btn"')).toBe('.ac-btn::after{content:"};/* no */"}.ac-btn{a:b}');
});

test("an animation nothing plays goes", () => {
  const rules = parseCss(
    "@keyframes ac-spin{to{a:b}}@keyframes ac-spin-slow{to{a:b}}.ac-btn{animation:ac-spin-slow 1s}",
  );
  expect(printCss(dropUnplayed(rules))).toBe("@keyframes ac-spin-slow{to{a:b}}.ac-btn{animation:ac-spin-slow 1s}");
});

test("a piece brings only what the core hasn't, inside the same condition too", () => {
  const core = parseCss(".ac-btn{a:b}@media print{.ac-btn{a:b}}");
  const piece = parseCss(".ac-btn{a:b}.ac-table{a:b}@media print{.ac-btn{a:b}.ac-table{a:b}}");
  expect(printCss(without(piece, core))).toBe(".ac-table{a:b}@media print{.ac-table{a:b}}");
});
