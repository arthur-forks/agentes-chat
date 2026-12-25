import { afterEach, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { APP_PAGE_NAMES } from "@agenteschat/adapters/app-guards";
import { useCall, useRoute, useViewer, useWatch } from "@agenteschat/app-kit-runtime";
import { bridge, hearErrors } from "@agenteschat/app-kit-runtime/bridge";
import type { PageHost } from "@agenteschat/app-kit-runtime/host";
import { KitPage } from "@agenteschat/app-kit-runtime/page";
import { kitText } from "@agenteschat/app-kit-runtime/text";
import { Person, PersonPicker, Thing } from "@agenteschat/app-kit-runtime/things";
import type { AppPageAnswer } from "@agenteschat/client";
import { AppBridge, type AppBridgeHost } from "@agenteschat/client/lib/workspace-app-bridge";
import { en } from "@agenteschat/i18n";
import { act, cleanup, fireEvent, render, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { settle } from "./render";

afterEach(async () => {
  cleanup();
  // The page that went says so a moment later, to its own host and not to the next test's.
  await Bun.sleep(1);
  delete window.ReactNativeWebView;
  delete window.__agentesHost;
});

/**
 * The kit's own end of the Bridge against the host's, with nothing between them but the text they pass: over the phone's
 * web view, the one of the two ways that has no frame.
 */
function wired(call: AppBridgeHost["call"], page: () => ReactNode, more: Partial<AppBridgeHost> = {}) {
  const reports: unknown[] = [];
  const told = { route: "/", look: { theme: "light", accent: null }, standing: { state: "live" }, inset: 0 } as const;
  const host = new AppBridge(
    {
      post: (text) => queueMicrotask(() => window.__agentesHost?.(text)),
      call,
      say: ({ code }) => `Refused: ${code}`,
      ready: () => {},
      go: (route) => host.update({ route }),
      back: () => {},
      dim: () => {},
      copy: () => {},
      open: () => {},
      connect: () => {},
      review: () => {},
      file: () => {},
      pick: async () => null,
      picture: async () => ({ ok: true, value: null }),
      length: async () => ({ ok: true, value: null }),
      sound: () => {},
      rects: () => {},
      marked: () => {},
      record: async () => null,
      names: async (things) => ({ ok: true, value: things.map(() => null) }),
      people: async () => ({ ok: true, value: { people: [], more: false } }),
      report: (error) => void reports.push(error),
      ...more,
    },
    { ...told, level: "edit" },
    new Set(["list"]),
  );
  window.ReactNativeWebView = { postMessage: (text) => queueMicrotask(() => host.hear(text)) };
  hearErrors();
  const pageHost: PageHost = bridge({
    ...told,
    viewer: { id: "u1", name: "Ana", level: "edit" },
    language: "en",
    appLanguage: "en",
    reads: ["list"],
    text: kitText(en, {}),
  });
  const Page = page;
  const drawn = render(
    <KitPage host={pageHost}>
      <Page />
    </KitPage>,
  );
  const body = within(drawn.baseElement as HTMLElement);
  const press = async (name: string) => {
    await act(async () => void fireEvent.click(body.getByRole("button", { name })));
    await settle(4);
  };
  return { host, body, press, reports };
}
const aSecond = async () => {
  await act(async () => void (await Bun.sleep(1000)));
  await settle(4);
};

test("a page drawn with the kit reads, writes, moves and is refused through the host", async () => {
  let rows = ["Tea"];
  const answer = (tool: string): AppPageAnswer => {
    if (tool === "wipe") return { ok: false, error: { code: "paused", retryable: false } };
    if (tool === "add") rows = [...rows, "Rice"];
    return { ok: true, value: rows };
  };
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
  const { body, press, reports } = wired(async ({ tool }) => answer(tool), Page);
  await settle(4);
  expect(body.getByText("/: Tea")).toBeTruthy();
  await press("Add");
  // The Watch was read a moment ago: again a second after.
  await aSecond();
  expect(body.getByText("/: Tea, Rice")).toBeTruthy();
  await press("Open");
  expect(body.getByText("/orders/12: Tea, Rice")).toBeTruthy();
  await press("Wipe");
  expect(body.getAllByText("Refused: paused").length).toBeGreaterThan(0);
  window.dispatchEvent(new ErrorEvent("error", { error: new Error("boom"), message: "boom" }));
  await settle(2);
  expect(reports).toMatchObject([{ kind: "code", message: "boom" }]);
});

test("the page hears that the person may do something else now, and keeps what they typed", async () => {
  const { host, body } = wired(
    async () => ({ ok: true, value: null }),
    () => {
      const { name, level } = useViewer();
      return (
        <>
          <p>{`${name}: ${level}`}</p>
          <input aria-label="Note" />
        </>
      );
    },
  );
  await settle(4);
  const note = body.getByRole("textbox", { name: "Note" }) as HTMLInputElement;
  fireEvent.change(note, { target: { value: "two boxes" } });
  expect(body.getByText("Ana: edit")).toBeTruthy();
  await act(async () => host.update({ level: "use" }));
  await settle(4);
  expect(body.getByText("Ana: use")).toBeTruthy();
  expect(note.value).toBe("two boxes");
});

test("a change shown before it lands stays once it does, and is taken back when it fails", async () => {
  const rows = ["Tea"];
  const ends: ((lands: boolean) => void)[] = [];
  const call: AppBridgeHost["call"] = async ({ tool, input, watches = [] }) => {
    if (tool === "list") return { ok: true, value: [...rows], seen: `v1.${rows.length}` };
    const lands = await new Promise<boolean>((end) => void ends.push(end));
    if (!lands) return { ok: false, error: { code: "sql_error", retryable: false } };
    rows.push((input as { name: string }).name);
    return { ok: true, value: "done", stale: watches.map(({ id }) => id) };
  };
  const { body, press } = wired(call, () => {
    const list = useWatch("list" as never, {} as never) as { data?: string[] };
    const add = useCall(
      "add" as never,
      {
        update: (input: { name: string }, lay: (tool: string, change: (data: string[]) => string[]) => void) =>
          lay("list", (data) => [...data, input.name]),
      } as never,
    ) as unknown as { run: (input: object) => Promise<unknown>; error: { message: string } | null };
    return (
      <>
        <p>{list.data?.join(", ") ?? "nothing"}</p>
        <p>{add.error?.message}</p>
        {["Rice", "Salt"].map((name) => (
          <button type="button" key={name} onClick={() => void add.run({ name }).catch(() => {})}>
            {name}
          </button>
        ))}
      </>
    );
  });
  const end = async (lands: boolean) => {
    await act(async () => ends.shift()?.(lands));
    await aSecond();
  };
  await aSecond();
  await press("Rice");
  expect(body.getByText("Tea, Rice")).toBeTruthy();
  await end(false);
  expect(body.getByText("Tea")).toBeTruthy();
  expect(body.getByText("Refused: sql_error")).toBeTruthy();
  await press("Salt");
  expect(body.getByText("Tea, Salt")).toBeTruthy();
  await end(true);
  expect(body.getByText("Tea, Salt")).toBeTruthy();
});

test("what can't be sent is refused in the person's words, and its error goes to the app's builder", async () => {
  const asked: string[] = [];
  const Page = () => {
    const add = useCall("add" as never) as unknown as {
      run: (input: object) => Promise<unknown>;
      error: { message: string } | null;
    };
    return (
      <>
        <p>{add.error?.message ?? "nothing"}</p>
        <button type="button" onClick={() => void add.run({ size: 1n })}>
          Add
        </button>
      </>
    );
  };
  const call: AppBridgeHost["call"] = async ({ tool }) => {
    asked.push(tool);
    return { ok: true, value: null };
  };
  const { body, press, reports } = wired(call, Page);
  await settle(4);
  await press("Add");
  expect(body.getByText("Refused: invalid_input")).toBeTruthy();
  expect(asked).toEqual([]);
  expect(reports).toMatchObject([{ kind: "code", message: expect.stringContaining("BigInt") }]);
});

test("the ids that a page holds are drawn by the names its host gives, each to its own", async () => {
  const names: Record<string, string> = { u1: "Bia Lima", c1: "orders" };
  // More than the host names at once.
  const many = Array.from({ length: APP_PAGE_NAMES + 9 }, (_, i) => `f${String(i)}`);
  for (const id of many) names[id] = `file ${id}`;
  const Page = () => (
    <>
      <Person id="u1" />
      <Thing kind="channel" id="c9" />
      <Thing kind="channel" id="c1" />
      <Person id="u9" />
      {many.map((id) => (
        <Thing key={id} kind="file" id={id} opens={false} />
      ))}
      <PersonPicker label="Baker" value={null} onChange={() => {}} />
    </>
  );
  const { body, reports } = wired(async () => ({ ok: true, value: null }), Page, {
    names: async (things) => ({ ok: true, value: things.map(({ id }) => (names[id] ? { name: names[id] } : null)) }),
    people: async () => ({ ok: true, value: { people: [{ id: "u1", name: "Bia Lima" }], more: false } }),
  });
  await settle(6);
  expect(body.getAllByRole("button").map((one) => one.textContent)).toEqual([
    "BLBia Lima",
    "A channel",
    "orders",
    "Someone",
  ]);
  expect(body.getAllByText(/^file f/)).toHaveLength(many.length);
  await act(async () => void fireEvent.click(body.getByRole("combobox", { name: "Baker" })));
  await act(async () => void (await Bun.sleep(10)));
  await settle(6);
  expect(body.getByRole("option", { name: "Bia Lima" })).toBeTruthy();
  expect(reports).toEqual([]);
});
