import { describe, expect, test } from "bun:test";
import { ApiError } from "@agenteschat/client";
import { act, fireEvent } from "../../../../packages/ui/node_modules/@testing-library/react";
import { type FakeWorkspaceApp, fakeWorkspaceApp, READY } from "../../../web/test/fakes/workspace-apps";
import { given } from "../native";
import { asked, controls, phone, press, Stacked, seedState, settle, show, swipeBack, words } from "../render";

const AppFileRoute = (await import("../../app/(app)/(main,sheet)/app-file/[id]")).default;
const AddFilesRoute = (await import("../../app/(app)/(main,sheet)/app-files/[id]")).default;
const { AppScreen } = await import("../../src/features/workspace-apps/AppScreen");

/* An app's files on the phone (ADR 0415 §5, §6): what a person opens, saves and adds on its page. */

const SCREENS = { "/app-file/[id]": AppFileRoute, "/app-files/[id]": AddFilesRoute };
const FOLDER = "Zm9sZGVy.c2lnbmVk";
const PLAN = "cGxhbg.c2lnbmVk";
const files = { [PLAN]: { name: "plan.html", type: "text/html", size: 512 } };
const page = () => document.querySelector<HTMLElement>("[data-web-view]") as HTMLElement;
const replies = () =>
  phone.ran.flatMap((code) => {
    const at = code.indexOf('("');
    if (at < 0) return [];
    const said = JSON.parse(JSON.parse(code.slice(at + 1, code.lastIndexOf('")') + 1)));
    return said.type === "reply" ? [said] : [];
  });

async function open(over: Partial<FakeWorkspaceApp> = {}) {
  const state = seedState({ openedApps: [fakeWorkspaceApp({ files, ...over })] });
  await show(<Stacked first={<AppScreen app="orders" />} screens={SCREENS} />, { state });
  const web = page();
  const post = async (data: string) => {
    await act(async () => given.get(web)?.onMessage({ nativeEvent: { data } }));
    await settle();
  };
  await post(READY);
  return {
    state,
    say: (message: object) => post(JSON.stringify({ agentes: 1, ...message })),
    touch: () => act(async () => void fireEvent.touchStart(web)),
  };
}
const pick = { type: "pick", id: 1, to: FOLDER, most: 2 };

describe("files a person adds on an app's page on the phone", () => {
  test("go once they press Add, and the page hears of them then, behind its reference no address holds", async () => {
    const { say, touch, state } = await open();
    await say(pick);
    expect(phone.opened).toEqual([]);
    await touch();
    await say(pick);
    expect(words()).toContain("Add files to Orders");
    expect(phone.opened.at(-1)).not.toContain(FOLDER);
    phone.picks = [
      { uri: "file:///a.txt", name: "a.txt" },
      { uri: "file:///b.txt", name: "b.txt" },
      { uri: "file:///c.txt", name: "c.txt" },
    ];
    await press("File");
    expect(words()).toContain("Choose at most 2 files.");
    expect(asked(state, "workspaceApps.addFile")).toEqual([]);
    await press("Add files");
    expect(asked(state, "workspaceApps.addFile").map((args) => args.slice(1))).toEqual([
      ["app-orders", FOLDER, "a.txt"],
      ["app-orders", FOLDER, "b.txt"],
    ]);
    expect(replies().at(-1)).toMatchObject({ id: 1, value: [{ path: "in/a.txt" }, { path: "in/b.txt" }] });
    expect(words()).not.toContain("Add files to Orders");
  });

  test("a step back without adding tells the page nothing was", async () => {
    const { say, touch, state } = await open();
    await touch();
    await say(pick);
    await swipeBack();
    await act(async () => void (await Bun.sleep(5)));
    expect(replies().at(-1)).toMatchObject({ id: 1, value: null });
    expect(asked(state, "workspaceApps.addFile")).toEqual([]);
  });

  test("one that can't go says why, and is tried again", async () => {
    let isPaused = true;
    const { say, touch } = await open({
      takes: async ({ name, type, size }, { onceSent }) => {
        if (isPaused) throw new ApiError(409, "workspace_app.paused", "");
        await onceSent?.();
        return { path: `in/${name}`, name, type, size };
      },
    });
    await touch();
    await say(pick);
    phone.picks = [{ uri: "file:///a.txt", name: "a.txt" }];
    await press("File");
    await press("Add files");
    expect(controls()).toContain("Try again");
    isPaused = false;
    await press("Try again");
    expect(replies().at(-1)).toMatchObject({ value: [{ path: "in/a.txt" }] });
  });
});

test("a Cancel after some of them were added steps back once, and the page hears of those", async () => {
  const tried = new Map<string, number>();
  const { say, touch } = await open({
    takes: async ({ name, type, size }, { onceBegun, onceSent }) => {
      const times = (tried.get(name) ?? 0) + 1;
      tried.set(name, times);
      await onceBegun?.();
      if (times > 1) return new Promise(() => {});
      await onceSent?.();
      if (name === "b.txt") throw new ApiError(503, "workspace_app.files_away", "");
      return { path: `in/${name}`, name, type, size };
    },
  });
  await touch();
  await say(pick);
  phone.picks = [
    { uri: "file:///a.txt", name: "a.txt" },
    { uri: "file:///b.txt", name: "b.txt" },
  ];
  await press("File");
  await press("Add files");
  await press("Try again");
  await press("Cancel");
  await act(async () => void (await Bun.sleep(5)));
  expect(replies().at(-1)).toMatchObject({ id: 1, value: [{ path: "in/a.txt" }] });
  // Twice left the app's own page too.
  expect(phone.back).toBe(1);
});

test("a page somebody was given isn't drawn: it is saved to the phone, under its name", async () => {
  const { say, touch } = await open();
  phone.downloads = { [`/api/app/files/app-orders/${PLAN}`]: 512 };
  await say({ type: "file", ref: PLAN, to: "open" });
  expect(phone.opened).toEqual([]);
  await touch();
  await say({ type: "file", ref: PLAN, to: "open" });
  expect(phone.opened.at(-1)).not.toContain(PLAN);
  expect(words()).toContain("No preview for this type of file. Download it to open.");
  await press("Download");
  await settle(12);
  expect(phone.shared.at(-1)).toEndWith("/plan.html");
});
