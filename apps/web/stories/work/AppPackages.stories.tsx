import { ApiError, type WorkspaceAppPackageLook } from "@agenteschat/client";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { fireEvent, userEvent, waitFor } from "storybook/test";
import { ADA_ID, type FakeState } from "../../test/fake-api";
import { type FakeAppPackage, fakePackageLook, packageFile } from "../../test/fakes/workspace-app-packages";
import { fakeAppVersions } from "../../test/fakes/workspace-app-versions";
import { ORG_ID, screen } from "../app";

const meta = {
  title: "Web/Work/App packages",
  tags: ["long-text"],
  parameters: {
    covers: {
      route: "/org/$orgId/apps/",
      files: [
        "components/workspace-app/packages/ImportPackage.tsx",
        "components/workspace-app/packages/PackageSource.tsx",
        "components/workspace-app/packages/ExportPackage.tsx",
      ],
    },
  },
} satisfies Meta;
export default meta;

/** By what draws it, never by its words: each of these is pictured in German too. */
const found = async (selector: string): Promise<HTMLElement> =>
  waitFor(
    () => {
      const one = document.querySelector<HTMLElement>(selector);
      if (!one) throw new Error(`Nothing matches ${selector}`);
      return one;
    },
    { timeout: 5000 },
  );
const press = async (selector: string) => userEvent.click(await found(selector));
const opened = async () => {
  await press(".ac-pagehead .ac-btn");
  await found(".app-pack__drop");
};
const given =
  (file = packageFile(), shows = ".app-pack__points") =>
  async () => {
    await opened();
    fireEvent.change(await found(".app-pack input[type=file]"), { target: { files: [file] } });
    await found(shows);
  };
const next = async () => {
  await press(".ac-dialog__foot .ac-btn--primary");
  await found(".app-pack .ac-form");
};
const importing = (appPackage: FakeAppPackage, play: () => Promise<void>, writes = 0) =>
  screen(`/org/${ORG_ID}/apps`, {
    state: (s: FakeState): FakeState => ({
      ...s,
      workspaceAppList: { on: true, ask: { agentIds: [ADA_ID] }, apps: [] },
      appPackage,
    }),
    play,
    writes,
  });

export const TheFile: StoryObj = importing({}, opened);
export const Building: StoryObj = importing({ wait: new Promise(() => {}) }, given(undefined, "[role=status]"), 1);
/** What the built app declares, with any public site marked. */
export const Declares: StoryObj = importing({}, given());
export const ItsSource: StoryObj = importing({}, async () => {
  await given()();
  await press(".ac-dialog__foot-note button");
  await found(".app-pack .ac-list");
});
export const OneFile: StoryObj = importing({}, async () => {
  await given()();
  await press(".ac-dialog__foot-note button");
  await press(".app-pack__open");
  await found(".ac-diff");
});
/** It becomes an app of its own: only its name in addresses is asked. */
export const Where: StoryObj = importing({}, async () => {
  await given()();
  await next();
});
const keep = async () => {
  await given()();
  await next();
  await press(".ac-dialog__foot .ac-btn--primary");
};
export const Keeping: StoryObj = importing({ waitToKeep: new Promise(() => {}) }, keep, 1);
export const HandleTaken: StoryObj = importing(
  { kept: new ApiError(409, "workspace_app.handle_taken", "Taken", { handle: "clinic-inbox" }) },
  async () => {
    await keep();
    await found(".ac-notice");
  },
);
/** I own an app that came from the same one. */
const mine = [{ id: "app-mine", handle: "clinic-inbox", name: "Clinic inbox", version: 8 }];
export const WhereOfMine: StoryObj = importing({ look: fakePackageLook({ yours: mine }) }, async () => {
  await given()();
  await next();
});
export const NotAPackage: StoryObj = importing(
  { look: new ApiError(400, "workspace_app.package_not_one", "This file isn't an App package.") },
  given(packageFile("photos.zip"), ".ac-notice"),
);
export const DoesNotBuild: StoryObj = importing(
  {
    look: {
      ok: false,
      problems: [
        { kind: "types", text: "index.ts(4,7): error TS2322: Type 'string' is not assignable to type 'number'." },
        { kind: "package", text: "left-pad@1.3.0 isn't in the lockfile", file: "package.json", line: 12 },
      ],
    },
  },
  given(undefined, ".app-pack__problems"),
);

const NINETY = "Quarterly supplier contract renewals and the price changes agreed with every one of them 26";
const UNBROKEN = "supplierReturnsReconciliationOverviewOfEveryWarehouse";
const worst: WorkspaceAppPackageLook = fakePackageLook({
  says: { name: NINETY, version: 1284 },
  app: { name: NINETY, description: NINETY, language: "de" },
  declares: [
    { what: "host", change: "added", name: null, postReads: true },
    { what: "host", change: "added", name: `*.${UNBROKEN}.example.com:8443`, postReads: true },
    { what: "browser", change: "added", name: "The insurer's site" },
    { what: "account", change: "added", name: UNBROKEN, hosts: ["api.example.com", "login.example.com"], held: true },
    { what: "account", change: "added", name: "calendar", hosts: ["calendar.example.com"], own: true },
    { what: "webhook", change: "added", name: "whatsapp", methods: ["GET", "POST"], signed: false },
    {
      what: "schedule",
      change: "added",
      name: "remind",
      timing: { cron: "0 9 * * 1-5", timezone: "America/Sao_Paulo" },
    },
    { what: "listener", change: "added", name: "phone", keyed: true },
    { what: "durable", change: "added", name: "reconciliation.everyQuarter" },
    {
      what: "place",
      change: "added",
      name: "The orders people write there",
      is: "channel",
      history: true,
      posts: true,
    },
    { what: "view", change: "added" },
    { what: "makes", change: "added", name: "files" },
    { what: "agent", change: "added", name: "Reads each letter and says what it asks for" },
    ...Array.from({ length: 24 }, (_, i) => ({
      what: "tool" as const,
      change: "added" as const,
      name: `orders.tool${i}`,
      title: i % 5 ? `Tool number ${i}` : NINETY,
      does: i % 2 ? ("read" as const) : ("external" as const),
      agents: true,
    })),
    { what: "skill", change: "added", name: "closing-the-month" },
    { what: "page", change: "added" },
  ],
  unserved: [{ kind: "account", name: UNBROKEN, unserved: true }],
  migrations: 41,
  packages: Array.from({ length: 14 }, (_, i) => ({ name: `package-${i}`, version: "1.0.0" })),
  packagesMore: 1212,
  files: [
    ...Array.from({ length: 300 }, (_, i) => ({
      path: `lib/${UNBROKEN}/part-${i}.ts`,
      size: 1200,
      text: "",
      cut: false,
    })),
    { path: `assets/${UNBROKEN.repeat(3)}.png`, size: 4_194_304, text: null, cut: false },
  ],
  copy: { handle: "quarterly-supplier-contract-rene", refusal: null },
  yours: [
    { id: "a", handle: "a", name: NINETY, version: 1283 },
    { id: "b", handle: "b", name: UNBROKEN, version: 1 },
    { id: "c", handle: "c", name: "X", version: 1 },
  ],
});
const longFile = packageFile(`${UNBROKEN}-${UNBROKEN}-v1284.zip`);
export const WorstDeclares: StoryObj = importing({ look: worst }, given(longFile));
export const WorstSource: StoryObj = importing({ look: worst }, async () => {
  await given(longFile)();
  await press(".ac-dialog__foot-note button");
  await found(".app-pack .ac-list");
});
export const WorstWhere: StoryObj = importing({ look: worst }, async () => {
  await given(longFile)();
  await next();
});
/** No room for another app, and it is of none of mine. */
export const NoRoom: StoryObj = importing(
  {
    look: fakePackageLook({
      copy: {
        handle: "clinic-inbox",
        refusal: { code: "workspace_app.drafts_limit", message: "Too many Drafts", params: { max: 5 } },
      },
    }),
  },
  async () => {
    await given()();
    await next();
  },
);

const exporting = (name: string) =>
  screen(`/org/${ORG_ID}/app-versions/orders`, {
    state: (s: FakeState): FakeState => ({
      ...s,
      appVersions: [fakeAppVersions({ app: { id: "app-orders", handle: "orders", name, draft: false } })],
    }),
    play: async () => {
      await press(".ac-grouphead .ac-btn");
      await found(".app-pack__sides");
    },
  });
export const Export: StoryObj = exporting("Orders");
export const WorstExport: StoryObj = exporting(NINETY);
