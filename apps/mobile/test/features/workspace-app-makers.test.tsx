import { expect, test } from "bun:test";
import type { Maker } from "@agenteschat/client";
import { controls, seedState, show, words } from "../render";

const { DriveScreen } = await import("../../src/features/drive/DriveScreen");
const { IssueScreen } = await import("../../src/features/issues/IssueScreen");
const { WikiPageScreen } = await import("../../src/features/wiki/WikiScreen");

/** An app that is gone: nobody lists it, and its name comes with what it made (ADR 0409 §9). */
const app: Maker = { type: "app", id: "app-gone", name: "Closing" };

test("a task, a file of the Drive and a wiki page an app made carry its name on the phone", async () => {
  await show(<IssueScreen number={128} />, {
    state: seedState(),
    server: (api) => {
      const { get } = api.issues;
      api.issues.get = async (...asked) => ({ ...(await get(...asked)), createdBy: app });
    },
  });
  expect(words()).toContain("Created by Closing");

  await show(<DriveScreen />, {
    state: seedState(),
    server: (api) => {
      const { page } = api.artifacts;
      api.artifacts.page = async (...asked) => {
        const found = await page(...asked);
        return { ...found, artifacts: found.artifacts.map((one) => ({ ...one, createdBy: app, updatedBy: app })) };
      };
    },
  });
  expect(controls().some((name) => name.includes("Closing"))).toBe(true);

  await show(<WikiPageScreen slug="deploy" />, {
    state: seedState(),
    server: (api) => {
      const { get } = api.wiki;
      api.wiki.get = async (...asked) => ({ ...(await get(...asked)), createdBy: app, updatedBy: app, authors: [app] });
    },
  });
  expect(words()).toContain("Closing");
});
