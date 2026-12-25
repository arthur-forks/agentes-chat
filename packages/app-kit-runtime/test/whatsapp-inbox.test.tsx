/** The page of `docs/examples/whatsapp-inbox` with a host that answers from memory: what the team can and can't do on it. */
import { afterEach, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { act, cleanup, fireEvent } from "@testing-library/react";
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
        const KIT = { "@agenteschat/app-kit": "../src", "@agenteschat/app-kit/files": "../src/pieces/files.tsx" };
        build.onResolve({ filter: /^(react(\/.+)?|@agenteschat\/app-kit(\/files)?)$/ }, ({ path }) => ({
          path: Bun.resolveSync(KIT[path as keyof typeof KIT] ?? path, import.meta.dir),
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
  ...{ by: null, sentAgain: false, file: null },
};
const answered = { ...asked, id: "8", incoming: false, text: "Yes", by: "Ana Souza" };
const accounts = { meta_app: "connected", number: "connected" };
const setup = { accounts, number: "+1 555-010-0000", name: "Example Shop", on: true, heard: true };
const ANA = { id: "u_ana", name: "Ana Souza" };
const tools = (messages: object[], until = inHours(23), has: object | null = null) => ({
  "inbox.list": { waiting: 0, conversations: [], more: false },
  "inbox.read": {
    conversation: { id: "1", name: "Ada Example", number: "15550100001", waiting: true, has, until },
    ...{ messages, earlier: false, seen: "9", addTo: "f1" },
  },
  "duty.who": { people: [] },
  "setup.state": setup,
});
const button = (name: string) => body().queryByRole("button", { name });
const field = () => body().getByRole("textbox", { name: "Your answer" }) as HTMLTextAreaElement;

test("an answer goes with what its writer had read, stays in the field when it fails, and is then the same one again", async () => {
  const { host } = await show(Inbox, { route: "/inbox/1", tools: tools([asked]) });
  host.set("inbox.answer", refuse("app_error", "Too late"));
  await type(field(), "It is");
  await press(button("Send") as Element);
  await settle();
  const said = { conversation: "1", text: "It is", files: [], seen: "9", attempt: expect.any(String) };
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
  expect(body().getByText(/they get the same message twice/)).toBeTruthy();
});

test("whoever only uses the app reads how the number is set up, and is offered no way to change it", async () => {
  const of = (level: "use" | "edit") => ({
    ...{ route: "/setup", tools: tools([]), viewer: { ...ANA, level } },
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

/** What the app says of a file somebody added, as the app's `inbox.added` does. */
const lookAt = (kindOf: (path: string) => string | null) => (input: unknown) => ({
  files: (input as { paths: string[] }).paths.map((path) => ({
    ...{ path, kind: kindOf(path), kept: { ref: `r_${path}`, name: path, type: "image/png", size: 9 } },
  })),
});
const addedFile = (path: string, type = "image/png") => ({ path, name: path, type, size: 9 });
const pasted = () => {
  const files = [new File(["shot"], "shot.png", { type: "image/png" })];
  return act(async () => void fireEvent.paste(field(), { clipboardData: { files, types: ["Files"] } }));
};

test("a screenshot pasted into the answer goes with its words, and stays with them when the answer fails", async () => {
  const { host } = await show(Inbox, {
    ...{ route: "/inbox/1", files: () => [addedFile("shot.png")] },
    tools: { ...tools([asked]), "inbox.added": lookAt(() => "image") },
  });
  host.set("inbox.answer", refuse("app_error", "Too late"));
  await type(field(), "Like this");
  await pasted();
  expect(askedFor(host, "pick")).toEqual([[{ to: "f1", most: 10 }, ["shot.png"]]]);
  expect(field().value).toBe("Like this");
  await press(button("Send") as Element);
  await settle();
  expect(askedFor(host, "call")).toMatchObject([["inbox.answer", { text: "Like this", files: ["shot.png"] }]]);
  expect(button("Remove shot.png")).toBeTruthy();
  // The same with one file less is another answer.
  await press(button("Remove shot.png") as Element);
  host.set("inbox.answer", { id: "8" });
  await press(button("Send") as Element);
  await settle();
  const [first, second] = askedFor(host, "call").map(([, input]) => input as { files: string[]; attempt: string });
  expect(second?.files).toEqual([]);
  expect(second?.attempt).not.toBe(first?.attempt as string);
  expect(field().value).toBe("");
});

test("a recording alone can be sent, and one that a phone cut in two goes whole", async () => {
  const parts = [addedFile("one.m4a", "audio/mp4"), addedFile("two.m4a", "audio/mp4")];
  const { host } = await show(Inbox, {
    ...{ route: "/inbox/1", files: () => parts.map((part) => ({ ...part, seconds: 3 })) },
    tools: { ...tools([asked]), "inbox.answer": { id: "8" }, "inbox.added": lookAt(() => "audio") },
  });
  expect(button("Send")?.hasAttribute("disabled")).toBe(true);
  await press(button("Record a voice message") as Element);
  await settle();
  await press(button("Send") as Element);
  await settle();
  expect(askedFor(host, "call")).toMatchObject([["inbox.answer", { text: "", files: ["one.m4a", "two.m4a"] }]]);
  expect(button("Remove one.m4a")).toBeNull();
});

test("a file WhatsApp takes none that large of holds the answer back until it is removed", async () => {
  await show(Inbox, {
    ...{ route: "/inbox/1", files: () => [addedFile("film.mp4", "video/mp4")] },
    tools: { ...tools([asked]), "inbox.added": lookAt(() => null) },
  });
  await type(field(), "The film");
  await pasted();
  await settle();
  expect(body().getByText("WhatsApp takes no file over 100 MB")).toBeTruthy();
  expect(button("Send")?.hasAttribute("disabled")).toBe(true);
  await press(button("Remove film.mp4") as Element);
  expect(button("Send")?.hasAttribute("disabled")).toBe(false);
});

test("a file that didn't come says why and is fetched again, and one on its way offers nothing", async () => {
  const lost = { kind: "image", name: "picture.jpg", kept: null, problem: "Its time is over.", again: true };
  const coming = { ...lost, kind: "document", name: "invoice.pdf", problem: null, again: false };
  const both = [
    { ...asked, text: "", file: lost },
    { ...asked, id: "8", text: "", file: coming },
  ];
  const { host } = await show(Inbox, { route: "/inbox/1", tools: { ...tools(both), "inbox.fetch": null } });
  expect(body().getByText("Picture isn't here. Its time is over.")).toBeTruthy();
  expect(body().getByText("invoice.pdf is on its way.")).toBeTruthy();
  const again = body().getAllByRole("button", { name: "Fetch it again" });
  expect(again).toHaveLength(1);
  await press(again[0] as Element);
  expect(askedFor(host, "call")).toEqual([["inbox.fetch", { message: "7" }]]);
});

test("a conversation somebody has says whose it is, and only who has it lets it go", async () => {
  const of = (has: object) => ({
    ...{ route: "/inbox/1", viewer: { ...ANA, level: "use" as const } },
    tools: { ...tools([asked], inHours(23), has), "inbox.take": null },
  });
  const other = await show(Inbox, of({ id: "u_bia", name: "Bia Lima" }));
  expect(body().getByText("+15550100001 · Bia Lima has it")).toBeTruthy();
  await press(button("Take it") as Element);
  expect(askedFor(other.host, "call")).toEqual([["inbox.take", { conversation: "1", take: true }]]);
  cleanup();
  const own = await show(Inbox, of(ANA));
  expect(body().getByText("+15550100001 · You have it")).toBeTruthy();
  await press(button("Let it go") as Element);
  expect(askedFor(own.host, "call")).toEqual([["inbox.take", { conversation: "1", take: false }]]);
});

test("the list says who is on duty, and lets whoever looks go on it and off it", async () => {
  const of = (people: object[]) => ({
    ...{ route: "/", viewer: { ...ANA, level: "use" as const } },
    tools: { ...tools([]), "duty.who": { people }, "duty.set": null },
  });
  const nobody = await show(Inbox, of([]));
  expect(body().getByText("Nobody is on duty")).toBeTruthy();
  await press(button("Go on duty") as Element);
  expect(askedFor(nobody.host, "call")).toEqual([["duty.set", { on: true }]]);
  cleanup();
  const both = await show(Inbox, of([{ id: "u_bia", name: "Bia Lima" }, ANA]));
  expect(body().getByText("On duty: you, Bia Lima")).toBeTruthy();
  await press(button("End my duty") as Element);
  expect(askedFor(both.host, "call")).toEqual([["duty.set", { on: false }]]);
});
