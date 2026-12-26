/** The kit as a frame is handed it: built, then run where nothing of the product is. */
import { beforeAll, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import type * as Kit from "@agenteschat/app-kit";
import { act } from "@testing-library/react";
import type { ReactElement } from "react";
import { BUDGET, over, sizesOf } from "../scripts/budget";
import { type BuiltKit, buildKit, PIECES } from "../scripts/build";
import { parseCss, type Rule } from "../scripts/css";
import { fakeHost } from "../testing";

let kit: BuiltKit;
beforeAll(async () => {
  kit = await buildKit();
  for (const { script } of [kit.core, ...PIECES.map((name) => kit.pieces[name])]) new Function(script)();
});

test("a page draws with the core and its pieces, one React and one page around them", async () => {
  const { modules, mount } = globalThis.agentesKit;
  // As the page's own build would write it: every import comes off the global.
  const { jsx } = modules["react/jsx-runtime"] as { jsx: (type: unknown, props: object) => ReactElement };
  const { useState } = modules.react as typeof import("react");
  const { Page, useViewer } = modules["@agenteschat/app-kit"] as typeof Kit;
  const piece = (name: string) => modules[`@agenteschat/app-kit/${name}`] as Record<string, unknown>;
  function Orders() {
    const [title] = useState("Orders");
    const rows = [{ id: "1", name: useViewer().name }];
    const columns = [{ id: "name", title: "Client", cell: (row: { name: string }) => row.name }];
    return jsx(Page, {
      title,
      children: [
        jsx(piece("table").Table, { key: 1, label: "Orders", columns, rows, rowId: (row: { id: string }) => row.id }),
        jsx(piece("chart").Chart, { key: 2, label: "Week", spec: { kind: "bars", labels: ["Mon"], values: [3] } }),
        jsx(piece("files").FilePicker, { key: 4, to: "folder", title: "Add photos", onAdd: () => {} }),
        jsx(piece("things").Thing, { key: 5, kind: "channel", id: "c_1" }),
        jsx(piece("date").DateInput, { key: 3, label: "Pickup", value: "2026-11-10", onChange: () => {} }),
      ],
    });
  }
  const element = document.body.appendChild(document.createElement("div"));
  let end = () => {};
  const host = fakeHost({ names: { "channel c_1": { name: "orders" } } });
  await act(async () => {
    end = mount(Orders, host, element);
  });
  expect(host.asked).toEqual([["lookup", { things: [{ kind: "channel", id: "c_1" }] }]]);
  expect(element.querySelector("h1")?.textContent).toBe("Orders");
  expect(element.querySelector("table")?.textContent).toContain("Ana Souza");
  expect(element.querySelector("figure")?.getAttribute("aria-label")).toBe("Week");
  expect(element.querySelector('[aria-label^="Pickup"]')?.textContent).toContain("2026");
  expect(element.querySelector(".app-picker button")?.textContent).toBe("Add photos");
  expect(element.querySelector(".app-thing")?.textContent).toBe("orders");
  await act(async () => end());
  expect(element.innerHTML).toBe("");
});

test("nothing in a script can end the tag it is written in", () => {
  for (const { script } of [kit.core, kit.marks, ...PIECES.map((name) => kit.pieces[name])])
    expect(script).not.toMatch(/<\/script|<!--/i);
});

test("no stylesheet asks for anything outside itself", () => {
  for (const { styles } of [kit.core, kit.marks, ...PIECES.map((name) => kit.pieces[name])])
    expect(styles.match(/url\((?!["']?(?:data:|#))[^)]*\)|@import/g)).toBeNull();
});

/** A side named by the screen and not by the line: it stays where it is on a page read right to left. */
const SIDED =
  /(?:^|;)\s*(?:(?:margin|padding|border)-(?:left|right)[\w-]*|left|right|(?:text-align|float):\s*(?:left|right))\s*:?/;
const sidedIn = (rules: readonly Rule[]): string[] =>
  rules.flatMap((r) =>
    r.body === null
      ? sidedIn(r.rules)
      : r.head.startsWith("@")
        ? []
        : r.body.split(";").flatMap((d) => (SIDED.test(d) ? [`${r.head}{${d.trim()}}`] : [])),
  );

test("the styles follow the line's own direction", () => {
  const sided = [kit.core, ...PIECES.map((name) => kit.pieces[name])].flatMap(({ styles }) =>
    sidedIn(parseCss(styles)),
  );
  // Placed by a script from the screen's own left, in the middle, over both sides, or code, which reads left to right on
  // any page. `wc-` is what an agent draws in a widget of its own, which no chart of a page is.
  expect(
    sided.filter((rule) => !/^\.(ac-tip|chart-tip|ac-seg__pill|ac-dialog|app-md pre|wc-[\w-]+)\b/.test(rule)),
  ).toEqual([]);
});

test("a kit over its budget is refused by name", () => {
  expect(over(BUDGET)).toEqual([]);
  expect(over({ ...BUDGET, script: BUDGET.script + 1 })).toEqual([expect.stringMatching(/^script: /)]);
  expect(sizesOf(kit).font).toBeGreaterThan(0);
});
