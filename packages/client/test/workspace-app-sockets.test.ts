import { describe, expect, test } from "bun:test";
import { en as strings } from "@agenteschat/i18n";
import i18next, { type TFunction } from "i18next";
import type { WorkspaceAppSocket } from "../src/index";
import { socketRow } from "../src/lib/workspace-app-sockets";

const i18n = i18next.createInstance();
await i18n.init({ lng: "en", resources: { en: { translation: strings } }, interpolation: { escapeValue: false } });
const t = i18n.t as unknown as TFunction;

/* An app's connections to outside services, in words (ADR 0408 §10). */

const NOW = new Date("2026-12-24T12:00:00.000Z");
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();
const plain = (text: string) => text.replace(/[\u00a0\u202f]/g, " ");
const row = (over: Partial<WorkspaceAppSocket> = {}, isNamed = false) => {
  const one: WorkspaceAppSocket = {
    ...{ id: "s1", host: "stream.example.com", openedIn: "listener", openedBy: "prices", openedAt: ago(180) },
    ...{ received: { messages: 1200, bytes: 1_572_864 }, sent: { messages: 1, bytes: 12 }, closed: null },
    ...over,
  };
  const { state, tone, when, facts } = socketRow(t, "en", one, { isNamed, now: NOW });
  return { state, tone, when: plain(when), facts: plain(facts) };
};
const closed = (over: Partial<NonNullable<WorkspaceAppSocket["closed"]>>) =>
  row({ closed: { at: ago(60), by: "server", code: null, reason: null, ...over } });

test("an open one says where to, since when, how much went each way and, among others, what opened it", () => {
  expect(row()).toEqual({
    ...{ state: "stream.example.com", tone: "neutral", when: "today 9:00 AM" },
    facts: "Open for 3 h · 1,200 messages received (1.5 MB) · 1 message sent (12 bytes)",
  });
  expect(row({}, true).facts).toStartWith("Opened by prices · Open for 3 h");
});

describe("a closed one", () => {
  test("says why, when, and how long it was open", () => {
    const { state, when, facts } = closed({ reason: "too_slow", code: 1013 });
    expect([state, when]).toEqual(["One side took too long to read its messages", "today 11:00 AM"]);
    expect(facts).toStartWith("stream.example.com · Open for 2 h");
  });

  test("of the app's or the service's says the code, but the one that means it was over", () => {
    expect(closed({ by: "service", code: 4001 }).state).toBe("The service ended it (code 4001)");
    expect(closed({ by: "service" }).state).toBe("The service ended it");
    expect(closed({ by: "app", code: 1000 }).state).toBe("The app closed it");
  });

  test("for a reason that a newer server gives says who closed it", () => {
    expect(closed({ reason: "moon_phase" }).state).toBe("agentes.chat closed it");
  });
});
