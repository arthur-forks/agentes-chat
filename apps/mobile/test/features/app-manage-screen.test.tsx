import { describe, expect, test } from "bun:test";
import type { WorkspaceAppData } from "@agenteschat/client";
import {
  ARCHIVED,
  type FakeAppAccess,
  type FakeAppTools,
  fakeAppAccess,
  fakeAppHost,
  fakeAppsUsage,
  fakeAppTools,
  fakeComputing,
  fakeDeletedFile,
} from "../../../web/test/fakes/workspace-apps";
import { asked, controls, type FakeState, phone, press, pressAction, seedState, show, words } from "../render";

const { AppsUsage } = await import("../../src/features/workspace-apps/AppUsage");
const { AppManageScreen, AppManageTabScreen } = await import("../../src/features/workspace-apps/AppManage");
const { AppFoldersScreen } = await import("../../src/features/workspace-apps/AppFiles");
const { appLinkFromUrl } = await import("../../src/features/links/app-links");

interface Opened {
  access?: Partial<FakeAppAccess>;
  app?: Partial<FakeAppTools>;
  more?: Partial<FakeState>;
}
async function open(tab: "reach" | "data" | "usage", { access, app, more }: Opened = {}) {
  const state = seedState({ appTools: [fakeAppTools(app)], appAccesses: [fakeAppAccess(access)], ...more });
  await show(<AppManageTabScreen app="orders" tab={tab} />, { state });
  return state;
}
const changes = (state: FakeState) => asked(state, "workspaceApps.changeAccess").map((args) => args[2]);
const row = (start: string) => controls().find((name) => name.startsWith(start)) ?? "";
const JOAO = {
  who: { type: "person" as const, id: "u-joao" },
  level: "edit" as const,
  approvedAt: "2026-12-01T00:00:00.000Z",
};

describe("an app's manage page, on the phone (ADR 0401 §5)", () => {
  test("each of the web's tabs is a screen of its own", async () => {
    await show(<AppManageScreen app="orders" />, { state: seedState({ appTools: [fakeAppTools()] }) });
    for (const [name, href] of [
      [/^Reach/, "/app-manage/orders/reach"],
      [/^Tools/, "/app-manage/orders/tools"],
      [/^Versions/, "/app-versions/orders"],
      [/^Data/, "/app-manage/orders/data"],
      [/^Usage/, "/app-manage/orders/usage"],
    ] as const) {
      await press(name);
      expect(phone.opened.at(-1)).toBe(href);
    }
  });

  test("whoever has access is taken off the app once a person says so", async () => {
    const state = await open("reach", { access: { audience: [JOAO] } });
    await pressAction(row("João"), "Take back access: João");
    expect(changes(state)).toEqual([]);
    await press("Take back");
    expect(changes(state)).toEqual([{ changes: [{ who: JOAO.who, level: null }] }]);
    expect(row("João")).toBe("");
  });

  test("an outside host taken back that the live Version calls is asked for again", async () => {
    const state = await open("reach", { access: { hosts: [fakeAppHost("api.example.com")] } });
    await pressAction(row("api.example.com"), "Take back api.example.com");
    await press("Take back");
    expect(words()).toContain("The live Version still calls it");
    await pressAction(row("api.example.com"), "Ask for approval: api.example.com");
    expect(changes(state).at(-1)).toEqual({ hostsAgain: ["api.example.com"] });
    expect(phone.opened.at(-1)).toBe("/app-request/ask-1");
  });

  test("whoever it may notify beyond those who can open it is taken back once a person says so", async () => {
    const state = await open("reach", {
      access: { notifies: [{ id: "u-joao", name: "João Lima", approvedAt: JOAO.approvedAt }] },
    });
    await pressAction(row("João"), "Stop notifying João Lima");
    expect(changes(state)).toEqual([]);
    await press("Take back");
    expect(changes(state)).toEqual([{ notify: [{ person: "u-joao", on: false }] }]);
    expect(row("João")).toBe("");
  });

  test("an Archived one still gives back what it had, and asks for nothing", async () => {
    await open("reach", {
      app: { listed: { standing: ARCHIVED } },
      access: { audience: [JOAO], hostsMissing: [{ host: "maps.example.com", postReads: false, asked: false }] },
    });
    expect(words()).toContain("maps.example.com");
    expect(words()).not.toContain("Ask for approval");
    expect(controls()).not.toContain("Share");
    await pressAction(row("João"), "Take back access: João");
  });

  test("six pieces are all in sight, each under its kind, with nothing to open", async () => {
    await open("reach", {
      access: { audience: [JOAO], hosts: Array.from({ length: 5 }, (_, n) => fakeAppHost(`api-${n}.example.com`)) },
    });
    expect(controls().filter((name) => name.startsWith("api-")).length).toBe(5);
    expect(row("João")).not.toBe("");
    expect(controls().some((name) => name.startsWith("See all"))).toBe(false);
  });

  test("a long list shows its first ones and opens whole on a press", async () => {
    await open("reach", {
      access: { hosts: Array.from({ length: 20 }, (_, n) => fakeAppHost(`api-${n}.example.com`)) },
    });
    const listed = () => controls().filter((name) => name.startsWith("api-")).length;
    expect(listed()).toBe(10);
    await press("See all 20");
    expect(listed()).toBe(20);
  });

  const data = (over: Partial<WorkspaceAppData> = {}): WorkspaceAppData => ({
    ...{ id: "app-orders", name: "Orders", handle: "orders", mine: true },
    ...{ tables: { bytes: 1, download: null }, files: { count: 1204, bytes: 1, download: null } },
    ...over,
  });
  const prepared = (state: FakeState) => asked(state, "imports.prepareApp").map((args) => args.slice(1));

  test("what it keeps is said by table and in files, each with the file of all of it", async () => {
    const state = await open("data", {
      app: {
        tables: [{ name: "orders", rows: 1240, more: false, bytes: 2 * 1024 ** 2 }],
        files: { count: 1204, bytes: 3 * 1024 ** 3 },
      },
      more: { workspaceAppData: [data()] },
    });
    expect(words()).toContain("1,240 rows · 2 MB");
    expect(words()).toContain("1,204 files");
    expect(words()).toContain("3 GB");
    // None of its files is in a folder.
    expect(controls()).not.toContain("Choose a folder");
    await press(/^All tables in a zip file/);
    await press("Download all files");
    expect(prepared(state)).toEqual([
      ["app-orders", { what: "tables" }],
      ["app-orders", { what: "files" }],
    ]);
    expect(row("All files")).toContain("Preparing the file");
  });

  test("one folder's files are taken out, a screen for each level", async () => {
    const state = await open("data", {
      app: { files: { count: 3, bytes: 1 }, folders: ["invoices/2026/", "photos/"] },
      more: { workspaceAppData: [data()] },
    });
    await press("Choose a folder");
    expect(phone.opened.at(-1)).toBe("/app-manage/app-orders/folders");
    await show(<AppFoldersScreen app="app-orders" inside={null} />, { state });
    expect(controls()).not.toContain("Download this folder");
    await press("invoices");
    expect(phone.opened.at(-1)).toBe("/app-manage/app-orders/folders?in=invoices%2F");
    await show(<AppFoldersScreen app="app-orders" inside="invoices/2026/" />, { state });
    expect(words()).toContain("There are no folders in this one.");
    await press("Download this folder");
    expect(prepared(state)).toEqual([["app-orders", { what: "files", folder: "invoices/2026/" }]]);
  });

  test("a file it deleted is restored, or all of them once a person says so", async () => {
    const state = await open("data", {
      app: { deleted: [fakeDeletedFile("plan.pdf", 0.5), fakeDeletedFile("a/b.pdf"), fakeDeletedFile("a/c.pdf")] },
    });
    const sent = () => asked(state, "workspaceApps.restoreFiles").map((args) => args[2]);
    expect(row("plan.pdf")).toContain("Gone today");
    await pressAction(row("plan.pdf"), "Restore: plan.pdf");
    expect(sent()).toEqual([{ id: "deleted-plan.pdf" }]);
    expect(row("plan.pdf")).toBe("");
    await press("Restore all");
    expect(sent()).toHaveLength(1);
    await press("Restore");
    expect(sent().at(-1)).toMatchObject({ find: "" });
    expect(words()).toContain("It deleted no file in the last 7 days.");
  });

  test("what it used is said in numbers, with what refused it", async () => {
    await open("usage", {
      app: {
        usage: {
          computing: fakeComputing([30, 90]),
          counts: [
            { measure: "calls", word: "agent", today: 3, total: 1240 },
            { measure: "refusals", word: "limit_reached.calls_in_flight", today: 2, total: 2 },
          ],
        },
      },
    });
    expect(words()).toContain("Today: 3. Last 30 days: 1,240.");
    expect(words()).toContain("Too many calls at the same time");
  });

  test("a workspace's limits for its apps say how near they are, and never a plan", async () => {
    const authConfig = { ...seedState().authConfig, billingUrl: "https://billing.example.com" };
    const appsUsage = fakeAppsUsage({
      apps: { count: 3 },
      computing: { today: 2880, limit: 3600 },
      most: ["Orders", "Stock"],
    });
    await show(<AppsUsage />, { state: seedState({ appsUsage, authConfig }) });
    expect(words()).toContain("3 · No limit");
    expect(words()).toContain("48 min of 1 h");
    expect(words()).toContain("Most of it: Orders and Stock.");
    expect(controls()).not.toContain("See options");
  });

  test("its address on the web opens it in the app, on the tab it names", () => {
    const org = "11111111-1111-4111-8111-111111111111";
    const href = (path: string) => appLinkFromUrl(`https://chat.example.com/org/${org}${path}`, org);
    expect(href("/app-manage/orders")).toEqual({ href: "/app-manage/orders" });
    expect(href("/app-manage/orders?tab=data")).toEqual({ href: "/app-manage/orders/data" });
    expect(href("/app-manage/orders?tab=versions")).toEqual({ href: "/app-versions/orders" });
  });

  test("there is no such page for whoever doesn't look after the app", async () => {
    await show(<AppManageScreen app="orders" />, { state: seedState() });
    expect(controls()).not.toContain("Pause");
    expect(words()).toContain("This app isn't here");
  });
});
