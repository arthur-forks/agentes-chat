import { afterEach, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { useCall, useRoute, useWatch } from "@agenteschat/app-kit-runtime";
import { bridge, hearErrors } from "@agenteschat/app-kit-runtime/bridge";
import type { PageHost } from "@agenteschat/app-kit-runtime/host";
import { KitPage } from "@agenteschat/app-kit-runtime/page";
import { kitText } from "@agenteschat/app-kit-runtime/text";
import type { AppPageAnswer } from "@agenteschat/client";
import { AppBridge } from "@agenteschat/client/lib/workspace-app-bridge";
import { en } from "@agenteschat/i18n";
import { act, cleanup, fireEvent, render, within } from "@testing-library/react";
import { settle } from "./render";

afterEach(() => {
  cleanup();
  delete window.ReactNativeWebView;
  delete window.__agentesHost;
});

/**
 * The kit's own end of the Bridge against the host's, with nothing between them but the text they pass: over the phone's
 * web view, the one of the two ways that has no frame.
 */
test("a page drawn with the kit reads, writes, moves and is refused through the host", async () => {
  let rows = ["Tea"];
  const answer = (tool: string): AppPageAnswer => {
    if (tool === "wipe") return { ok: false, error: { code: "paused", retryable: false } };
    if (tool === "add") rows = [...rows, "Rice"];
    return { ok: true, value: rows };
  };
  const reports: unknown[] = [];
  const told = { route: "/", look: { theme: "light", accent: null }, standing: { state: "live" }, inset: 0 } as const;
  const host = new AppBridge(
    {
      post: (text) => queueMicrotask(() => window.__agentesHost?.(text)),
      call: async ({ tool }) => answer(tool),
      say: ({ code }) => `Refused: ${code}`,
      ready: () => {},
      go: (route) => host.update({ route }),
      back: () => {},
      dim: () => {},
      copy: () => {},
      open: () => {},
      report: (error) => void reports.push(error),
    },
    { ...told },
    new Set(["list"]),
  );
  window.ReactNativeWebView = { postMessage: (text) => queueMicrotask(() => host.hear(text)) };

  hearErrors();
  const page: PageHost = bridge({
    ...told,
    viewer: { id: "u1", name: "Ana", level: "use" },
    language: "en",
    appLanguage: "en",
    reads: ["list"],
    text: kitText(en, {}),
  });
  const Page = () => {
    const list = useWatch("list" as never, {} as never) as { data?: string[] };
    const add = useCall("add" as never) as unknown as { run: (input: object) => Promise<unknown> };
    const wipe = useCall("wipe" as never) as unknown as { run: (input: object) => Promise<unknown> };
    const { route, go } = useRoute();
    return (
      <>
        <p>{`${route}: ${list.data?.join(", ") ?? "nothing"}`}</p>
        <button type="button" onClick={() => void add.run({})}>
          Add
        </button>
        <button type="button" onClick={() => void wipe.run({}).catch(() => {})}>
          Wipe
        </button>
        <button type="button" onClick={() => go("/orders/12")}>
          Open
        </button>
      </>
    );
  };
  const drawn = render(
    <KitPage host={page}>
      <Page />
    </KitPage>,
  );
  const body = within(drawn.baseElement as HTMLElement);
  const press = async (name: string) => {
    await act(async () => void fireEvent.click(body.getByRole("button", { name })));
    await settle(4);
  };
  await settle(4);
  expect(body.getByText("/: Tea")).toBeTruthy();
  await press("Add");
  // The Watch was read a moment ago: again a second after.
  await act(async () => void (await Bun.sleep(1000)));
  await settle(4);
  expect(body.getByText("/: Tea, Rice")).toBeTruthy();
  await press("Open");
  expect(body.getByText("/orders/12: Tea, Rice")).toBeTruthy();
  await press("Wipe");
  expect(body.getAllByText("Refused: paused").length).toBeGreaterThan(0);
  window.dispatchEvent(new ErrorEvent("error", { error: new Error("boom"), message: "boom" }));
  await settle(2);
  expect(reports).toMatchObject([{ kind: "code", message: "boom" }]);
});
