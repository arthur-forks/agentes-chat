import { ApiError } from "@agenteschat/client";
import { APP_PAGE_FRAME } from "@agenteschat/client/lib/page-text";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, waitFor, within } from "storybook/test";
import type { FakeState } from "../../test/fake-api";
import { type FakeWorkspaceApp, fakeAppEntry, fakeWorkspaceApp } from "../../test/fakes/workspace-apps";
import { ORG_ID, screen } from "../app";

const meta = {
  title: "Web/Work/Workspace app",
  tags: ["long-text"],
  parameters: {
    covers: {
      route: "/org/$orgId/apps/$app/$",
      files: ["components/workspace-app/WorkspaceAppPage.tsx", "components/workspace-app/AppFrame.tsx"],
    },
  },
} satisfies Meta;
export default meta;

/** The server's frame, which the catalog has no server to ask for. */
const frame = URL.createObjectURL(new Blob([APP_PAGE_FRAME], { type: "text/html" }));
const app = (over: Partial<FakeWorkspaceApp> = {}, more: Partial<FakeState> = {}) => {
  const { page, ...rest } = fakeWorkspaceApp(over);
  const opened = { ...rest, page: page && { ...page, kit: { ...page.kit, frame } } };
  return { state: (s: FakeState): FakeState => ({ ...s, openedApps: [opened], ...more }) };
};
const at = `/org/${ORG_ID}/apps/orders`;
const says = (words: string | RegExp) => async () => {
  await within(document.body).findByText(words, {}, { timeout: 5000 });
};
const drawn = async () => {
  await waitFor(() => expect(document.querySelector(".app-page__frame[data-ready]")).not.toBeNull(), { timeout: 5000 });
};
const { page } = fakeWorkspaceApp();
if (!page) throw new Error("the fake app has a page");

/** The page is the app's own. The product draws the name over it, and that only its owner has it so far. */
export const Open: StoryObj = screen(at, { ...app(), play: drawn });

/** Something is open over the page: the rest of the window dims with it. */
export const DialogInThePage: StoryObj = screen(at, {
  ...app({
    page: {
      ...page,
      script: `document.body.innerHTML = '<div style="position:fixed;inset:0;background:var(--scrim, rgb(0 0 0 / 0.32))"></div>';
setTimeout(() => parent.postMessage('{"agentes":1,"type":"dim","on":true}', "*"), 50);`,
    },
  }),
  play: async () => {
    await waitFor(() => expect(document.querySelector(".app-page__scrim")).not.toBeNull(), { timeout: 5000 });
  },
});

export const WorkspaceOnHold: StoryObj = screen(at, {
  ...app({ standing: { state: "paused", reason: "workspace_hold" } }),
  play: drawn,
});

/** Another Version went live while this page was open. A call the server refuses makes the screen ask how the app is. */
const outdated = {
  newer: 2,
  answer: () => Promise.reject(new ApiError(403, "workspace_app.not_open", "")),
  page: {
    ...page,
    script: `document.body.textContent = "Orders";
setTimeout(() => parent.postMessage('{"agentes":1,"type":"call","id":1,"tool":"add_order"}', "*"), 50);`,
  },
};
export const NewVersion: StoryObj = screen(at, { ...app(outdated), play: says("Open new Version") });

/** Others use the app, and a newer Version of it waits for its owner to make it live. */
const waiting = { app: { ...fakeWorkspaceApp().app, draft: false }, ready: 8, manages: true };
export const VersionReady: StoryObj = screen(at, { ...app(waiting), play: drawn });
/** For someone who may have it changed and makes nothing live. */
export const VersionReadyToRead: StoryObj = screen(at, { ...app({ ...waiting, manages: false }), play: drawn });

/** Its script broke before it drew. */
export const DidNotOpen: StoryObj = screen(at, {
  ...app({
    page: {
      ...page,
      script: `parent.postMessage('{"agentes":1,"type":"error","kind":"load","message":"x is not defined"}', "*");`,
    },
  }),
  play: says("Orders didn't open"),
});

export const NothingLiveYet: StoryObj = screen(at, {
  ...app({ page: null, without: "nothing_live" }),
  play: says(/has nothing to open yet/),
});

export const NoPage: StoryObj = screen(at, { ...app({ page: null, without: "no_page" }), play: says(/has no page/) });

/** By a link somebody sent: nothing else of the product names an app that isn't open to me, my sidebar neither. */
export const NotOpenToYou: StoryObj = screen(at, {
  ...app(
    {},
    {
      workspaceAppRefusal: new ApiError(403, "workspace_app.not_open", "", { app: "Orders", owner: "Ana Souza" }),
      workspaceAppList: { on: true, ask: null, apps: [fakeAppEntry("stock", { name: "Stock", draft: false })] },
    },
  ),
  play: says(/isn't open to you/),
});

export const NotHere: StoryObj = screen(at, {
  ...app({}, { workspaceAppRefusal: new ApiError(404, "workspace_app.not_found", "") }),
  play: says("This app isn't here"),
});

export const AppsAreOff: StoryObj = screen(at, {
  ...app({}, { workspaceAppRefusal: new ApiError(404, "workspace_app.off", "") }),
  play: says("Workspace apps are off"),
});

const LONG = "Donaudampfschifffahrtsgesellschaftskapitaensabrechnungen und vierteljährliche Lagerabstimmung";

/** A name longer than the bar, on a page that is paused. */
export const LongName: StoryObj = screen(at, {
  ...app({
    app: { id: "app-orders", handle: "orders", name: LONG, draft: true },
    standing: { state: "paused", reason: "workspace_hold" },
  }),
  play: drawn,
});

export const LongNameNewVersion: StoryObj = screen(at, {
  ...app({ ...outdated, app: { id: "app-orders", handle: "orders", name: LONG, draft: true } }),
  play: says("Open new Version"),
});

/** The same name where there is no page to show. */
export const LongNameNotOpen: StoryObj = screen(at, {
  ...app({}, { workspaceAppRefusal: new ApiError(403, "workspace_app.not_open", "", { app: LONG, owner: LONG }) }),
  play: says(/isn't open to you/),
});
