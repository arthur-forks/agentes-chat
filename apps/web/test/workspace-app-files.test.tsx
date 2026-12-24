import { afterEach, beforeEach, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { ApiError } from "@agenteschat/client";
import { act, cleanup, fireEvent } from "@testing-library/react";
import { fileSaver } from "@/components/artifacts/fileSaver";
import { createFakeApi, ORG_ID, seedState } from "./fake-api";
import { type FakeWorkspaceApp, fakeWorkspaceApp, READY } from "./fakes/workspace-apps";
import { renderApp, screen, settle } from "./render";

const save = fileSaver.save;
let saved: [string, string][] = [];
beforeEach(() => {
  saved = [];
  fileSaver.save = (url, name) => void saved.push([url, name]);
});
afterEach(() => {
  cleanup();
  fileSaver.save = save;
  Reflect.deleteProperty(navigator, "userActivation");
});

/** Whether the browser counts a press as the person's now. */
const touches = (isActive: boolean) =>
  Object.defineProperty(navigator, "userActivation", { value: { isActive }, configurable: true });
const FOLDER = "Zm9sZGVy.c2lnbmVk";
const PHOTO = "cGhvdG8.c2lnbmVk";
const PLAN = "cGxhbg.c2lnbmVk";
const files = {
  [PHOTO]: { name: "photo.png", type: "image/png", size: 2048 },
  [PLAN]: { name: "plan.html", type: "text/html", size: 512 },
};
const a = (name: string, size = 3) => {
  const file = new File(["abc"], name, { type: "text/plain" });
  Object.defineProperty(file, "size", { value: size });
  return file;
};

/** An open app whose page is stood in for: `say` posts as it, `heard` is what it was told. */
async function opened(over: Partial<FakeWorkspaceApp> = {}) {
  const state = seedState({ openedApps: [fakeWorkspaceApp({ files, ...over })] });
  await renderApp(`/org/${ORG_ID}/apps/orders`, { api: createFakeApi(state) });
  await settle(8);
  const heard: Record<string, unknown>[] = [];
  const page = { postMessage: (said: unknown) => typeof said === "string" && heard.push(JSON.parse(said)) };
  const frame = document.querySelector<HTMLIFrameElement>(".app-page__frame > iframe") as HTMLIFrameElement;
  Object.defineProperty(frame, "contentWindow", { value: page, configurable: true });
  const post = async (data: unknown) => {
    await act(async () => window.dispatchEvent(new MessageEvent("message", { data, source: page as never })));
    await settle(6);
  };
  const say = (message: object) => post(JSON.stringify({ agentes: 1, ...message }));
  await post(READY);
  const press = (is = true) => {
    touches(is);
    if (is) fireEvent.pointerOver(frame);
  };
  press();
  const calls = (method: string) => state.calls.filter((c) => c.method === `workspaceApps.${method}`);
  const choose = (...some: File[]) =>
    act(async () => {
      const input = document.querySelector<HTMLInputElement>("[data-upload-input]") as HTMLInputElement;
      fireEvent.change(input, { target: { files: some } });
      await settle(3);
    });
  const click = async (name: string) => {
    await act(async () => void fireEvent.click(screen().getByRole("button", { name })));
    await settle(8);
  };
  return { say, post, heard, press, calls, choose, click };
}
const dialog = () => document.querySelector("[role=dialog]");
const reply = (id: number, value: unknown) => ({ agentes: 1, type: "reply", id, ok: true, value });

test("files a person chooses go to the app once they press Add, and only then does the page hear of them", async () => {
  const { say, heard, calls, choose, click } = await opened();
  await say({ type: "pick", id: 1, to: FOLDER, most: 10 });
  expect(screen().getByRole("dialog", { name: "Adicionar arquivos a Orders" })).toBeTruthy();
  await choose(a("notes.txt"), a("list.txt"));
  expect(screen().getByText("notes.txt")).toBeTruthy();
  expect(calls("addFile")).toEqual([]);
  expect(heard).toEqual([]);
  await click("Remover list.txt");
  await click("Adicionar arquivos");
  expect(calls("addFile").map(({ args }) => args)).toEqual([[ORG_ID, "app-orders", FOLDER, "notes.txt"]]);
  expect(heard).toEqual([reply(1, [expect.objectContaining({ path: "in/notes.txt", size: 3 })])]);
  expect(dialog()).toBeNull();
});

test("closed without adding, the page hears of nothing", async () => {
  const { say, heard, calls, choose, click } = await opened();
  await say({ type: "pick", id: 1, to: FOLDER, most: 10 });
  await choose(a("notes.txt"));
  await click("Cancelar");
  expect(heard).toEqual([reply(1, null)]);
  expect(calls("addFile")).toEqual([]);
});

test("a screenshot is pasted, and what is too large or one too many is said", async () => {
  const { say } = await opened();
  await say({ type: "pick", id: 1, to: FOLDER, most: 2 });
  const paste = new Event("paste", { bubbles: true, cancelable: true });
  const some = [a("shot.png"), a("film.mov", 300 * 1024 * 1024), a("b.txt"), a("c.txt")];
  Object.defineProperty(paste, "clipboardData", { value: { files: some } });
  await act(async () => void document.dispatchEvent(paste));
  expect(screen().getByText("shot.png")).toBeTruthy();
  expect(screen().queryByText("c.txt")).toBeNull();
  expect(screen().getByText(/film\.mov/).textContent).toContain("256");
  expect(screen().getByText("Escolha no máximo 2 arquivos.")).toBeTruthy();
});

test("one that failed says why, and goes again with the others kept", async () => {
  let isFull = true;
  const { say, heard, choose, click } = await opened({
    takes: async (file, { onceSent }) => {
      if (file.name === "b.txt" && isFull) throw new ApiError(409, "workspace_app.paused", "");
      await onceSent?.();
      return { path: `in/${file.name}`, name: file.name, type: file.type, size: file.size };
    },
  });
  await say({ type: "pick", id: 1, to: FOLDER, most: 10 });
  await choose(a("a.txt"), a("b.txt"));
  await click("Adicionar arquivos");
  expect(heard).toEqual([]);
  isFull = false;
  await click("Tentar de novo");
  expect((heard[0]?.value as { path: string }[] | undefined)?.map(({ path }) => path)).toEqual([
    "in/a.txt",
    "in/b.txt",
  ]);
});

test("a page opens no picker without a press, and only one dialog for files it says were dropped", async () => {
  const { say, post, heard, press, click } = await opened();
  press(false);
  await say({ type: "pick", id: 1, to: FOLDER, most: 10 });
  expect(dialog()).toBeNull();
  const drop = (id: number) => post({ agentes: 1, type: "pick", id, to: FOLDER, most: 10, files: [a("drop.txt")] });
  await drop(2);
  expect(screen().getByText("drop.txt")).toBeTruthy();
  await click("Cancelar");
  press(false);
  await drop(3);
  expect(dialog()).toBeNull();
  expect(heard).toEqual([reply(1, null), reply(2, null), reply(3, null)]);
  // Somebody drags files over the window: what comes next is theirs.
  const drag = new Event("dragenter", { bubbles: true });
  Object.defineProperty(drag, "dataTransfer", { value: { types: ["Files"] } });
  window.dispatchEvent(drag);
  await drop(4);
  expect(dialog()).not.toBeNull();
});

test("a picture opens in the product's viewer, and a page a person was given only downloads", async () => {
  const { say, press, click } = await opened();
  press(false);
  await say({ type: "file", ref: PHOTO, to: "open" });
  expect(dialog()).toBeNull();
  press();
  await say({ type: "file", ref: PHOTO, to: "open" });
  expect(screen().getByRole("dialog", { name: "photo.png" })).toBeTruthy();
  await click("Fechar");
  press();
  await say({ type: "file", ref: PLAN, to: "open" });
  expect(screen().getByRole("dialog", { name: "plan.html" }).querySelector("iframe, img")).toBeNull();
  press();
  await say({ type: "file", ref: PLAN, to: "download" });
  expect(saved).toEqual([[`/api/app/files/app-orders/${PLAN}`, "plan.html"]]);
});

test("one whose hour is over, or that a page made up, says to open the app again", async () => {
  const { say } = await opened();
  await say({ type: "file", ref: "bWFkZQ.dXA", to: "open" });
  expect(dialog()).toBeNull();
  expect(screen().getByText("A página mostrou isto há tempo demais. Abra o app de novo.")).toBeTruthy();
});
