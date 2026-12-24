import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import type { ShownFile } from "@agenteschat/app-kit/files";
import { act, cleanup, createEvent, fireEvent } from "@testing-library/react";
import { useState } from "react";
import type { SoundNow } from "../src/host";
import { FilePicker, File as FileRow, Image, Recorder, Sound } from "../src/pieces/files";
import type { FileAsk } from "../src/wire";
import { askedFor, body, press, settle, show } from "./around";

/** Whether what is drawn is near the screen. */
let near = true;
globalThis.IntersectionObserver = class {
  constructor(private readonly hear: (seen: { isIntersecting: boolean }[]) => void) {}
  observe = () => this.hear([{ isIntersecting: near }]);
  disconnect = () => {};
} as unknown as typeof IntersectionObserver;

afterEach(() => {
  near = true;
  cleanup();
});

const PHOTO: ShownFile = {
  ref: "r1",
  name: "stall.jpg",
  type: "image/jpeg",
  size: 2_400_000,
  width: 1600,
  height: 1200,
};
const PDF: ShownFile = { ref: "r2", name: "contract.pdf", type: "application/pdf", size: 81_920 };
const drawn = () => document.querySelector("img")?.getAttribute("src") ?? null;

describe("Image", () => {
  test("asks for a small picture that fits its size, and opens the whole one outside the page", async () => {
    const { host } = await show(() => <Image file={PHOTO} label="The stall" />, { files: () => "UklG" });
    expect(askedFor(host, "picture")).toEqual([[{ ref: "r1", width: 480 }]]);
    expect(drawn()).toBe("data:image/webp;base64,UklG");
    await press(body().getByRole("button", { name: "The stall" }));
    expect(askedFor(host, "file")).toEqual([["r1", "open"]]);
  });

  test("a new reference to the same file keeps the picture there until its own came", async () => {
    let give = (_: string) => {};
    let renew = () => {};
    const files = (ask: FileAsk) =>
      ask.type === "picture" && ask.ref === "r1" ? "AAAA" : new Promise((done) => (give = done));
    await show(
      () => {
        const [ref, setRef] = useState("r1");
        renew = () => setRef("r9");
        return <Image file={{ ...PHOTO, ref }} />;
      },
      { files },
    );
    await act(async () => renew());
    expect(drawn()).toBe("data:image/webp;base64,AAAA");
    await act(async () => give("BBBB"));
    expect(drawn()).toBe("data:image/webp;base64,BBBB");
  });

  test("one far down the page asks for nothing yet", async () => {
    near = false;
    const { host } = await show(() => <Image file={PHOTO} />);
    expect(askedFor(host, "picture")).toEqual([]);
  });

  test("hundreds are asked for a few at a time", async () => {
    let going = 0;
    let most = 0;
    const files = async () => {
      most = Math.max(most, ++going);
      await new Promise((done) => setTimeout(done, 1));
      going--;
      return "UklG";
    };
    const all = Array.from({ length: 60 }, (_, i) => ({ ...PHOTO, ref: `r${i}` }));
    const { host } = await show(() => all.map((file) => <Image key={file.ref} file={file} size="sm" />), { files });
    await settle(80);
    expect(most).toBe(6);
    expect(askedFor(host, "picture")).toHaveLength(60);
    expect(document.querySelectorAll("img")).toHaveLength(60);
  });

  test("one that is no picture, can't be small or isn't there says what it is", async () => {
    const { host } = await show(
      () => (
        <>
          <Image file={{ ...PDF, name: "logo.svg", type: "image/svg+xml" }} />
          <Image file={PHOTO} />
          <Image file={null} />
        </>
      ),
      { files: () => null },
    );
    expect(document.querySelector("img")).toBeNull();
    expect(askedFor(host, "picture")).toHaveLength(1);
    // The viewer draws no SVG, so it only downloads.
    await press(body().getByRole("button", { name: "logo.svg" }));
    expect(askedFor(host, "file")).toEqual([["r2", "download"]]);
    expect(
      body()
        .getByRole("button", { name: /isn't here/ })
        .hasAttribute("disabled"),
    ).toBe(true);
  });
});

test("a file's row opens what the viewer shows, and downloads anything", async () => {
  const zip: ShownFile = { ref: "r3", name: "all.zip", type: "application/zip", size: 3 * 1024 * 1024 };
  const { host } = await show(() => (
    <>
      <FileRow file={PDF} />
      <FileRow file={zip} />
      <FileRow file={null} />
    </>
  ));
  expect(body().getByText("PDF · 80 kB")).toBeTruthy();
  await press(body().getByRole("button", { name: "Open: contract.pdf" }));
  await press(body().getByRole("button", { name: "Download: contract.pdf" }));
  expect(body().queryByRole("button", { name: "Open: all.zip" })).toBeNull();
  await press(body().getByRole("button", { name: "Download: all.zip" }));
  expect(askedFor(host, "file")).toEqual([
    ["r2", "open"],
    ["r2", "download"],
    ["r3", "download"],
  ]);
  expect(body().getAllByRole("button")).toHaveLength(3);
});

describe("FilePicker", () => {
  const ADDED = [{ path: "in/shot.png", name: "shot.png", type: "image/png", size: 9 }];
  const shot = () => new File(["x"], "shot.png", { type: "image/png" });
  const data = (files: File[], types = ["Files"]) => ({ files, types }) as unknown as DataTransfer;

  test("hands over what the person added, and nothing when they added none", async () => {
    let give: unknown = null;
    const got: unknown[] = [];
    const { host } = await show(() => <FilePicker to="f1" max={3} onAdd={(files) => got.push(files)} />, {
      files: () => give,
    });
    await press(body().getByRole("button", { name: "Choose files" }));
    expect(got).toEqual([]);
    give = ADDED;
    await press(body().getByRole("button", { name: "Choose files" }));
    expect(got).toEqual([ADDED]);
    expect(askedFor(host, "pick")[0]).toEqual([{ to: "f1", most: 3 }]);
  });

  test("what is dropped on it or pasted on the page goes to the host, and words pasted don't", async () => {
    const { host } = await show(() => (
      <>
        <input aria-label="Notes" />
        <FilePicker to="f1" onAdd={() => {}} />
      </>
    ));
    const area = document.querySelector(".app-picker") as Element;
    await act(async () => void fireEvent.drop(area, { dataTransfer: data([shot()]) }));
    const paste = (clipboardData: DataTransfer) =>
      act(async () => void fireEvent.paste(body().getByLabelText("Notes"), { clipboardData }));
    await paste(data([shot()]));
    await paste(data([shot()], ["text/plain", "Files"]));
    expect(askedFor(host, "pick")).toEqual([
      [{ to: "f1", most: 10 }, ["shot.png"]],
      [{ to: "f1", most: 10 }, ["shot.png"]],
    ]);
  });

  test("a file let go beside it doesn't take the page's place", async () => {
    await show(() => <FilePicker to="f1" onAdd={() => {}} />);
    const drop = createEvent.drop(document.body, { dataTransfer: data([shot()]) });
    fireEvent(document.body, drop);
    expect(drop.defaultPrevented).toBe(true);
  });

  test("takes nothing while the app is Paused, and says why", async () => {
    const { host } = await show(() => <FilePicker to="f1" onAdd={() => {}} />, { standing: { state: "paused" } });
    expect(body().getByRole("button", { name: "Choose files" }).hasAttribute("disabled")).toBe(true);
    expect(body().getByText(/This app is paused/)).toBeTruthy();
    await act(
      async () =>
        void fireEvent.drop(document.querySelector(".app-picker") as Element, { dataTransfer: data([shot()]) }),
    );
    expect(askedFor(host, "pick")).toEqual([]);
  });
});

describe("Sound", () => {
  const VOICE: ShownFile = { ref: "s1", name: "voice.ogg", type: "audio/ogg", size: 12_000 };
  const play = () => body().getByRole("button", { name: "Play: voice.ogg" });
  const slider = () => body().getByRole("slider") as HTMLInputElement;
  /** Moves it as a hand does: every step is heard, and the last once more as it is let go. */
  const move = async (to: string) => {
    await act(async () => void fireEvent.input(slider(), { target: { value: to } }));
    await act(async () => void fireEvent(slider(), new Event("change", { bubbles: true })));
  };
  const files = (ask: FileAsk) => (ask.type === "length" ? 63_000 : null);
  const told = (host: Awaited<ReturnType<typeof show>>["host"], sound: Partial<SoundNow>) =>
    act(async () => host.say({ type: "sound", sound: { ref: "s1", state: "playing", at: 0, length: null, ...sound } }));

  test("is played by the host, and shows where it is and how long it takes", async () => {
    const { host } = await show(() => <Sound file={VOICE} />, { files });
    expect(askedFor(host, "length")).toEqual([[{ ref: "s1" }]]);
    expect(body().getByText("1:03")).toBeTruthy();
    await press(play());
    expect(askedFor(host, "sound")).toEqual([[{ ref: "s1", to: "play", at: 0 }]]);
    await told(host, { at: 12.4 });
    expect(body().getByText("0:12")).toBeTruthy();
    expect([slider().value, slider().max]).toEqual(["12.4", "63"]);
    await press(body().getByRole("button", { name: "Pause: voice.ogg" }));
    expect(askedFor(host, "sound").at(-1)).toEqual([{ ref: "s1", to: "pause" }]);
    await told(host, { state: "ended", at: 63 });
    expect([slider().value, !!play()]).toEqual(["0", true]);
  });

  test("goes on from where the person moved it, playing or not", async () => {
    const { host } = await show(() => <Sound file={VOICE} />, { files });
    await move("30");
    expect(askedFor(host, "sound")).toEqual([]);
    await press(play());
    expect(askedFor(host, "sound").at(-1)).toEqual([{ ref: "s1", to: "play", at: 30 }]);
    await told(host, { at: 31 });
    await move("50");
    expect(askedFor(host, "sound").at(-1)).toEqual([{ ref: "s1", to: "play", at: 50 }]);
  });

  test("shows its own alone: another that starts leaves this one stopped where it was", async () => {
    const { host } = await show(
      () => (
        <>
          <Sound file={VOICE} />
          <Sound file={{ ...VOICE, ref: "s2", name: "other.ogg" }} />
        </>
      ),
      { files },
    );
    await press(play());
    await told(host, { at: 20 });
    await press(body().getByRole("button", { name: "Play: other.ogg" }));
    await told(host, { ref: "s2", at: 1 });
    expect(body().getByRole("button", { name: "Pause: other.ogg" })).toBeTruthy();
    expect(body().getByText("0:20")).toBeTruthy();
    await press(play());
    expect(askedFor(host, "sound").at(-1)).toEqual([{ ref: "s1", to: "play", at: 20 }]);
  });

  test("a new reference to the same sound doesn't lose the one that plays", async () => {
    let renew = () => {};
    const { host } = await show(
      () => {
        const [ref, setRef] = useState("s1");
        renew = () => setRef("s9");
        return <Sound file={{ ...VOICE, ref }} />;
      },
      { files },
    );
    await press(play());
    await told(host, { at: 8 });
    await act(async () => renew());
    await told(host, { at: 9 });
    await press(body().getByRole("button", { name: "Pause: voice.ogg" }));
    expect(askedFor(host, "sound").at(-1)).toEqual([{ ref: "s1", to: "pause" }]);
    await told(host, { state: "paused", at: 9 });
    await press(play());
    expect(askedFor(host, "sound").at(-1)).toEqual([{ ref: "s9", to: "play", at: 9 }]);
  });

  test("one this device can't play is said and downloads; what is no sound is a file", async () => {
    const { host } = await show(
      () => (
        <>
          <Sound file={VOICE} />
          <Sound file={PDF} />
          <Sound file={null} />
        </>
      ),
      { files },
    );
    await press(play());
    await told(host, { state: "failed" });
    expect(body().getByText("Couldn't play the audio.")).toBeTruthy();
    await press(body().getByRole("button", { name: "Download: voice.ogg" }));
    expect(askedFor(host, "file")).toEqual([["s1", "download"]]);
    expect(body().getByRole("button", { name: "Open: contract.pdf" })).toBeTruthy();
    expect(body().getByText(/isn't here/)).toBeTruthy();
    expect(body().getAllByRole("slider")).toHaveLength(1);
  });
});

describe("Recorder", () => {
  const KEPT = { path: "in/recording.ogg", name: "recording.ogg", type: "audio/ogg", size: 9, seconds: 4.2 };

  test("hands over each recording the person kept, and nothing when they kept none", async () => {
    let give: unknown = null;
    const got: unknown[] = [];
    const { host } = await show(() => <Recorder to="f1" onAdd={(file) => got.push(file)} />, { files: () => give });
    await press(body().getByRole("button", { name: "Record audio" }));
    expect(got).toEqual([]);
    give = [KEPT, { ...KEPT, path: "in/recording-2.ogg" }];
    await press(body().getByRole("button", { name: "Record audio" }));
    expect(got).toEqual([KEPT, { ...KEPT, path: "in/recording-2.ogg" }]);
    expect(askedFor(host, "record")[0]).toEqual([{ to: "f1" }]);
  });

  test("takes nothing while the app is Paused, and says why", async () => {
    await show(() => <Recorder to="f1" title="Say it" onAdd={() => {}} />, { standing: { state: "paused" } });
    expect(body().getByRole("button", { name: "Say it" }).hasAttribute("disabled")).toBe(true);
    expect(body().getByText(/This app is paused/)).toBeTruthy();
  });
});
