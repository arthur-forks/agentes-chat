import { describe, expect, test } from "bun:test";
import { BUILDING_GUIDE_PATH } from "@agenteschat/client/lib/skills";
import { fakeBuildingGuide } from "../../../web/test/fakes/skills";
import { message, openChat } from "../chat";
import { ADA_ID, controls, phone, press, seedState, show, words } from "../render";

const { SkillsScreen } = await import("../../src/features/settings/SkillsScreen");
const { GeneralScreen } = await import("../../src/features/settings/GeneralScreen");
const { ImportScreen } = await import("../../src/features/settings/ImportScreen");
const { BuildingGuideScreen } = await import("../../src/features/settings/BuildingGuideScreen");

describe("Workspace apps on the phone", () => {
  test("the card under a reply says the app is ready and whose it is", async () => {
    const state = seedState();
    const made = { appId: "app-1", name: "Orders", state: "live", version: 1, forUserId: state.me?.user.id };
    state.messages = [
      message({
        body: "It is ready.",
        author: { type: "agent", id: ADA_ID },
        agentRunId: "r-app",
        meta: { workspaceApps: [made] },
      }),
    ];
    await openChat({ state });
    expect(words()).toMatch(/Orders.*Version 1, live.*Only you can use it\./s);
    expect(controls()).not.toContain("Open");
  });

  test("an app with a page opens from its card", async () => {
    const state = seedState();
    const made = { appId: "app-1", name: "Orders", state: "live", version: 1, page: true };
    state.messages = [
      message({
        body: "It is ready.",
        author: { type: "agent", id: ADA_ID },
        agentRunId: "r-app",
        meta: { workspaceApps: [{ ...made, forUserId: state.me?.user.id }] },
      }),
    ];
    await openChat({ state });
    await press("Open");
    expect(phone.opened.at(-1)).toBe("/apps/app-1");
  });

  test("the Building guide is in the Skills list, and opens to its topics", async () => {
    const server = (api: Parameters<NonNullable<NonNullable<Parameters<typeof show>[1]>["server"]>>[0]) => {
      api.skills.guide = async () => fakeBuildingGuide([ADA_ID]);
    };
    await show(<SkillsScreen />, { server });
    await press(/^Building guide/);
    expect(phone.opened.at(-1)).toBe(`/settings/skills/${BUILDING_GUIDE_PATH}`);
    await show(<BuildingGuideScreen />, { server });
    expect(words()).toContain("Ada");
    expect(words()).toContain("Know what the person wants the app to do for them.");
    await press("Tools");
    const { topic } = (phone.opened.at(-1) as { params: { topic: string } }).params;
    await show(<BuildingGuideScreen topic={topic} />, { server });
    expect(words()).toContain("A tool is what an app does.");
    expect(controls()).not.toContain("Pages");
  });

  test("the installation's owner reads why this server runs none", async () => {
    const apps = { state: "database", database: "roles", kernel: "6.18.0" } as const;
    await show(<GeneralScreen />, { state: seedState({ workspaceApps: apps }) });
    expect(words()).toMatch(/Workspace apps.*Database.*Off.*this server's database user may not create roles/s);
  });

  test("an app's data is prepared, and downloads once it is ready", async () => {
    const tables = { bytes: 1, download: null };
    const app = { id: "app-1", name: "Orders", handle: "orders", mine: true, tables, files: null };
    const state = seedState({ workspaceAppData: [app] });
    await show(<ImportScreen />, { state });
    await press(/^Orders/);
    expect(state.workspaceAppData?.[0]?.tables?.download?.state).toBe("making");
    const at = new Date().toISOString();
    const ready = {
      state: "ready",
      folder: null,
      leftOut: 2,
      size: 3 * 1024 ** 2,
      createdAt: at,
      expiresAt: at,
    } as const;
    const files = { count: 3, bytes: 1, download: ready };
    await show(<ImportScreen />, { state: seedState({ workspaceAppData: [{ ...app, files }] }) });
    expect(words()).toMatch(
      /Workspace apps' data.*Orders: tables.*Orders: files.*Ready, 3 MB\. It stays here until.*2 files aren't in it.*Download the file/s,
    );
  });

  test("a server that runs no Workspace apps lists no guide", async () => {
    await show(<SkillsScreen />);
    expect(words()).not.toContain("Building guide");
  });
});
