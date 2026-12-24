/** The page of `docs/examples/whatsapp-inbox` with a host that answers from memory: what the team can and can't do on it. */
import { afterEach, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { cleanup } from "@testing-library/react";
import type { ComponentType } from "react";
import { refuse } from "../testing";
import { askedFor, body, press, settle, show, type } from "./around";

// As a build of an app does it: the page's own folder has no packages, and is given React and the kit.
const page = await Bun.build({
  entrypoints: [new URL("../../../docs/examples/whatsapp-inbox/page.tsx", import.meta.url).pathname],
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
const Inbox = ((await import(script)) as { default: ComponentType }).default;

afterEach(cleanup);

const HOUR = 3_600_000;
const inHours = (hours: number) => new Date(Date.now() + hours * HOUR).toISOString();
const asked = {
  ...{ id: "7", incoming: true, text: "Is it on its way?", at: inHours(-1), late: null, state: null, problem: null },
  ...{ by: null, sentAgain: false },
};
const answered = { ...asked, id: "8", incoming: false, text: "Yes", by: "Ana Souza" };
const accounts = { meta_app: "connected", number: "connected" };
const setup = { accounts, number: "+1 555-010-0000", name: "Example Shop", on: true, heard: true };
const tools = (messages: object[], until = inHours(23)) => ({
  "inbox.list": { waiting: 0, conversations: [], more: false },
  "inbox.read": {
    conversation: { id: "1", name: "Ada Example", number: "15550100001", waiting: true, until },
    ...{ messages, earlier: false, seen: "9" },
  },
  "setup.state": setup,
});
const button = (name: string) => body().queryByRole("button", { name });

test("an answer goes with what its writer had read, stays in the field when it fails, and is then the same one again", async () => {
  const { host } = await show(Inbox, { route: "/inbox/1", tools: tools([asked]) });
  host.set("inbox.answer", refuse("app_error", "Too late"));
  const field = () => body().getByRole("textbox", { name: "Your answer" }) as HTMLTextAreaElement;
  await type(field(), "It is");
  await press(button("Send") as Element);
  await settle();
  const said = { conversation: "1", text: "It is", seen: "9", attempt: expect.any(String) };
  expect(askedFor(host, "call")).toEqual([["inbox.answer", said]]);
  expect(field().value).toBe("It is");
  expect(body().getByText("Too late")).toBeTruthy();
  host.set("inbox.answer", { id: "8" });
  await press(button("Send") as Element);
  await settle();
  expect(field().value).toBe("");
  // The next one is another, though it says the same.
  await type(field(), "It is");
  await press(button("Send") as Element);
  await settle();
  const [one, same, other] = askedFor(host, "call").map(([, input]) => (input as { attempt: string }).attempt);
  expect(same).toBe(one as string);
  expect(other).not.toBe(one as string);
});

test("24 hours after the person last wrote there is nothing to answer with, and it says why", async () => {
  await show(Inbox, { route: "/inbox/1", tools: tools([asked], inHours(-1)) });
  expect(body().queryByRole("textbox", { name: "Your answer" })).toBeNull();
  expect(body().getByText("WhatsApp takes no answer now")).toBeTruthy();
});

test("one that may have arrived is sent again only after a warning, one that didn't at once", async () => {
  const both = [
    { ...answered, state: "unsure" },
    { ...answered, id: "9", state: "failed", problem: "Message undeliverable" },
  ];
  const { host } = await show(Inbox, { route: "/inbox/1", tools: { ...tools(both), "inbox.again": { id: "10" } } });
  const [unsure, failed] = body().getAllByRole("button", { name: "Send again" });
  await press(failed as Element);
  expect(askedFor(host, "call")).toEqual([["inbox.again", { message: "9", seen: "9" }]]);
  await press(unsure as Element);
  expect(askedFor(host, "call")).toHaveLength(1);
  expect(body().getByText(/they get the same text twice/)).toBeTruthy();
});

test("whoever only uses the app reads how the number is set up, and is offered no way to change it", async () => {
  const of = (level: "use" | "edit") => ({
    ...{ route: "/setup", tools: tools([]), viewer: { id: "u_ana", name: "Ana Souza", level } },
  });
  await show(Inbox, of("use"));
  expect([button("Connect the number again"), button("Turn on again")]).toEqual([null, null]);
  cleanup();
  await show(Inbox, of("edit"));
  expect([button("Connect the number again"), button("Turn on again")]).not.toContain(null);
});

test("a token Meta no longer takes is said where the team answers, and not only on the setup page", async () => {
  const broken = { ...setup, accounts: { ...accounts, number: "broken" } };
  await show(Inbox, { route: "/", tools: { ...tools([]), "setup.state": broken } });
  expect(body().getByText(/No answer goes out/)).toBeTruthy();
});
