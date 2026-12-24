import { describe, expect, test } from "bun:test";
import { en as strings } from "@agenteschat/i18n";
import i18next, { type TFunction } from "i18next";
import type { WorkspaceAppDownload } from "../src/index";
import { appDataLine, folderAbove, folderName } from "../src/lib/workspace-app-data";
import { deletedLine, restoredLine } from "../src/lib/workspace-app-manage";

const i18n = i18next.createInstance();
await i18n.init({ lng: "en", resources: { en: { translation: strings } }, interpolation: { escapeValue: false } });
const t = i18n.t as unknown as TFunction;

describe("what is said of an app's data (ADR 0415 §10, §11)", () => {
  const zip = (over: Partial<WorkspaceAppDownload>): WorkspaceAppDownload => ({
    ...{ state: "ready", folder: null, leftOut: 0, size: 2048 },
    ...{ createdAt: "2026-12-20T12:00:00.000Z", expiresAt: "2026-12-21T12:00:00.000Z" },
    ...over,
  });

  test("a zip that is ready owns up to the files that aren't in it", () => {
    expect(appDataLine(t, "en", zip({}))).not.toContain("storage");
    expect(appDataLine(t, "en", zip({ leftOut: 1 }))).toEndWith("1 file isn't in it, because the storage lost it.");
    expect(appDataLine(t, "en", zip({ leftOut: 1204 }))).toContain("1,204 files aren't in it");
    expect(appDataLine(t, "en", zip({ state: "making", size: null }))).toBeUndefined();
  });

  test("a folder is called by its own name, inside of the one above", () => {
    expect([folderName("a/b c/"), folderAbove("a/b c/")]).toEqual(["b c", "a/"]);
    expect([folderName("a/"), folderAbove("a/")]).toEqual(["a", null]);
  });

  test("a deleted file says in how many days it is gone, and that it is today on its last one", () => {
    const now = new Date("2026-12-20T12:00:00.000Z");
    const line = (until: string) => deletedLine(t, "en", { size: 2048, until }, now);
    expect(line("2026-12-27T12:00:00.000Z")).toBe("2 kB · Gone in 7 days");
    expect(line("2026-12-21T12:00:00.000Z")).toBe("2 kB · Gone in 1 day");
    expect(line("2026-12-21T11:59:00.000Z")).toBe("2 kB · Gone today");
  });

  test("a restore says where the one file went, and how many of many got a number", () => {
    const said = (path?: string, over = {}) =>
      restoredLine(t, "en", { restored: 1, numbered: 0, path: null, left: 0, ...over }, path);
    expect(said("a/plan.pdf", { path: "a/plan.pdf" })).toBe("1 file restored.");
    expect(said("a/plan.pdf", { path: "a/plan (2).pdf", numbered: 1 })).toBe("Restored as a/plan (2).pdf.");
    expect(said(undefined, { restored: 1200 })).toBe("1,200 files restored.");
    expect(said(undefined, { restored: 1200, numbered: 3 })).toBe(
      "1,200 files restored. 3 got a number, because other files have their names.",
    );
  });
});
