import { afterEach, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import type { Maker } from "@agenteschat/client";
import { act, cleanup, fireEvent } from "@testing-library/react";
import { createFakeApi, ORG_ID, seedState } from "./fake-api";
import { renderApp, screen, settle } from "./render";

afterEach(cleanup);

/** An app that is gone: nobody lists it, and its name comes with what it made (ADR 0409 §9). */
const app: Maker = { type: "app", id: "app-gone", name: "Fechamento" };

test("a task an app made says so, and so does each thing the app did to it", async () => {
  const api = createFakeApi(seedState());
  const { get, activity } = api.issues;
  api.issues.get = async (...asked) => ({ ...(await get(...asked)), createdBy: app });
  api.issues.activity = async (...asked) => {
    const told = await activity(...asked);
    const at = new Date().toISOString();
    const one = { kind: "event", author: app, text: "created the task", event: "created", createdAt: at } as const;
    return [...told, { ...one, id: "made" }] as typeof told;
  };
  await renderApp(`/org/${ORG_ID}/issues/131`, { api });
  await settle(10);
  expect(screen().getByText(/por Fechamento/i)).toBeTruthy();
  await act(async () => fireEvent.mouseDown(screen().getByRole("tab", { name: /Histórico/ })));
  await settle(4);
  expect(screen().getByText("Fechamento")).toBeTruthy();
});

test("a file of the Drive and a wiki page an app wrote carry its name", async () => {
  const api = createFakeApi(seedState());
  const { page } = api.artifacts;
  api.artifacts.page = async (...asked) => {
    const found = await page(...asked);
    return { ...found, artifacts: found.artifacts.map((one) => ({ ...one, createdBy: app, updatedBy: app })) };
  };
  await renderApp(`/org/${ORG_ID}/drive`, { api });
  await settle(10);
  expect(screen().getAllByText(/Fechamento/).length).toBeGreaterThan(0);
  cleanup();
  const { get } = api.wiki;
  api.wiki.get = async (...asked) => ({ ...(await get(...asked)), createdBy: app, updatedBy: app, authors: [app] });
  await renderApp(`/org/${ORG_ID}/wiki/deploy`, { api });
  await settle(10);
  expect(screen().getAllByText(/Fechamento/).length).toBeGreaterThan(0);
});
