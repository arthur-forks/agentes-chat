import { act, fireEvent } from "@testing-library/react";
import { createFakeApi, ORG_ID, seedState } from "../fake-api";
import { renderApp, screen, settle } from "../render";
import { type FakeWorkspaceApp, fakeWorkspaceApp, READY } from "./workspace-apps";

/** Whether the browser counts a press as the person's now. */
export const touches = (isActive: boolean) =>
  Object.defineProperty(navigator, "userActivation", { value: { isActive }, configurable: true });

/** An open app whose page is stood in for: `say` posts as it, `heard` is what it was told. */
export async function openedApp(over: Partial<FakeWorkspaceApp> = {}, state = seedState()) {
  state.openedApps = [fakeWorkspaceApp(over)];
  const app = await renderApp(`/org/${ORG_ID}/apps/orders`, { api: createFakeApi(state) });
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
  return { app, say, post, heard, press, calls, choose, click };
}
export const reply = (id: number, value: unknown) => ({ agentes: 1, type: "reply", id, ok: true, value });
