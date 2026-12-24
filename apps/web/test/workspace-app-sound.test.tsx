import { afterEach, beforeEach, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { ApiError } from "@agenteschat/client";
import { fakeMicrophone } from "@agenteschat/ui/testing";
import { act, cleanup } from "@testing-library/react";
import { ATLAS_ID, ENG_ID, ORG_ID, seedState } from "./fake-api";
import { openedApp, reply } from "./fakes/app-page";
import { fakeVoiceCalls } from "./fakes/calls";
import type { FakeWorkspaceApp } from "./fakes/workspace-apps";
import { screen, settle } from "./render";

const FOLDER = "Zm9sZGVy.c2lnbmVk";
const HELLO = "aGVsbG8.c2lnbmVk";
const BYE = "Ynll.c2lnbmVk";
const files = {
  [HELLO]: { name: "hello.ogg", type: "audio/ogg", size: 900, durationMs: 4200 },
  [BYE]: { name: "bye.ogg", type: "audio/ogg", size: 900 },
};

/** The browser's player standing in. */
class FakeAudio {
  private readonly hearing = new Map<string, Set<() => void>>();
  currentTime = 0;
  duration = Number.POSITIVE_INFINITY;
  paused = true;
  ended = false;
  onerror: (() => void) | null = null;
  constructor(readonly src: string) {
    made.push(this);
  }
  play() {
    this.paused = false;
    this.is("play");
    this.is("playing");
    return Promise.resolve();
  }
  pause() {
    if (this.paused) return;
    this.paused = true;
    this.is("pause");
  }
  addEventListener(event: string, hear: () => void, { signal }: { signal?: AbortSignal } = {}) {
    const all = this.hearing.get(event) ?? new Set();
    this.hearing.set(event, all.add(hear));
    signal?.addEventListener("abort", () => all.delete(hear));
  }
  is(event: string) {
    for (const hear of this.hearing.get(event) ?? []) hear();
  }
}
/** Every sound the page made play. */
let made: FakeAudio[] = [];

const realAudio = globalThis.Audio;
let microphone: ReturnType<typeof fakeMicrophone> | undefined;
beforeEach(() => {
  made = [];
  globalThis.Audio = FakeAudio as unknown as typeof Audio;
});
afterEach(() => {
  cleanup();
  microphone?.();
  microphone = undefined;
  globalThis.Audio = realAudio;
  Reflect.deleteProperty(navigator, "userActivation");
});

const opened = (over: Partial<FakeWorkspaceApp> = {}, state = seedState()) => openedApp({ files, ...over }, state);
const dialog = () => document.querySelector("[role=dialog]");
const button = (name: string) => screen().getByRole<HTMLButtonElement>("button", { name });
const speak = () => act(() => Bun.sleep(800));
const news = (ref: string, state: string, at = 0, length: number | null = null) => ({
  agentes: 1,
  type: "sound",
  sound: { ref, state, at, length },
});

test("a sound plays from where the page asks, as the person who looks, and the page hears how it goes", async () => {
  const { say, heard } = await opened();
  await say({ type: "sound", ref: HELLO, to: "play", at: 2 });
  expect(made.map(({ src, currentTime }) => [src, currentTime])).toEqual([[`/api/app/files/app-orders/${HELLO}`, 2]]);
  expect(heard).toEqual([news(HELLO, "starting", 2), news(HELLO, "playing", 2)]);
  const [audio] = made as [FakeAudio];
  audio.duration = 4.2;
  audio.currentTime = 3;
  audio.is("timeupdate");
  await say({ type: "sound", ref: HELLO, to: "pause" });
  expect(audio.paused).toBe(true);
  expect(heard.slice(2)).toEqual([news(HELLO, "playing", 3, 4.2), news(HELLO, "paused", 3, 4.2)]);
});

test("one sound plays at a time, and none once the page is gone", async () => {
  const { say, app } = await opened();
  await say({ type: "sound", ref: HELLO, to: "play" });
  await say({ type: "sound", ref: BYE, to: "play" });
  expect(made.map(({ paused }) => paused)).toEqual([true, false]);
  await act(async () => void app.router.navigate({ to: "/org/$orgId/apps", params: { orgId: ORG_ID } }));
  await settle(6);
  expect(made.map(({ paused }) => paused)).toEqual([true, true]);
});

test("a page starts no sound without a press, and always stops one", async () => {
  const { say, press } = await opened();
  press(false);
  await say({ type: "sound", ref: HELLO, to: "play" });
  expect(made).toHaveLength(0);
  press();
  await say({ type: "sound", ref: HELLO, to: "play" });
  press(false);
  await say({ type: "sound", ref: HELLO, to: "pause" });
  expect(made.map(({ paused }) => paused)).toEqual([true]);
});

test("one the browser can't play says so, and is asked of the server again at the next press", async () => {
  const { say, heard } = await opened();
  await say({ type: "sound", ref: HELLO, to: "play" });
  await act(async () => made[0]?.onerror?.());
  expect(heard.at(-1)).toEqual(news(HELLO, "failed"));
  await say({ type: "sound", ref: HELLO, to: "play" });
  expect(made).toHaveLength(2);
  expect(heard.at(-1)).toEqual(news(HELLO, "playing"));
});

test("the page learns how long a sound plays, and nothing of one that it made up", async () => {
  const { say, heard } = await opened();
  await say({ type: "length", id: 1, ref: HELLO });
  await say({ type: "length", id: 2, ref: "bWFkZQ.dXA" });
  expect(heard).toEqual([reply(1, 4200), reply(2, null)]);
});

test("the microphone opens as the person presses Record in our dialog, and the page hears once they add it", async () => {
  let isOpen = false;
  microphone = fakeMicrophone(async () => {
    isOpen = true;
    return { getTracks: () => [{ stop: () => (isOpen = false) }] };
  });
  const { say, heard, calls, click } = await opened();
  await say({ type: "record", id: 1, to: FOLDER });
  expect(dialog()?.textContent).toContain("Orders só recebe a gravação quando você adicionar.");
  expect(isOpen).toBe(false);
  expect(button("Adicionar gravação").disabled).toBe(true);
  await click("Gravar áudio");
  expect(isOpen).toBe(true);
  await speak();
  expect(heard).toEqual([]);
  expect(calls("addFile")).toEqual([]);
  await click("Adicionar gravação");
  expect(isOpen).toBe(false);
  expect(calls("addFile").map(({ args }) => args)).toEqual([[ORG_ID, "app-orders", FOLDER, "recording.webm"]]);
  expect(heard).toEqual([
    reply(1, [expect.objectContaining({ path: "in/recording.webm", seconds: expect.any(Number) })]),
  ]);
  const [{ seconds }] = (heard[0] as { value: [{ seconds: number }] }).value;
  expect(seconds).toBeGreaterThan(0.6);
  expect(dialog()).toBeNull();
});

test("a page opens no recorder without a press, and one closed gives it nothing", async () => {
  microphone = fakeMicrophone();
  const { say, heard, press, click, calls } = await opened();
  press(false);
  await say({ type: "record", id: 1, to: FOLDER });
  expect(dialog()).toBeNull();
  press();
  await say({ type: "record", id: 2, to: FOLDER });
  await click("Cancelar");
  expect(dialog()).toBeNull();
  expect(heard).toEqual([reply(1, null), reply(2, null)]);
  expect(calls("addFile")).toEqual([]);
});

test("a refused microphone says how to allow it, and the person may try again", async () => {
  let isRefused = true;
  microphone = fakeMicrophone(async () => {
    if (isRefused) throw new DOMException("no", "NotAllowedError");
    return { getTracks: () => [{ stop: () => {} }] };
  });
  const { say, click } = await opened();
  await say({ type: "record", id: 1, to: FOLDER });
  await click("Gravar áudio");
  expect(dialog()?.textContent).toContain("microfone");
  isRefused = false;
  await click("Gravar áudio");
  expect(screen().getByRole("group", { name: "Gravando áudio" })).toBeTruthy();
});

test("a microphone that goes away keeps what was said, to be added", async () => {
  microphone = fakeMicrophone();
  const { say, click, calls } = await opened();
  await say({ type: "record", id: 1, to: FOLDER });
  await click("Gravar áudio");
  await speak();
  await act(async () => microphone?.lose());
  expect(dialog()?.textContent).toContain("O microfone parou.");
  expect(screen().queryByRole("button", { name: "Continuar gravando" })).toBeNull();
  await click("Adicionar gravação");
  expect(calls("addFile")).toHaveLength(1);
});

test("one that couldn't go says why, and goes again as it was", async () => {
  microphone = fakeMicrophone();
  let isPaused = true;
  const { say, heard, click } = await opened({
    takes: async (file, { onceSent }) => {
      if (isPaused) throw new ApiError(409, "workspace_app.paused", "");
      await onceSent?.();
      return { path: `in/${file.name}`, name: file.name, type: file.type, size: file.size };
    },
  });
  await say({ type: "record", id: 1, to: FOLDER });
  await click("Gravar áudio");
  await speak();
  await click("Adicionar gravação");
  expect(heard).toEqual([]);
  isPaused = false;
  await click("Tentar de novo");
  expect(heard).toEqual([reply(1, [expect.objectContaining({ path: "in/recording.webm" })])]);
});

test("a call answered while recording ends it, and says what became of it", async () => {
  microphone = fakeMicrophone();
  const state = seedState();
  state.voiceCalls = fakeVoiceCalls({
    live: [
      {
        id: "call-eng",
        channelId: ENG_ID,
        kind: "channel",
        state: "live",
        startedAt: new Date().toISOString(),
        endedAt: null,
        endReason: null,
        participants: [{ kind: "agent", id: ATLAS_ID, state: "in", voice: "on" }],
      },
    ],
  });
  const { say, heard, click, app, calls } = await opened({}, state);
  await say({ type: "record", id: 1, to: FOLDER });
  await click("Gravar áudio");
  await speak();
  const socket = app.sockets.sockets.find((s) => s.url.includes("/api/ws")) ?? app.sockets.last();
  const from = { kind: "agent", id: ATLAS_ID };
  await act(async () => {
    socket.open();
    socket.push({
      type: "event",
      scope: "user",
      event: { type: "call.ringing", callId: "call-eng", channelId: ENG_ID, from },
    });
  });
  await settle(6);
  await click("Atender");
  await settle(8);
  expect(screen().queryByRole("group", { name: "Gravando áudio" })).toBeNull();
  expect(document.body.textContent).toContain("Gravação apagada.");
  expect(calls("addFile")).toEqual([]);
  expect(heard.filter(({ ok, value }) => ok && value !== null)).toEqual([]);
});
