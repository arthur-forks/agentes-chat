/** The page of `docs/examples/regulatory-process` with a host that answers from memory. */
import { afterEach, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { act, cleanup, fireEvent } from "@testing-library/react";
import { refuse } from "../testing";
import { askedFor, body, press, show, type } from "./around";
import { examplePage } from "./example-page";

const Documents = await examplePage("regulatory-process");
afterEach(cleanup);

const DUE = "2026-12-21T03:00:00.000Z";
const NOBODY = "Nobody came to the page the portal asked a question on";
const listed = { client: "alder", name: "Alder & Söhne", keeper: "u_ana", got: 3, asked: 3, why: null };
const paper = {
  ...{ paper: "city", name: "Service tax certificate", portal: "City hall", account: "city_login" },
  ...{ state: "hand", how: null, why: NOBODY, isAccount: false, tries: 3, at: "2026-12-04T12:00:00.000Z", file: null },
};
const opened = {
  ...{ name: "Birch Bakery", email: "birch@example.com", keeper: "u_rui", due: DUE, isLate: false, state: "hand" },
  papers: [paper],
  ...{ zip: null, draftedBy: null, isAttached: false, mailWhy: null, folder: "a-folder" },
};
const portals = [
  { id: "city", name: "City hall", paper: "Service tax certificate", account: "city_login" },
  { id: "fund", name: "Workers' fund", paper: "Statement of the fund", account: "fund_login" },
];
const client = {
  ...{ id: "birch", name: "Birch Bakery", email: "birch@example.com", keeper: "u_rui" },
  ...{ papers: ["city", "fund"], isActive: true, missing: ["fund"] },
};
const tools = {
  "months.list": { now: "2026-12", missing: 0, months: [{ month: "2026-12", due: DUE, counts: { done: 1, hand: 1 } }] },
  "months.read": {
    ...{ due: DUE, isLate: false, counts: { done: 1, hand: 1 }, came: { itself: 3 }, isMore: false },
    clients: [
      { ...listed, client: "birch", name: "Birch Bakery", state: "hand", got: 0, asked: 1, why: NOBODY },
      { ...listed, state: "done" },
    ],
  },
  "months.open": opened,
  "clients.list": { portals, clients: [client] },
};
const names = { "person u_ana": { name: "Ana Souza" }, "person u_rui": { name: "Rui Lima" } };
const open = { route: "/months/2026-12/birch", tools, names };

test("a month says how far it is and what each client waits for, and a press opens one", async () => {
  const { host } = await show(Documents, { tools, names });
  expect(body().getByText(/1 of 2 drafts ready/)).toBeTruthy();
  expect(body().getAllByText(NOBODY).length).toBeGreaterThan(0);
  await press(body().getAllByText("Birch Bakery")[0] as Element);
  expect(askedFor(host, "go")).toEqual([["/months/2026-12/birch"]]);
});

test("a month begins only once somebody has read what that does", async () => {
  const none = { now: "2026-12", missing: 240, months: [] };
  const { host } = await show(Documents, {
    tools: { ...tools, "months.list": none, "months.start": { month: "2026-12" } },
  });
  await press(body().getByRole("button", { name: "Begin now" }));
  expect(body().getByText(/240 clients will be signed in at their portals/)).toBeTruthy();
  expect(askedFor(host, "call")).toEqual([]);
  await press(body().getByRole("button", { name: "Begin" }));
  expect(askedFor(host, "call")).toEqual([["months.start", {}]]);
});

test("what waits for a person is tried again, its account connected, or left out once confirmed", async () => {
  const { host } = await show(Documents, {
    ...open,
    tools: {
      ...{ ...tools, "months.again": null, "months.leave": null },
      "months.open": { ...opened, papers: [{ ...paper, isAccount: true }] },
    },
  });
  const one = { client: "birch", month: "2026-12", paper: "city" };
  await press(body().getByRole("button", { name: "Connect the account" }));
  expect(askedFor(host, "connect")).toEqual([["city_login"]]);
  await press(body().getByRole("button", { name: "Try again" }));
  const more = body().getByRole("button", { name: "More for Service tax certificate" });
  await act(async () => void fireEvent.pointerDown(more, { button: 0, pointerType: "mouse" }));
  await press(body().getByRole("menuitem", { name: "Leave it out this month" }));
  expect(askedFor(host, "call")).toEqual([["months.again", one]]);
  await press(body().getByRole("button", { name: "Leave it out" }));
  expect(askedFor(host, "call")).toEqual([
    ["months.again", one],
    ["months.leave", one],
  ]);
});

test("without a draft whoever looks can have it in their own mailbox, and reads why the app couldn't", async () => {
  const read = {
    ...opened,
    state: "mail",
    papers: [{ ...paper, state: "got", how: "hand", why: null }],
    mailWhy: "Nobody looks after this client",
  };
  const refused = refuse("app_error", "Google didn't take it", { appCode: "refused" });
  const { host } = await show(Documents, {
    ...open,
    tools: { ...tools, "months.open": read, "months.draft": refused },
  });
  expect(body().getByText("Nobody looks after this client.")).toBeTruthy();
  await press(body().getByRole("button", { name: "Make the draft in my mailbox" }));
  expect(askedFor(host, "call")).toEqual([["months.draft", { client: "birch", month: "2026-12" }]]);
  expect(body().getByText("Google didn't take it")).toBeTruthy();
});

test("a client whose row can't be read is said, and what was pasted stays", async () => {
  const said = "Row 1 wasn't understood: its email isn't right. Nothing was added";
  const { host } = await show(Documents, {
    ...{ route: "/clients", names },
    tools: { ...tools, "clients.paste": refuse("app_error", said, { appCode: "bad_row" }) },
  });
  await press(body().getByRole("button", { name: "Add several" }));
  const box = body().getByLabelText("Clients", { selector: "textarea" }) as HTMLTextAreaElement;
  await type(box, "cedar, Cedar, nowhere");
  await press(body().getByRole("button", { name: "Add them" }));
  expect(askedFor(host, "call")).toEqual([
    ["clients.paste", { rows: "cedar, Cedar, nowhere", keeper: null, papers: ["city", "fund"] }],
  ]);
  expect(body().getByText(said)).toBeTruthy();
  expect(box.value).toBe("cedar, Cedar, nowhere");
});

test("a client's key stays as it is, for their accounts are under it", async () => {
  const { host } = await show(Documents, { route: "/clients", names, tools: { ...tools, "clients.save": null } });
  expect(body().getAllByText("Missing: Workers' fund").length).toBeGreaterThan(0);
  await press(body().getAllByText("Birch Bakery")[0] as Element);
  expect((body().getByLabelText("Key") as HTMLInputElement).disabled).toBe(true);
  await type(body().getByLabelText("Name"), "Birch & Co");
  await press(body().getByRole("button", { name: "Save" }));
  const { missing, ...kept } = client;
  expect(askedFor(host, "call")).toEqual([["clients.save", { ...kept, name: "Birch & Co", isNew: false }]]);
});

test("a client is removed from their own dialog, once it was asked again", async () => {
  const { host } = await show(Documents, { route: "/clients", names, tools: { ...tools, "clients.remove": null } });
  await press(body().getAllByText("Birch Bakery")[0] as Element);
  await press(body().getByRole("button", { name: "Remove client" }));
  expect(askedFor(host, "call")).toEqual([]);
  await press(body().getByRole("button", { name: "Remove client" }));
  expect(askedFor(host, "call")).toEqual([["clients.remove", { client: "birch" }]]);
});
