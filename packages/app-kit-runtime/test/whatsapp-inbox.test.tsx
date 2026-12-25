/** The page of `docs/examples/whatsapp-inbox` with a host that answers from memory: what the team can and can't do on it. */
import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { act, cleanup, fireEvent } from "@testing-library/react";
import { refuse } from "../testing";
import { askedFor, body, press, settle, show, type } from "./around";
import { examplePage } from "./example-page";

const Inbox = await examplePage("whatsapp-inbox");

afterEach(cleanup);

const HOUR = 3_600_000;
const inHours = (hours: number) => new Date(Date.now() + hours * HOUR).toISOString();
const asked = {
  ...{ id: "7", incoming: true, text: "Is it on its way?", at: inHours(-1), late: null, state: null, problem: null },
  ...{ by: null, sentAgain: false, file: null },
};
const answered = { ...asked, id: "8", incoming: false, text: "Yes", by: "Ana Souza" };
const accounts = { meta_app: "connected", number: "connected" };
const setup = { accounts, number: "+1 555-010-0000", name: "Example Shop", on: true, heard: true, phone: null };
const ANA = { id: "u_ana", name: "Ana Souza" };
const tools = (messages: object[], until = inHours(23), has: object | null = null) => ({
  "inbox.list": { waiting: 0, conversations: [], more: false },
  "inbox.read": {
    conversation: {
      id: "1",
      name: "Ada Example",
      number: "15550100001",
      waiting: true,
      has,
      until,
      way: "meta",
      paired: false,
    },
    ...{ messages, earlier: false, seen: "9", addTo: "f1", draft: null },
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
    ...{ route: "/setup/meta", tools: tools([]), viewer: { ...ANA, level } },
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

const paired = {
  ...{ number: "15550100000", name: "Example Shop", state: "paired", wasPaired: true, code: null, codeUntil: null },
  ...{ problem: null, downSince: null, history: { left: 0, lost: 0 } },
};
const byPhone = (phone: object | null, on = false) => ({ ...tools([]), "setup.state": { ...setup, on, phone } });

test("whoever pairs a phone is told first what this way risks, and then reads the code to type", async () => {
  const at = { route: "/setup/phone", viewer: { ...ANA, level: "edit" as const } };
  const { host } = await show(Inbox, { ...at, tools: { ...byPhone(null), "phone.pair": null } });
  expect(body().getByText(/may block a number that uses it/)).toBeTruthy();
  await type(body().getByRole("textbox", { name: "Number" }), "+1 555 010 0000");
  await press(button("Get a code") as Element);
  expect(askedFor(host, "call")).toEqual([["phone.pair", { number: "+1 555 010 0000" }]]);
  cleanup();
  const asked = { ...paired, state: "asked", wasPaired: false, code: "ABCD2345", codeUntil: inHours(0.05) };
  await show(Inbox, { ...at, tools: byPhone(asked) });
  expect(body().getByText("ABCD-2345")).toBeTruthy();
});

test("whoever only uses the app sees that a phone is being paired, and can neither pair nor disconnect one", async () => {
  const of = (phone: object | null) => ({
    ...{ route: "/setup/phone", tools: byPhone(phone), viewer: { ...ANA, level: "use" as const } },
  });
  await show(Inbox, of(null));
  expect(button("Get a code")).toBeNull();
  cleanup();
  await show(Inbox, of({ ...paired, state: "asked", code: null }));
  expect([body().queryByText("Somebody is pairing it now") !== null, button("Cancel")]).toEqual([true, null]);
  cleanup();
  await show(Inbox, of(paired));
  expect(button("Disconnect")).toBeNull();
});

test("a phone is disconnected only once asked twice, and one that can't be signed out can be forgotten", async () => {
  const at = { route: "/setup/phone", viewer: { ...ANA, level: "edit" as const } };
  const { host } = await show(Inbox, { ...at, tools: { ...byPhone(paired), "phone.unpair": null } });
  await press(button("Disconnect") as Element);
  expect(askedFor(host, "call")).toEqual([]);
  await press(body().getAllByRole("button", { name: "Disconnect" }).at(-1) as Element);
  expect(askedFor(host, "call")).toEqual([["phone.unpair", {}]]);
  cleanup();
  const leaving = await show(Inbox, {
    ...at,
    tools: { ...byPhone({ ...paired, state: "leaving" }), "phone.forget": null },
  });
  await press(button("I removed it on the phone") as Element);
  expect(askedFor(leaving.host, "call")).toEqual([["phone.forget", {}]]);
});

test("the team reads where it answers that the phone is away, or has to be paired again", async () => {
  await show(Inbox, { route: "/", tools: byPhone({ ...paired, downSince: inHours(-1) }) });
  expect(body().getByText("WhatsApp can't be reached")).toBeTruthy();
  cleanup();
  const problem = "The phone removed this app from its linked devices";
  await show(Inbox, { route: "/", tools: byPhone({ ...paired, state: "over", problem }) });
  expect(body().getByText(/removed this app from its linked devices\. Nothing comes in/)).toBeTruthy();
  cleanup();
  // Nobody typed the code: there was nothing yet to answer by.
  await show(Inbox, { route: "/", tools: byPhone({ ...paired, state: "over", wasPaired: false, problem }) });
  expect(body().queryByText("The phone needs pairing again")).toBeNull();
});

test("by the phone an answer has no end of time, and without it there is nothing to answer with", async () => {
  const of = (isPaired: boolean) => {
    const its = tools([asked]);
    const conversation = { ...its["inbox.read"].conversation, way: "phone", until: null, paired: isPaired };
    return { route: "/inbox/1", tools: { ...its, "inbox.read": { ...its["inbox.read"], conversation } } };
  };
  await show(Inbox, of(true));
  expect(field()).toBeTruthy();
  expect(body().queryByText(/WhatsApp takes answers until/)).toBeNull();
  cleanup();
  await show(Inbox, of(false));
  expect(body().queryByRole("textbox", { name: "Your answer" })).toBeNull();
  expect(body().getByText("The phone they wrote to isn't paired")).toBeTruthy();
});

describe("a draft of an agent's", () => {
  const drafted = { id: "3", state: "ready", text: "It leaves today.", note: "Whether it leaves today", old: false };
  const withDraft = (draft: object | null) => {
    const all = tools([asked]);
    return { ...all, "inbox.read": { ...all["inbox.read"], draft }, "draft.ask": null, "draft.drop": null };
  };
  const shows = async (host: Awaited<ReturnType<typeof show>>["host"], draft: object | null) => {
    host.set("inbox.read", withDraft(draft)["inbox.read"]);
    await act(() => host.refresh("inbox.read"));
  };

  test("lands in the empty field, says what to check, and goes out only as the person sends it", async () => {
    const { host } = await show(Inbox, { route: "/inbox/1", tools: withDraft(null) });
    await press(button("Draft an answer") as Element);
    await shows(host, { ...drafted, state: "asked", text: "", note: null });
    expect(body().getByText("An agent is drafting an answer")).toBeTruthy();
    await shows(host, drafted);
    expect(field().value).toBe("It leaves today.");
    expect(body().getByText("Check first: Whether it leaves today.")).toBeTruthy();
    expect(askedFor(host, "call").map(([tool]) => tool)).toEqual(["draft.ask"]);
    await type(field(), "It leaves tomorrow.");
    host.set("inbox.answer", { id: "8" });
    await press(button("Send") as Element);
    expect(askedFor(host, "call").at(-1)).toMatchObject(["inbox.answer", { text: "It leaves tomorrow." }]);
    // Until the answer's own read comes, the old draft doesn't come back.
    expect(field().value).toBe("");
  });

  test("never takes the place of what the person wrote unless they say so", async () => {
    const { host } = await show(Inbox, { route: "/inbox/1", tools: withDraft(null) });
    await type(field(), "Let me look");
    await shows(host, drafted);
    expect(field().value).toBe("Let me look");
    await press(button("Put it in place of yours") as Element);
    expect(field().value).toBe("It leaves today.");
    await press(button("Discard it") as Element);
    expect(field().value).toBe("");
    expect(askedFor(host, "call")).toEqual([["draft.drop", { conversation: "1" }]]);
  });
});
