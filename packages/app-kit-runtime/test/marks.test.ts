/** What a page says while a person marks an element of it, and where the marked ones are (ADR 0412 §12). */
import { afterEach, beforeEach, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { elementAt, marks, pathOf } from "../src/frame/marks";
import type { ToHost } from "../src/wire";

let said: ToHost[] = [];
let page: ReturnType<typeof marks>;
const settled = () => new Promise((resolve) => setTimeout(resolve, 80));
const at = (selector: string) => document.querySelector(selector) as HTMLElement;
/** The page has no layout here: an element stands where a test puts it. */
const place = (element: Element, x: number, y: number, width: number, height: number) => {
  element.getBoundingClientRect = () => new DOMRect(x, y, width, height);
};
/** What is on top at a point. */
let onTop: () => Element | null = () => null;

beforeEach(() => {
  document.body.innerHTML =
    "<main><h1>Orders</h1><section>First</section><section><button>  Send\n to   kitchen </button></section></main>";
  document.elementFromPoint = () => onTop();
  onTop = () => null;
  said = [];
  page = marks((message) => said.push(message));
});
afterEach(() => {
  page.end();
  document.documentElement.className = "";
});

test("a path leads back to its element, and to nothing once the page has none there", () => {
  const button = at("button");
  expect(pathOf(button)).toBe("main>section:2>button");
  expect(elementAt("main>section:2>button")).toBe(button);
  expect(elementAt("main>section:3>button")).toBeNull();
});

test("an element too deep to tell is marked as the closest of those around it", () => {
  let deepest: Element = document.body;
  for (let i = 0; i < 80; i++) deepest = deepest.appendChild(document.createElement("article"));
  const path = pathOf(deepest) ?? "";
  expect(path.length).toBeLessThanOrEqual(300);
  expect(elementAt(path)?.contains(deepest)).toBe(true);
});

test("a press marks the element and does nothing of what it does, and only while somebody marks", () => {
  let sent = 0;
  at("button").addEventListener("click", () => sent++);
  at("button").click();
  expect([sent, said]).toEqual([1, []]);

  page.hear({ on: true });
  at("button").click();
  expect(sent).toBe(1);
  expect(said).toEqual([{ type: "marked", path: "main>section:2>button", words: "Send to kitchen" }]);

  page.hear({ on: false });
  at("button").click();
  expect(sent).toBe(2);
  expect(said).toHaveLength(1);
});

test("Escape gives the mark up", () => {
  page.hear({ on: true });
  at("button").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  expect(said).toEqual([{ type: "marked", path: null }]);
});

test("only what is followed is told, as much of it as shows, and nothing while it stands still", async () => {
  place(at("h1"), 10, -20, 200, 50);
  place(at("section"), 10, 5000, 200, 50);
  page.hear({ track: ["main>h1", "main>section:1", "main>nav"] });
  await settled();
  expect(said).toEqual([{ type: "rects", places: { "main>h1": [10, 0, 200, 30] }, over: null }]);

  window.dispatchEvent(new Event("scroll"));
  await settled();
  expect(said).toHaveLength(1);

  page.hear({ track: [] });
  await settled();
  expect(said).toHaveLength(1);
});

test("an element under another, or scrolled out of the list it is in, isn't in sight", async () => {
  place(at("h1"), 10, 10, 200, 50);
  onTop = () => at("section");
  page.hear({ track: ["main>h1"] });
  await settled();
  expect(said.at(-1)).toMatchObject({ places: {} });

  onTop = () => null;
  at("main").style.overflow = "auto";
  place(at("main"), 0, 100, 300, 300);
  page.hear({ track: ["main>h1"] });
  await settled();
  expect(said.at(-1)).toMatchObject({ places: {} });
});
