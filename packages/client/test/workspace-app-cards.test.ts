import { describe, expect, test } from "bun:test";
import { resources } from "@agenteschat/i18n";
import i18next from "i18next";
import { workspaceAppCardsOf, workspaceAppCardWords, workspaceAppToMakeLive } from "../src/lib/workspace-app-cards";

const words = i18next.createInstance();
void words.init({ lng: "en", resources, initAsync: false, interpolation: { escapeValue: false } });

const ANA = "u-ana";
/** What the card of a reply's one app says, read by `meId`. */
function said(card: Record<string, unknown>, meId = ANA) {
  const [one] = workspaceAppCardsOf({ workspaceApps: [{ appId: "a1", name: "Orders", forUserId: ANA, ...card }] });
  if (!one) throw new Error("no card");
  const { chip, lines } = workspaceAppCardWords(words.t, one, { meId, locale: "en", nameOf: () => "Ana Souza" });
  return [chip, ...lines];
}

describe("the card of a Workspace app under a reply (ADR 0412)", () => {
  test("a live Draft is its owner's alone, said to them and to whoever else reads the reply", () => {
    expect(said({ state: "live", version: 3 })).toEqual(["Version 3, live", "Only you can use it."]);
    expect(said({ state: "live", version: 3 }, "u-bo")).toEqual(["Version 3, live", "Only Ana Souza can use it."]);
  });

  test("a change that didn't build says why, and which Version stays", () => {
    expect(said({ state: "failed", version: 2 })).toEqual([
      "Didn't build",
      "There are errors in its code.",
      "Version 2 stays live.",
    ]);
    expect(said({ state: "failed", limit: "packed_bytes" })).toEqual([
      "Didn't build",
      "The build stopped: its npm packages are too large.",
    ]);
    // A newer server's limit still reads as a sentence.
    expect(said({ state: "failed", limit: "toString" })[1]).toBe("The build stopped: it met a limit.");
    expect(said({ state: "failed", code: "workspace_app.no_memory" })[1]).toContain("Nothing is wrong with the app");
    expect(said({ state: "failed", code: "storage.full", max: 5 * 1024 ** 3 })[1]).toContain("5 GB");
  });

  test("a Version whose change to the data failed was built, and says that nothing changed", () => {
    expect(said({ state: "failed", code: "workspace_app.data_unchanged", version: 2 })).toEqual([
      "Didn't go live",
      "The change to its data failed, so nothing was changed.",
      "Version 2 stays live.",
    ]);
  });

  test("a Version ready to go live is its owner's to make so, not whoever had it changed", () => {
    const ready = { appId: "a1", name: "Orders", state: "ready", version: 4, shared: true, forUserId: "u-bo" };
    const makes = (card: Record<string, unknown>, meId: string) => {
      const [one] = workspaceAppCardsOf({ workspaceApps: [card] });
      return one ? workspaceAppToMakeLive(words.t, one, { meId, manages: false })?.version : undefined;
    };
    const anas = { ...ready, ownerUserId: ANA };
    expect([makes(anas, ANA), makes(anas, "u-bo")]).toEqual([4, undefined]);
    expect(said(anas)[1]).toBe("Nothing changes for the others until you make it live.");
    expect(said(anas, "u-bo")[1]).toBe("It goes live when its owner or someone who manages apps says so.");
    // An app nobody owns any more, and one made for its own owner.
    expect(makes({ ...ready, ownerUserId: null }, "u-bo")).toBeUndefined();
    expect(makes(ready, "u-bo")).toBe(4);
  });

  test("a sixth Draft says what to do to its owner, and only what happened to anyone else", () => {
    const sixth = { appId: null, state: "refused", code: "workspace_app.drafts_limit", max: 5 };
    expect(said(sixth)[1]).toBe("You have 5 Drafts. Share, archive or delete one to start another.");
    expect(said(sixth, "u-bo")[1]).toBe("Ana Souza has 5 Drafts, the most one person can have.");
    const full = { appId: null, state: "refused", code: "workspace_app.apps_limit", max: 10, count: 12 };
    expect(said(full)[1]).toBe("This workspace has 12 of 10 apps. Archive or delete one to make another.");
  });

  test("a card of a state this app doesn't know, or with no name, isn't drawn", () => {
    const kept = { appId: "a1", name: "Orders", state: "live", version: 1, forUserId: ANA };
    const cards = workspaceAppCardsOf({
      workspaceApps: [{ ...kept, state: "sold" }, null, { ...kept, name: "" }, kept],
    });
    expect(cards).toEqual([kept] as typeof cards);
    expect(workspaceAppCardsOf({ workspaceApps: "x" })).toEqual([]);
  });
});
