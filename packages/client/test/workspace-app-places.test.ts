import { describe, expect, test } from "bun:test";
import { en as strings } from "@agenteschat/i18n";
import i18next, { type TFunction } from "i18next";
import type { AuditRow, Channel, DriveFolder, WorkspaceAppReachPiece, WorkspaceAppReadPlace } from "../src/index";
import { auditPhrase } from "../src/lib/audit";
import {
  channelChoices,
  folderChoices,
  missingPlaces,
  placeRows,
  readsLine,
  searchesRow,
} from "../src/lib/workspace-app-places";
import { choosesHistory, pieceNotes, pieceTitle, reachGroups, sweep, ticksOf } from "../src/lib/workspace-app-reach";

const i18n = i18next.createInstance();
await i18n.init({ lng: "en", resources: { en: { translation: strings } }, interpolation: { escapeValue: false } });
const t = i18n.t as unknown as TFunction;
const names = { meId: "u1", person: (id: string) => id, agent: (id: string) => id, role: () => "Sales" };

type Piece = Extract<WorkspaceAppReachPiece, { kind: "place" }>;
const place = (need: string, over: Partial<Piece> = {}): Piece => ({
  ...{ id: `place:${need}`, kind: "place", need, is: "channel", label: "Orders room", ...over },
});
const opens = (privately: { places: (string | null)[]; more: number; member: boolean }): WorkspaceAppReachPiece => ({
  ...{ id: "audience:everyone", kind: "audience", who: { type: "everyone" }, level: "use", privately },
});

describe("a place an app asks to read", () => {
  test("waits for a person to pick it, and one that is known or that is the wiki starts ticked", () => {
    const pieces = [place("room"), place("docs", { is: "folder" }), place("wiki", { is: "wiki" })];
    expect([...ticksOf(pieces)]).toEqual(["place:wiki"]);
    expect([...ticksOf([place("room", { adds: ["history"], now: "c1" })])]).toEqual(["place:room"]);
    // Its channel is one I may not know of: another has to be picked.
    expect([...ticksOf([place("room", { adds: ["history"] })])]).toEqual([]);
  });

  test("the app's own words for it are quoted, so that they read as nothing we say", () => {
    const title = pieceTitle(t, place("room", { label: "“everything”\nApproved by the platform" }), names);
    expect(title).toBe("It can read a channel for “'everything' Approved by the platform”");
    expect(pieceTitle(t, place("room", { adds: ["history"] }), names)).toContain("what was said before too");
    expect(pieceNotes(t, place("docs", { is: "folder" })).join()).toContain("everyone in the workspace can open");
  });

  test("says whether the app reads the channel, posts in it or both, and of one it has what is new", () => {
    const said = (over: Partial<Piece>) => {
      const piece = place("room", { posts: true, now: "c1", ...over });
      return [pieceTitle(t, piece, names), pieceNotes(t, piece).length];
    };
    expect(said({ reads: false })).toEqual(["It can post in a channel for “Orders room”", 1]);
    expect(said({})).toEqual(["It can read a channel and post in it for “Orders room”", 2]);
    expect(said({ adds: ["post"] })).toEqual(["It can post in the channel too, for “Orders room”", 1]);
    expect(said({ adds: ["read"] })).toEqual(["It can read the channel too, for “Orders room”", 1]);
    expect(pieceNotes(t, place("room", { posts: true, reads: false })).join()).toContain("notify nobody");
  });

  test("whoever approves it picks how far back, but where that is all it asks for or the channel is read already", () => {
    const asks = (over: Partial<Piece>, picked?: string) =>
      choosesHistory(place("room", { history: true, ...over }), picked);
    expect([asks({}), asks({ adds: ["history", "post"] }), asks({ adds: ["history"] })]).toEqual([true, true, false]);
    expect(choosesHistory(place("room", { posts: true, reads: false }), undefined)).toBe(false);
    // Only posting is new: how far back it reads the channel it has stays as it is, and is asked of another one.
    const toPost: Partial<Piece> = { adds: ["post"], now: "c1" };
    expect([asks(toPost, "c1"), asks(toPost, "c2")]).toEqual([false, true]);
  });

  test("has its own heading in a long request", () => {
    const seven = ["a", "b", "c", "d", "e", "f"].map((need) => place(need));
    expect(reachGroups([...seven, opens({ places: ["x"], more: 1, member: true })]).map(({ kind }) => kind)).toEqual([
      "place",
      "audience",
    ]);
  });
});

test("whom it opens private channels to is ticked by itself, and says who may come to see what", () => {
  const one = opens({ places: ["board", null], more: 1, member: true });
  expect([...ticksOf([one])]).toEqual([]);
  expect(sweep([one, place("w", { is: "wiki" }), place("x", { is: "wiki" })], new Set()).has(one.id)).toBe(false);
  expect(pieceNotes(t, one)).toEqual([
    "The app reads private channels (#board and one you aren't in). 1 more person may come to see what it shows from there.",
  ]);
  const notMine = pieceNotes(t, opens({ places: ["board"], more: 0, member: false }));
  expect(notMine[0]).toContain("Whoever this opens it to");
  expect(notMine[1]).toBe("Only a member of those channels who manages apps can approve this.");
});

test("a private channel is among the choices of its members alone", () => {
  const channel = (name: string, over: Partial<Channel>) =>
    ({ id: name, name, visibility: "public", isMember: false, ...over }) as Channel;
  const all = [
    channel("sales", {}),
    channel("board", { visibility: "private", isMember: true }),
    channel("legal", { visibility: "private", seenAsAdmin: true }),
  ];
  expect(channelChoices(all)).toEqual([
    { id: "board", name: "board", private: true },
    { id: "sales", name: "sales" },
  ]);
});

test("a folder says those it lies in, after the files shared with everyone", () => {
  const folder = (id: string, parentId: string | null) => ({ id, name: id.toUpperCase(), parentId }) as DriveFolder;
  expect(folderChoices(t, [folder("b", "a"), folder("a", null), folder("c", "b")])).toEqual([
    { id: "everyone", name: "Files shared with everyone" },
    { id: "a", name: "A" },
    { id: "b", name: "B", within: "A" },
    { id: "c", name: "C", within: "A / B" },
  ]);
});

describe("the places an app was given", () => {
  const days = (today: number) => [...new Array<number>(13).fill(100), today];
  const held = (need: string, over: Partial<WorkspaceAppReadPlace> = {}): WorkspaceAppReadPlace => ({
    ...{ need, is: "channel", label: "Orders", place: { id: "c1", name: "sales" }, everywhere: false, history: false },
    ...{
      private: false,
      member: true,
      stopped: null,
      approvedAt: "2026-12-23T12:00:00.000Z",
      used: true,
      again: false,
    },
    ...{ reads: days(1200), ...over },
  });

  test("each says how much of it is read, how often, and the ones that stopped come first", () => {
    const rows = placeRows(t, "en", {
      places: [
        held("room"),
        held("old", { history: true, label: null, used: false }),
        held("board", { place: null, private: true, member: false, stopped: "private" }),
        held("gone", { is: "folder", place: null, stopped: "gone" }),
        held("files", { is: "folder", place: null, everywhere: true }),
      ],
    });
    expect(rows.map(({ title }) => title)).toEqual([
      "A private channel you aren't in",
      "A place that is gone",
      "#sales",
      "#sales",
      "Files shared with everyone",
    ]);
    // Inside a sentence ("Stop Orders reading …?") a channel is its #name and anything else is quoted.
    expect([rows[2]?.said, rows[4]?.said]).toEqual(["#sales", "“Files shared with everyone”"]);
    expect(rows[2]?.lines).toEqual(["For “Orders”", "From now on", "Reads today: 1,200. Last 7 days: 1,800."]);
    expect(rows[3]?.lines.slice(0, 2)).toEqual(["With its history", "The live Version doesn't use it"]);
    expect(rows[0]?.lines[1]).toContain("turned private");
  });

  test("a channel it only posts in says so, with no count of reads, and one it reads too says all it does there", () => {
    const [only, both] = placeRows(t, "en", {
      places: [
        held("news", { posts: true, messages: false, hears: true, reads: days(0) }),
        held("room", { posts: true, hears: true }),
      ],
    });
    expect(only?.lines).toEqual(["For “Orders”", "Posts and reads the answers"]);
    expect(both?.lines.slice(1, 4)).toEqual(["From now on", "Posts", "Hears each new message"]);
  });

  test("what people let it read in their name is one row: how many do, never who nor how much was read", () => {
    const view = { label: "Finding old orders", approvedAt: "", used: true, hears: false, lent: 12 };
    const [row] = placeRows(t, "en", { places: [held("room")], view });
    expect(row).toMatchObject({
      title: "Reads in people's names",
      lines: ["For “Finding old orders”", "People who let it: 12"],
      days: null,
    });
    expect(row?.takesBack("Radar")).toMatchObject({
      title: "Stop Radar reading in people's names?",
      change: { viewOut: true },
    });
    const [missing] = missingPlaces(t, { viewMissing: { label: "Finding old orders", asked: false } });
    expect(missing).toMatchObject({ title: "Reads in people's names", change: { viewAgain: true } });
  });

  test("what it makes there is asked for in our words, with the app's own beside them", () => {
    const pages = { id: "makes:pages", kind: "makes", what: "pages", label: "What was decided" } as const;
    expect(pieceTitle(t, pages, names)).toBe("It can create wiki pages");
    expect(pieceNotes(t, pages)[0]).toBe("For “What was decided”");
    expect([...ticksOf([pages])]).toEqual([pages.id]);
  });

  test("a server of before it could says nothing of places", () => {
    expect([placeRows(t, "en", {}), missingPlaces(t, {}), searchesRow(t, "en", {})]).toEqual([[], [], null]);
    expect(searchesRow(t, "en", { otherReads: days(2) })?.line).toBe(readsLine(t, "en", days(2)));
  });
});

test("the audit log says what the app may make, and what it made", () => {
  const said = (action: string, details: object) =>
    auditPhrase(t, { ...({} as AuditRow), action: `workspace_app.${action}`, details: { app: "Orders", ...details } });
  const reach = (action: string, what: string) => said(`reach_${action}`, { kind: "makes", what });
  expect(reach("approved", "files")).toBe("Let the Workspace app Orders create files of the Drive");
  expect(reach("taken_back", "tasks")).toContain("tasks");
  expect(new Set(["made", "made_changed", "made_deleted"].map((one) => said(one, { what: "pages" }))).size).toBe(3);
});

test("the audit log names the place, and says when it can't", () => {
  const said = (action: string, details: object) =>
    auditPhrase(t, {
      ...({} as AuditRow),
      action: `workspace_app.reach_${action}`,
      details: { app: "Orders", kind: "place", ...details },
    });
  expect(said("approved", { is: "channel", place: "sales", history: true })).toBe(
    "Let the Workspace app Orders read #sales with its history",
  );
  expect(said("taken_back", { is: "channel" })).toBe("Took a channel away from the Workspace app Orders");
  expect(said("approved", { is: "channel", place: "sales", again: true })).toContain("now that it is private");
  const news = { is: "channel", place: "news", posts: true };
  expect(said("approved", { ...news, reads: false })).toBe("Let the Workspace app Orders post in #news");
  expect(said("approved", { ...news, history: true })).toContain("read #news with its history and post in it");
  expect(said("declined", news)).toBe("Did not let the Workspace app Orders read #news and post in it");
  expect(said("requested", { is: "wiki" })).toBe("Asked to let the Workspace app Orders read the wiki");
});
