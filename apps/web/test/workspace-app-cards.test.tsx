import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { cleanup, within } from "@testing-library/react";
import { ADA_ID, createFakeApi, ENG_ID, ORG_ID, seedState } from "./fake-api";
import { renderApp, screen, settle } from "./render";

afterEach(() => cleanup());

const LONG = "Conciliação trimestral dos depósitos e das devoluções aos fornecedores";

describe("a Workspace app's card under the reply that made it", () => {
  test("its owner reads that it is ready and only theirs, or why it stays as it was; someone else's names who has it", async () => {
    const state = seedState();
    const me = state.me?.user.id ?? "";
    const other = state.members.find((m) => m.userId !== me);
    if (!other) throw new Error("the seed has one person");
    const made = { state: "live", version: 1 };
    state.messages.push({
      id: "m-app",
      channelId: ENG_ID,
      threadId: null,
      author: { type: "agent", id: ADA_ID },
      body: "Os dois estão prontos.",
      mentionedAgentIds: [],
      agentRunId: "r-app",
      createdAt: new Date().toISOString(),
      meta: {
        workspaceApps: [
          { ...made, page: true, appId: "app-1", name: "Pedidos", forUserId: me },
          { ...made, page: true, appId: "app-2", name: "Férias", forUserId: other.userId },
          { ...made, appId: "app-4", name: "Só ferramentas", forUserId: me },
          { state: "failed", version: 4, appId: "app-3", name: LONG, forUserId: me },
        ],
      },
    } as never);
    await renderApp(`/org/${ORG_ID}/c/${ENG_ID}`, { api: createFakeApi(state) });
    await settle(8);
    const card = (name: string) => within(screen().getByRole("region", { name: `App do workspace ${name}` }));
    expect(card("Pedidos").getByText("Versão 1, no ar")).toBeTruthy();
    expect(card("Pedidos").getByText("Só você pode usar.")).toBeTruthy();
    expect(card(LONG).getByText("Não foi construído")).toBeTruthy();
    expect(card(LONG).getByText("A Versão 4 continua no ar.")).toBeTruthy();
    expect(card("Férias").getByText(`Só ${other.name} pode usar.`)).toBeTruthy();
    // Opened by who can use it, and only where there is a page to open.
    expect(card("Pedidos").getByRole("link", { name: "Abrir Pedidos" }).getAttribute("href")).toMatch(
      new RegExp(`^/org/${ORG_ID}/apps/app-1/?$`),
    );
    for (const name of ["Férias", LONG]) expect(card(name).queryByRole("link")).toBeNull();
    // One with only tools has its manage page.
    expect(card("Só ferramentas").getByRole("link").getAttribute("href")).toBe(`/org/${ORG_ID}/app-manage/app-4`);
  });
});
