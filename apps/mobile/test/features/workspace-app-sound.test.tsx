import { describe, expect, test } from "bun:test";
import { ApiError } from "@agenteschat/client";
import { act, fireEvent } from "../../../../packages/ui/node_modules/@testing-library/react";
import { type FakeWorkspaceApp, fakeWorkspaceApp, READY } from "../../../web/test/fakes/workspace-apps";
import { audio, given, files as onPhone } from "../native";
import { asked, controls, leave, phone, press, Stacked, seedState, settle, show, swipeBack, words } from "../render";

const RecordSoundRoute = (await import("../../app/(app)/(main)/app-record/[id]")).default;
const { AppScreen } = await import("../../src/features/workspace-apps/AppScreen");
const { callAudio, endCallAudio } = await import("../../src/lib/audio-mode");
const { playingId, stopPlayback } = await import("../../src/features/voice/playback");

/* What a person hears and records on an app's page on the phone (ADR 0415 §5). */

const FOLDER = "Zm9sZGVy.c2lnbmVk";
const HELLO = "aGVsbG8.c2lnbmVk";
const files = { [HELLO]: { name: "hello.ogg", type: "audio/ogg", size: 900, durationMs: 4000 } };
const page = () => document.querySelector<HTMLElement>("[data-web-view]") as HTMLElement;
const told = (type: string) =>
  phone.ran.flatMap((code) => {
    const at = code.indexOf('("');
    if (at < 0) return [];
    const said = JSON.parse(JSON.parse(code.slice(at + 1, code.lastIndexOf('")') + 1)));
    return said.type === type ? [said] : [];
  });
const pass = (ms = 100) => act(async () => void (await Bun.sleep(ms)));

async function open(over: Partial<FakeWorkspaceApp> = {}) {
  const state = seedState({ openedApps: [fakeWorkspaceApp({ files, ...over })] });
  await show(<Stacked first={<AppScreen app="orders" />} screens={{ "/app-record/[id]": RecordSoundRoute }} />, {
    state,
  });
  const web = page();
  const post = async (data: string) => {
    await act(async () => given.get(web)?.onMessage({ nativeEvent: { data } }));
    await settle();
  };
  await post(READY);
  return {
    state,
    say: (message: object) => post(JSON.stringify({ agentes: 1, ...message })),
    touch: () => act(async () => void fireEvent.touchStart(web)),
  };
}
const record = { type: "record", id: 1, to: FOLDER };
/** Recorded for a moment, `ms` by the recorder's own count. */
async function recorded(ms = 3000, over?: Partial<FakeWorkspaceApp>) {
  const app = await open(over);
  Object.assign(audio, { allowed: true, ms });
  await app.touch();
  await app.say(record);
  await press("Record audio");
  await pass(400);
  return app;
}

describe("a sound on an app's page on the phone", () => {
  const play = { type: "sound", ref: HELLO, to: "play", at: 2 };
  test("plays from where the page asks once the person pressed, and the page hears how it goes", async () => {
    const { say, touch } = await open();
    await say(play);
    expect(audio.log).not.toContain(`plays ${HELLO}`);
    await touch();
    await say(play);
    await pass();
    expect(audio.log).toContain(`plays ${HELLO}`);
    expect(audio.at).toBe(2);
    const news = told("sound").map(({ sound }) => sound);
    expect(news[0]).toMatchObject({ ref: HELLO, state: "starting", at: 2 });
    expect(news.at(-1)).toEqual({ ref: HELLO, state: "playing", at: 2, length: 4 });
    await say({ ...play, to: "pause" });
    expect(told("sound").at(-1).sound).toMatchObject({ state: "paused", at: 2 });
    expect(playingId()).toBeNull();
  });

  test("stops as another voice plays, and as the page goes", async () => {
    const { say, touch } = await open();
    await touch();
    await say(play);
    await pass();
    await act(async () => stopPlayback());
    expect(told("sound").at(-1).sound.state).toBe("paused");
    await say(play);
    await pass();
    expect(playingId()).not.toBeNull();
    await leave();
    expect(playingId()).toBeNull();
  });

  test("one the phone can't play says so, and none plays during a call", async () => {
    const { say, touch } = await open();
    audio.silent = true;
    await touch();
    await say(play);
    await pass();
    expect(told("sound").at(-1).sound.state).toBe("failed");
    audio.silent = false;
    await act(async () => callAudio(() => {}));
    await say(play);
    await pass();
    expect(playingId()).toBeNull();
    expect(words()).toContain("Voice messages wait until the call ends");
    await act(async () => void endCallAudio());
  });
});

describe("a recording for an app on the phone", () => {
  test("starts at the person's press on our screen, and goes to the app once they add it", async () => {
    const { say, touch, state } = await open();
    audio.allowed = true;
    await say(record);
    expect(phone.opened).toEqual([]);
    await touch();
    await say(record);
    expect(words()).toContain("Orders gets the recording only when you add it.");
    expect(phone.opened.at(-1)).not.toContain(FOLDER);
    expect(audio.on).toBe(false);
    await press("Record audio");
    await pass(400);
    expect(audio.on).toBe(true);
    expect(asked(state, "workspaceApps.addFile")).toEqual([]);
    await press("Add recording");
    await pass(200);
    expect(audio.on).toBe(false);
    expect(asked(state, "workspaceApps.addFile").map((args) => args.slice(1))).toEqual([
      ["app-orders", FOLDER, "recording.m4a"],
    ]);
    expect(told("reply").at(-1)).toMatchObject({ id: 1, value: [{ path: "in/recording.m4a", seconds: 3 }] });
    expect(words()).not.toContain("Record for Orders");
    expect([...onPhone.keys()].filter((uri) => uri.endsWith(".m4a"))).toEqual([]);
  });

  test("the press that allows the microphone records too", async () => {
    const { say, touch } = await open();
    await touch();
    await say(record);
    audio.grants = true;
    await press("Record audio");
    await pass(400);
    expect(audio.on).toBe(true);
  });

  test("paused, it goes on, and in parts that can't be made one every part goes", async () => {
    const { state } = await recorded();
    audio.joins = false;
    await press("Pause");
    await pass();
    await press("Keep recording");
    await pass(200);
    await press("Add recording");
    await pass(200);
    expect(asked(state, "workspaceApps.addFile")).toHaveLength(2);
    expect(told("reply").at(-1).value).toHaveLength(2);
  });

  test("a step back with nothing said tells the page nothing was", async () => {
    const { say, touch } = await open();
    await touch();
    await say(record);
    await swipeBack();
    await pass(5);
    expect(told("reply").at(-1)).toMatchObject({ id: 1, value: null });
  });

  test("as long as one may be, it stops there, to be heard and added", async () => {
    await recorded(5 * 60_000);
    await pass();
    expect(audio.on).toBe(false);
    expect(words()).toContain("This is as long as a recording can be.");
    expect(controls()).not.toContain("Keep recording");
    expect(controls()).toContain("Add recording");
  });

  test("one that can't go says why, and goes again as it was", async () => {
    let isPaused = true;
    await recorded(3000, {
      takes: async ({ name, type, size }, { onceSent }) => {
        if (isPaused) throw new ApiError(409, "workspace_app.paused", "");
        await onceSent?.();
        return { path: `in/${name}`, name, type, size };
      },
    });
    await press("Add recording");
    await pass(200);
    expect(words()).toContain("This app is paused.");
    isPaused = false;
    await press("Try again");
    await pass();
    expect(told("reply").at(-1)).toMatchObject({ value: [{ path: "in/recording.m4a", seconds: 3 }] });
  });
});
