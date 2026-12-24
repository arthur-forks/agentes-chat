import { describe, expect, test } from "bun:test";
import { en as strings } from "@agenteschat/i18n";
import i18next, { type TFunction } from "i18next";
import type { WorkspaceAppReachPiece, WorkspaceAppReachRequest } from "../src/index";
import {
  accessChange,
  accessOf,
  choosesHistory,
  type PlacePiece,
  pieceNotes,
  pieceTitle,
  reachGroups,
  reachStanding,
  sweep,
  sweepOf,
  ticksOf,
} from "../src/lib/workspace-app-reach";

const i18n = i18next.createInstance();
await i18n.init({ lng: "en", resources: { en: { translation: strings } }, interpolation: { escapeValue: false } });
const t = i18n.t as unknown as TFunction;

const person = (id: string, over: object = {}): WorkspaceAppReachPiece => ({
  id: `audience:person:${id}`,
  kind: "audience",
  who: { type: "person", id },
  level: "use",
  ...over,
});
const tool = (name: string, over: object = {}): WorkspaceAppReachPiece => ({
  id: `tool:${name}`,
  kind: "tool",
  tool: name,
  title: name,
  description: "",
  does: "read",
  choice: "ask",
  decides: false,
  ...over,
});
const host = (name: string, over: object = {}): WorkspaceAppReachPiece => ({
  id: `host:${name}`,
  kind: "host",
  host: name,
  ...over,
});
const anySite: WorkspaceAppReachPiece = { id: "web", kind: "web", anywhere: true };
const request = (over: Partial<WorkspaceAppReachRequest> = {}): WorkspaceAppReachRequest => ({
  id: "r1",
  status: "pending",
  app: { id: "a1", handle: "orders", name: "Orders" },
  version: 6,
  why: null,
  askedBy: { userId: "u1", agentId: null },
  createdAt: "2026-12-23T12:00:00.000Z",
  sent: false,
  pieces: [person("ana")],
  skills: [],
  decides: false,
  decider: null,
  decidedBy: null,
  decidedAt: null,
  approved: [],
  next: null,
  ...over,
});
const names = { meId: "u1", person: (id: string) => id, agent: (id: string) => id, role: () => "Sales" };

describe("ticking a request", () => {
  const anywhere = tool("fetch", { anywhere: true });
  const pieces = [person("ana"), person("bia"), anywhere];

  test("what reaches anywhere starts unticked, and no button ticks it with the rest", () => {
    expect([...ticksOf(pieces)]).toEqual(["audience:person:ana", "audience:person:bia"]);
    const none = new Set<string>();
    expect(sweepOf(pieces, none)).toBe("tick");
    expect(sweep(pieces, none).has(anywhere.id)).toBe(false);
    // With all it ticks ticked, the button unticks, what the person ticked by itself too.
    const all = new Set(pieces.map(({ id }) => id));
    expect(sweepOf(pieces, ticksOf(pieces))).toBe("untick");
    expect(sweep(pieces, all).size).toBe(0);
    // Ticked by a person, it stays as another group is ticked.
    expect(sweep([tool("a"), tool("b")], new Set([anywhere.id])).has(anywhere.id)).toBe(true);
    // Nothing for a button to tick at once.
    expect(sweepOf([person("ana"), anywhere], none)).toBeNull();
  });

  test("past six things it is read under headings", () => {
    const tools = ["a", "b", "c", "d", "e"].map((name) => tool(name));
    expect(reachGroups([...tools, person("ana")]).map(({ kind }) => kind)).toEqual([null]);
    expect(reachGroups([...tools, person("ana"), person("bia")]).map((g) => [g.kind, g.pieces.length])).toEqual([
      ["audience", 2],
      ["tool", 5],
    ]);
    // What leaves the workspace is read first, any public site with the hosts that are named.
    const all = reachGroups([...tools, person("ana"), host("api.example.com"), anySite]);
    expect(all.map((g) => [g.kind, g.pieces.length])).toEqual([
      ["outside", 2],
      ["audience", 1],
      ["tool", 5],
    ]);
  });
});

test("a host says what it lets the app do, and any public site warns", () => {
  expect(pieceTitle(t, host("api.example.com"), names)).toBe("It can call api.example.com");
  expect(pieceNotes(t, host("api.example.com"))).toEqual([]);
  expect(pieceNotes(t, host("search.example.com", { postReads: true })).join()).toContain("only read");
  expect([...ticksOf([host("api.example.com"), anySite])]).toEqual(["host:api.example.com"]);
  expect(pieceNotes(t, anySite).join()).toContain("any address on the internet");
});

test("a channel's history is a choice, but not where the app only asks to post in the one it reads", () => {
  const room = {
    id: "place:room",
    kind: "place",
    is: "channel",
    need: "room",
    label: "Orders",
    history: true,
  } as const;
  const chooses = (over: object, picked?: string) => choosesHistory({ ...room, ...over } as PlacePiece, picked);
  expect(chooses({}, "general")).toBe(true);
  expect(chooses({ now: "general", adds: ["history"] }, "general")).toBe(false);
  expect(chooses({ now: "general", adds: ["post"] }, "general")).toBe(false);
  expect(chooses({ now: "general", adds: ["post"] }, "sales")).toBe(true);
});

test("an account says where its secrets go and what the app reads of it, and only what is new of one it has", () => {
  const account: WorkspaceAppReachPiece = {
    id: "account:shop",
    kind: "account",
    account: "shop",
    hosts: ["api.example.com", "login.example.com"],
    readable: ["user"],
    fields: [
      { name: "user", label: "User name", kind: "plain", readable: true },
      { name: "password", label: null, kind: "secret", readable: false },
    ],
  };
  expect(pieceTitle(t, account, names)).toBe("It can use the account shop");
  expect(pieceNotes(t, account)).toEqual([
    "Its secrets go only to api.example.com and login.example.com.",
    "The app's code can read “User name” itself.",
  ]);
  const more = { ...account, adds: { hosts: ["login.example.com"], readable: ["password"] } };
  expect(pieceTitle(t, more, names)).toBe("It can do more with the account shop");
  expect(pieceNotes(t, more)).toEqual([
    "Its secrets go to login.example.com too.",
    "The app's code can read “password” itself.",
  ]);
});

test("a piece says who may do what, and a request where it stands", () => {
  expect(pieceTitle(t, person("Ana"), names)).toBe("Ana can use it");
  expect(pieceTitle(t, person("Ana", { level: "edit", from: "use" }), names)).toBe("Ana can change it too");
  expect(pieceTitle(t, person("x", { who: { type: "role", id: "r" } }), names)).toContain("Sales");
  const standing = (over: Partial<WorkspaceAppReachRequest>) => reachStanding(t, request(over), names);
  expect(standing({ decides: true })).toBe("Waiting for you");
  expect(standing({})).toBe("Not sent yet");
  expect(standing({ sent: true, decider: { id: "u2", name: "Bia" } })).toBe("Sent to Bia");
  expect(standing({ sent: true })).toBe("Sent to whoever manages apps");
  const decided = { status: "approved", decidedBy: { id: "u2", name: "Bia" } } as const;
  expect(standing({ ...decided, approved: ["audience:person:ana"] })).toBe("Approved by Bia");
  expect(standing({ ...decided, pieces: [person("ana"), tool("a")], approved: ["tool:a"] })).toBe("1 of 2 approved");
});

describe("who may use an app", () => {
  const access = {
    audience: [{ who: { type: "everyone" as const }, level: "use" as const, approvedAt: "2026-12-23T12:00:00.000Z" }],
    request: request({ pieces: [person("ana", { level: "edit" }), tool("a")] }),
  };

  test("what is asked already is on the list, waiting", () => {
    const { levels, waiting, tools } = accessOf(access);
    expect([...levels]).toEqual([
      ["everyone", "use"],
      ["u:ana", "edit"],
    ]);
    expect([...waiting]).toEqual(["u:ana"]);
    expect(tools).toBe(true);
  });

  test("only what changed is sent", () => {
    const before = accessOf(access);
    expect(accessChange(before, { ...before, why: "They sell" })).toBeNull();
    const levels = new Map(before.levels);
    levels.delete("everyone");
    levels.set("r:sales", "use");
    expect(accessChange(before, { levels, tools: false, why: " They sell " })).toEqual({
      changes: [
        { who: { type: "everyone" }, level: null },
        { who: { type: "role", id: "sales" }, level: "use" },
      ],
      tools: false,
      why: "They sell",
    });
  });
});
