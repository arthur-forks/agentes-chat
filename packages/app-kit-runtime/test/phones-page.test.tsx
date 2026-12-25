/** The page of the Building guide's example of an account an app holds, as a person pairs a phone on it. */
import { afterEach, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { cleanup } from "@testing-library/react";
import type { ComponentType } from "react";
import { askedFor, body, press, settle, show, type } from "./around";

const guide = await Bun.file(new URL("../../app/skills/accounts.md", import.meta.url)).text();
const [, code = ""] = /```tsx page\.tsx\n([\s\S]*?)```/.exec(guide) ?? [];
// As a build of an app does it: the page is given React and the kit.
const page = await Bun.build({
  entrypoints: ["/app/page.tsx"],
  files: { "/app/page.tsx": code },
  plugins: [
    {
      name: "what an app's page is given",
      setup(build) {
        build.onResolve({ filter: /^(react(\/.+)?|@agenteschat\/app-kit)$/ }, ({ path }) => ({
          path: Bun.resolveSync(path === "@agenteschat/app-kit" ? "../src" : path, import.meta.dir),
          external: true,
        }));
      },
    },
  ],
});
const script = URL.createObjectURL(new Blob([(await page.outputs[0]?.text()) ?? ""], { type: "text/javascript" }));
const Phones = ((await import(script)) as { default: ComponentType }).default;

afterEach(cleanup);

test("a person asks for a code there, reads it beside the phone's name, and sees it paired", async () => {
  const { host } = await show(Phones, { route: "/phones", tools: { numbers: [], pair: null } });
  await type(body().getByRole("textbox", { name: "What the team calls it" }), "Reception");
  await press(body().getByRole("button", { name: "Get a code" }));
  await settle();
  expect(askedFor(host, "call")).toEqual([["pair", { id: "Reception" }]]);
  cleanup();
  const asked = { id: "Reception", code: "4821-7730", phone: null, paired: false };
  await show(Phones, { route: "/phones", tools: { numbers: [asked] } });
  expect(body().getByText("Type this code on the phone: 4821-7730")).toBeTruthy();
  cleanup();
  const paired = { id: "Reception", code: null, phone: "+1 555 0100", paired: true };
  await show(Phones, { route: "/phones", tools: { numbers: [paired] } });
  expect(body().getByText("+1 555 0100")).toBeTruthy();
  expect(body().getByText("Paired")).toBeTruthy();
});
