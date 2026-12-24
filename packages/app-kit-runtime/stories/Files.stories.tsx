import type { ShownFile } from "@agenteschat/app-kit/files";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, waitFor } from "storybook/test";
import { Button, List, Page, Section } from "../src";
import type { SoundNow } from "../src/host";
import { File, FilePicker, Image, Recorder, Sound } from "../src/pieces/files";
import type { FileAsk } from "../src/wire";
import { ACCENT, accented, inApp, rightToLeft, wholePage } from "./page";
import { ARABIC, ENGLISH, WORST, type Words } from "./words";

/** A small picture as the product makes one: WebP, in base64. */
function drawn({ width, height }: { width: number; height: number }): string {
  const canvas = document.createElement("canvas");
  Object.assign(canvas, { width, height });
  const pen = canvas.getContext("2d") as CanvasRenderingContext2D;
  const sky = pen.createLinearGradient(0, 0, width, height);
  sky.addColorStop(0, "#f6c177");
  sky.addColorStop(1, "#7c4a2d");
  pen.fillStyle = sky;
  pen.fillRect(0, 0, width, height);
  pen.fillStyle = "#fff4e0";
  pen.beginPath();
  pen.arc(width / 2, height / 2, Math.min(width, height) / 4, 0, Math.PI * 2);
  pen.fill();
  return canvas.toDataURL("image/webp").split(",")[1] as string;
}
const PICTURES: Record<string, { width: number; height: number }> = {
  cake: { width: 960, height: 720 },
  tall: { width: 480, height: 960 },
  strip: { width: 960, height: 120 },
};
/** How long each plays, in milliseconds. */
const SOUNDS: Record<string, number> = { voice: 42_000, long: 3_725_000 };
const files = (ask: FileAsk) => {
  if (ask.type === "length") return SOUNDS[ask.ref] ?? null;
  const picture = ask.type === "picture" && PICTURES[ask.ref];
  return picture ? drawn(picture) : null;
};

const meta = {
  title: "App kit/Files",
  component: File,
  subcomponents: { Image, FilePicker, Sound, Recorder },
  ...inApp,
  parameters: { ...wholePage, app: { files } },
} satisfies Meta;
export default meta;
type Story = StoryObj;

const photo = (ref: string, name: string): ShownFile => ({
  ref,
  name,
  type: "image/png",
  size: 1_840_000,
  ...PICTURES[ref],
});
const other = (ref: string, name: string, type: string, size: number): ShownFile => ({ ref, name, type, size });

const scene = (w: Words, name = (short: string) => short) => (
  <Page title={w.title} meta={w.meta}>
    <Section title={w.section}>
      <Image file={photo("cake", name("cake.png"))} label={w.people[0]?.meta} />
    </Section>
    <Section title={w.notes}>
      <FilePicker to="folder" onAdd={fn()} />
      <List>
        <File file={photo("cake", name("cake.png"))} meta={w.people[0]?.meta} />
        <File file={other("invoice", name("invoice.pdf"), "application/pdf", 84_000)} />
        <File
          file={other("film", name("oven.mp4"), "video/mp4", 48_000_000)}
          actions={<Button size="sm">{w.remove}</Button>}
        />
        <File file={other("sheet", name("prices.csv"), "text/csv", 900)} />
        <File file={null} />
      </List>
    </Section>
  </Page>
);

export const Together: Story = { render: () => scene(ENGLISH) };
export const WithAccent: Story = {
  name: "With a workspace's accent",
  render: () => scene(ENGLISH),
  parameters: { app: { ...accented.app, files } },
};
export const RightToLeft: Story = {
  name: "Right to left",
  render: () => scene(ARABIC),
  parameters: { app: { ...rightToLeft.app, files } },
};
const LONG = "WhatsApp-Image-2026-12-24-at-09.41.27_final_version_approved_by_the_client_";
export const Worst: Story = {
  name: "Longest words",
  render: () => scene(WORST, (short) => `${LONG}${short}`),
  tags: ["long-text", "narrow"],
};

/** Each in its own proportions, a strip and a column too, and the ones with no picture: a kind, and one that is gone. */
export const Pictures: Story = {
  render: () => (
    <Page title={ENGLISH.title}>
      <Image size="lg" file={photo("cake", "cake.png")} />
      <Image file={photo("tall", "tower.png")} />
      <Image file={photo("strip", "banner.png")} />
      <Image size="sm" file={photo("cake", "cake.png")} />
      <Image file={other("invoice", "invoice.pdf", "application/pdf", 84_000)} />
      <Image file={photo("lost", "damaged.png")} />
      <Image file={null} />
    </Page>
  ),
};
/** Its place is as large as the picture will be. */
export const OnItsWay: Story = {
  name: "Pictures on their way",
  render: () => (
    <Page title={ENGLISH.title}>
      <Image file={photo("cake", "cake.png")} />
      <List>
        <File file={photo("tall", "tower.png")} />
      </List>
    </Page>
  ),
  parameters: { app: { files: () => new Promise(() => {}) } },
};
export const Choosing: Story = {
  name: "The person is choosing",
  render: () => (
    <Page title={ENGLISH.title}>
      <FilePicker to="folder" title="Add photos of the cake" onAdd={fn()} />
    </Page>
  ),
  parameters: { app: { files: () => new Promise(() => {}) } },
  play: async ({ canvasElement }) => {
    canvasElement.querySelector<HTMLElement>(".app-picker button")?.click();
  },
};
export const Paused: Story = {
  name: "While the app is paused",
  render: () => (
    <Page title={ENGLISH.title}>
      <FilePicker to="folder" onAdd={fn()} />
    </Page>
  ),
  parameters: { app: { accent: ACCENT, standing: { state: "paused" } } },
};

const voice = (name = "voice.ogg", ref = "voice") => other(ref, name, "audio/ogg", 168_000);
const heard = (w: Words, name = (short: string) => short) => (
  <Page title={w.title} meta={w.meta}>
    <Section title={w.notes} actions={<Recorder to="folder" onAdd={fn()} />}>
      <Sound file={voice(name("voice.ogg"))} />
      <Sound file={voice(name("meeting.mp3"), "long")} label={w.people[0]?.meta} />
      <Sound file={null} />
    </Section>
  </Page>
);
/** The first sound pressed, and the host's answer to it. */
const pressed = (now: Pick<SoundNow, "state" | "at">): Story => ({
  render: () => heard(ENGLISH),
  parameters: { app: { files, sounds: ({ ref }: { ref: string }): SoundNow => ({ ref, length: 42, ...now }) } },
  play: async ({ canvasElement }) => {
    // The page hears its host from a moment after it is drawn.
    await waitFor(() => {
      const bar = canvasElement.querySelector(".app-sound");
      bar?.querySelector<HTMLElement>("button")?.click();
      expect(bar?.querySelector(now.state === "failed" ? "[role=alert]" : "[aria-label^=Pause]")).toBeTruthy();
    });
  },
});
export const Sounds: Story = { name: "Sounds and a recorder", render: () => heard(ENGLISH) };
export const Playing: Story = { name: "A sound playing", ...pressed({ state: "playing", at: 17 }) };
export const Starting: Story = { name: "A sound starting", ...pressed({ state: "starting", at: 0 }) };
export const CannotPlay: Story = {
  name: "A sound that can't be played",
  ...pressed({ state: "failed", at: 0 }),
};
/** Where its length can't be told it still plays, with no place to move along. */
export const UnknownLength: Story = {
  name: "A sound of unknown length",
  render: () => (
    <Page title={ENGLISH.title}>
      <Sound file={voice("voice.webm", "unread")} />
    </Page>
  ),
};
export const SoundsWithAccent: Story = {
  name: "Sounds with a workspace's accent",
  ...pressed({ state: "playing", at: 17 }),
};
SoundsWithAccent.parameters = { app: { ...SoundsWithAccent.parameters?.app, ...accented.app } };
export const SoundsRightToLeft: Story = {
  name: "Sounds, right to left",
  render: () => heard(ARABIC),
  parameters: { app: { ...rightToLeft.app, files } },
};
export const SoundsWorst: Story = {
  name: "Sounds, longest words",
  render: () => heard(WORST, (short) => `${LONG}${short}`),
  tags: ["long-text", "narrow"],
};
/** The product's recorder is open over the page. */
export const Recording: Story = {
  name: "The person is recording",
  render: () => (
    <Page title={ENGLISH.title}>
      <Recorder to="folder" onAdd={fn()} />
    </Page>
  ),
  parameters: { app: { files: () => new Promise(() => {}) } },
  play: async ({ canvasElement }) => {
    canvasElement.querySelector<HTMLElement>("button")?.click();
  },
};
export const RecorderPaused: Story = {
  name: "A recorder while the app is paused",
  render: () => (
    <Page title={ENGLISH.title}>
      <Recorder to="folder" onAdd={fn()} />
    </Page>
  ),
  parameters: { app: { accent: ACCENT, standing: { state: "paused" } } },
};
