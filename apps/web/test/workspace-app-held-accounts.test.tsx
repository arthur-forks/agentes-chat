import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import type { WorkspaceAppAccount } from "@agenteschat/client";
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { createFakeApi, type FakeState, ORG_ID, seedState } from "./fake-api";
import { type FakeAppActivity, fakeFailure } from "./fakes/workspace-app-executions";
import { fakeAppVersions } from "./fakes/workspace-app-versions";
import {
  type FakeAppAccess,
  fakeAccountOfKey,
  fakeAccountPiece,
  fakeAccounts,
  fakeAppAccess,
  fakeAppAccount,
  fakeAppEntry,
  fakeAppTools,
  fakeHeldAccount,
  fakeManyAccounts,
  fakeReachRequest,
  fakeWorkspaceApp,
} from "./fakes/workspace-apps";
import { renderApp, screen, settle } from "./render";

/* An account an app signs in to by itself (ADR 0408 §8): what a person reads of it, and the way to the app's own page. */

afterEach(cleanup);

interface Opened {
  access?: Partial<FakeAppAccess>;
  activity?: FakeAppActivity;
  more?: Partial<FakeState>;
}
async function open(path: string, { access, activity, more }: Opened = {}) {
  const state = seedState({
    appTools: [fakeAppTools()],
    appVersions: [fakeAppVersions()],
    appAccesses: [fakeAppAccess(access)],
    openedApps: [fakeWorkspaceApp()],
    workspaceAppList: { on: true, ask: null, apps: [fakeAppEntry("orders")] },
    ...(activity ? { appActivity: activity } : {}),
    ...more,
  });
  const { router } = await renderApp(`/org/${ORG_ID}${path}`, { api: createFakeApi(state) });
  await settle(8);
  const calls = (method: string) =>
    state.calls.filter((c) => c.method === `workspaceApps.${method}`).map((c) => c.args.slice(2));
  return { state, calls, at: () => router.history.location.href.replace(`/org/${ORG_ID}`, "") };
}
const MANAGE = "/app-manage/orders";
type At = ReturnType<typeof within>;
const dialog = () => within(screen().getByRole("dialog"));
const press = async (name: string | RegExp, at: At = screen()) => {
  await act(async () => fireEvent.click(at.getByRole("button", { name })));
  await settle(6);
};
const follow = async (name: string) => {
  await act(async () => fireEvent.click(screen().getByRole("link", { name })));
  await settle(8);
};
const HELD = /Este app mantém o próprio login em phones\.example\.com, e o código dele pode ler/;
const own = (over: Partial<WorkspaceAppAccount> = {}) =>
  fakeHeldAccount({
    own: { away: false, newHosts: [], takenBackAt: null },
    form: { over: null, fields: [] },
    ...over,
  });

describe("on the app's manage page", () => {
  test("says that the app's code can read the sign-in, and leads to the app's page to sign in", async () => {
    const { at, calls } = await open(MANAGE, { access: fakeAccounts(fakeHeldAccount()) });
    expect(screen().getByText(HELD)).toBeTruthy();
    await press("Conectar: phone");
    expect(dialog().getByText(HELD)).toBeTruthy();
    expect(dialog().queryByRole("textbox")).toBeNull();
    await press("Abrir a página do app", dialog());
    expect(at()).toBe("/apps/orders/phones");
    expect(calls("connectAccount")).toEqual([]);
  });

  test("before it is disconnected, says that the app signs out by itself", async () => {
    const connected = fakeHeldAccount({ state: "connected", connectedAs: "+55 11 5555 0100", mayDisconnect: true });
    const { calls } = await open(MANAGE, { access: fakeAccounts(connected) });
    await act(async () =>
      fireEvent.keyDown(screen().getByRole("button", { name: "Mais ações de phone" }), { key: "Enter" }),
    );
    await settle(3);
    await act(async () => fireEvent.click(screen().getByRole("menuitem", { name: "Desconectar" })));
    await settle(4);
    expect(dialog().getByText(/sai sozinho em phones\.example\.com/)).toBeTruthy();
    await press("Desconectar", dialog());
    expect(calls("disconnectAccount")).toEqual([["phone"]]);
  });

  test("whoever can't open the app's page is told whom to ask", async () => {
    const ask = { id: "u-ana", name: "Ana Souza" };
    await open(MANAGE, { access: fakeAccounts(fakeHeldAccount({ mayConnect: false, ask })) });
    expect(screen().queryByRole("button", { name: "Conectar: phone" })).toBeNull();
    expect(screen().getByRole("link", { name: "Pedir a Ana Souza" })).toBeTruthy();
  });
});

describe("many of a kind", () => {
  const team = Array.from({ length: 12 }, (_, i) =>
    fakeAccountOfKey(`phone-${i + 1}`, {
      connectedAs: `+55 11 5555 ${1000 + i}`,
      ...(i === 0 ? { why: "app", said: "The phone was removed" } : {}),
    }),
  );
  const list = () => open(MANAGE, { access: fakeManyAccounts(team) });

  test("are counted in one row, and listed with the one to reconnect on the app's page", async () => {
    const { at } = await list();
    expect(screen().getByText(/11 conectadas · 1 precisa reconectar/)).toBeTruthy();
    await follow("Ver todas: phone");
    expect(screen().getByText(/The phone was removed/)).toBeTruthy();
    expect(screen().getAllByRole("button", { name: /^Reconectar: / })).toHaveLength(1);
    await press("Reconectar: +55 11 5555 1000");
    expect(at()).toBe("/apps/orders/phones");
  });

  test("one is found by its name and disconnected alone, after what that does", async () => {
    const { calls } = await list();
    await follow("Ver todas: phone");
    await act(async () =>
      fireEvent.change(screen().getByRole("searchbox", { name: "Buscar por nome" }), { target: { value: "phone-7" } }),
    );
    await act(() => new Promise((done) => setTimeout(done, 350)));
    await settle(6);
    expect(screen().getAllByRole("button", { name: /^Desconectar: / })).toHaveLength(1);
    await press("Desconectar: +55 11 5555 1006");
    expect(screen().getByRole("dialog", { name: "Desconectar +55 11 5555 1006?" })).toBeTruthy();
    await press("Desconectar", dialog());
    expect(calls("disconnectAccount")).toEqual([["phone", "phone-7"]]);
    // The list is there again, without it.
    expect(screen().getByText("Nenhuma tem esse nome.")).toBeTruthy();
  });
});

test("the request says that the app's code can read it, and approved, the way to its page comes after the others", async () => {
  const id = "0b9f0a3e-8f7f-4c55-9a38-0d1c4f1f0001";
  const at = new Date().toISOString();
  const phone = fakeAccountPiece("phone", { hosts: ["phones.example.com"], fields: [], readable: [], held: true });
  await open(`/notifications?item=${id}`, {
    access: {
      ...fakeAccounts(fakeHeldAccount(), fakeAppAccount("shop")),
      request: fakeReachRequest({ pieces: [phone, fakeAccountPiece("shop")] }),
    },
    more: {
      notifications: [
        {
          ...{ id, kind: "workspace_app_request", waiting: true, count: 1, actors: [] },
          ...{ source: { requestId: "ask-1", label: "Orders" }, latest: { title: "Orders", text: "" } },
          ...{ readAt: null, doneAt: null, createdAt: at, updatedAt: at },
        },
      ] as unknown as FakeState["notifications"],
    },
  });
  expect(screen().getByText(HELD)).toBeTruthy();
  expect(screen().queryByText(/Os segredos dela vão só para phones/)).toBeNull();
  await press("Aprovar 2");
  expect(screen().getByRole("dialog", { name: "Conectar shop" })).toBeTruthy();
});

describe("one of my own", () => {
  const CARD = "Deixar Orders usar a sua conta?";

  test("the card before the page says it, and once allowed the app opens where I sign in", async () => {
    const { at, calls } = await open("/apps/orders", { access: fakeAccounts(own()) });
    const main = within(screen().getByRole("main"));
    expect(main.getByText(CARD)).toBeTruthy();
    expect(main.getByText(HELD)).toBeTruthy();
    await press("Permitir");
    expect(calls("connectAccount")).toEqual([
      ["phone", { over: null, lends: { away: false, hosts: ["phones.example.com"] } }],
    ]);
    expect(screen().queryByRole("dialog")).toBeNull();
    expect(screen().queryByText(CARD)).toBeNull();
    expect(at()).toBe("/apps/orders/phones");
  });

  test("in my settings, one I haven't signed in to leads to the app's page", async () => {
    const { at } = await open("/settings/lent/orders", {
      access: fakeAccounts(own({ state: "needs_reconnect", why: "unpaired", form: { over: "c-1", fields: [] } })),
    });
    await press("Conectar: phone");
    await press("Abrir a página do app", dialog());
    expect(at()).toBe("/apps/orders/phones");
  });
});

describe("a change its code never took", () => {
  const changes = {
    ...{ account: "phone", count: 2, since: "2026-12-23T12:00:00.000Z" },
    failure: fakeFailure("The service answered 503"),
  };
  const tab = () => open(`${MANAGE}?tab=activity`, { activity: { changes } });
  const row = () => within(within(screen().getByRole("region", { name: "Precisa de alguém" })).getByRole("listitem"));

  test("waits for a person, who has the app told again", async () => {
    const { calls } = await tab();
    expect(row().getByText(/não conseguiu tratar 2 mudanças desta conta/)).toBeTruthy();
    expect(row().getByText(/The service answered 503/)).toBeTruthy();
    await press("Tentar de novo: phone", row());
    expect(calls("decideAccountChanges")).toEqual([["phone", "retry"]]);
    expect(screen().queryByRole("region", { name: "Precisa de alguém" })).toBeNull();
  });

  test("is let go of only once a person read that the sign-in may stay", async () => {
    const { calls } = await tab();
    await press("Descartar: phone", row());
    expect(calls("decideAccountChanges")).toEqual([]);
    expect(dialog().getByText(/o login pode continuar listado lá/)).toBeTruthy();
    await press("Descartar", dialog());
    expect(calls("decideAccountChanges")).toEqual([["phone", "discard"]]);
  });
});
