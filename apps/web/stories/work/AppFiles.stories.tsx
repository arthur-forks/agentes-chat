import { ApiError } from "@agenteschat/client";
import { APP_PAGE_FRAME } from "@agenteschat/client/lib/page-text";
import { fakeMicrophone } from "@agenteschat/ui/testing";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, waitFor, within } from "storybook/test";
import type { FakeState } from "../../test/fake-api";
import { type FakeWorkspaceApp, fakeWorkspaceApp } from "../../test/fakes/workspace-apps";
import { ORG_ID, screen, storyI18n } from "../app";

/** The files of an app's page: the ones a person adds or records, and the ones they open (ADR 0415 §5, §6). */
const meta = {
  title: "Web/Work/Files of a workspace app",
  tags: ["long-text"],
  parameters: {
    covers: {
      route: "/org/$orgId/apps/$app/$",
      files: [
        "components/workspace-app/page-files.tsx",
        "components/workspace-app/AddFiles.tsx",
        "components/workspace-app/AppFileView.tsx",
        "components/workspace-app/RecordSound.tsx",
      ],
    },
  },
} satisfies Meta;
export default meta;
type Context = Parameters<NonNullable<StoryObj["play"]>>[0];

const frame = URL.createObjectURL(new Blob([APP_PAGE_FRAME], { type: "text/html" }));
const at = `/org/${ORG_ID}/apps/orders`;
/** The app opened, its page running `script`. */
const opened = (script: string, over: Partial<FakeWorkspaceApp> = {}) => {
  const { page, ...rest } = fakeWorkspaceApp(over);
  const app = { ...rest, page: page && { ...page, script, kit: { ...page.kit, frame } } };
  return { state: (s: FakeState): FakeState => ({ ...s, openedApps: [app] }) };
};
/** The person drops these on the page: by name, each with its size in bytes. */
const dropping = (files: [string, number][], most = 10) => `document.body.textContent = "Orders";
setTimeout(() => parent.postMessage({ agentes: 1, type: "pick", id: 1, to: "Zm9sZGVy.c2lnbmVk", most: ${most},
  files: ${JSON.stringify(files)}.map(([name, size]) => new File([new Uint8Array(size)], name)) }, "*"), 50);`;
const THREE: [string, number][] = [
  ["cake.png", 184_000],
  ["invoice.pdf", 84_000],
  ["oven.mp4", 2_400_000],
];
const LONG = "WhatsApp-Image-2026-12-24-at-09.41.27_final_version_approved_by_the_client_and_the_kitchen.png";

const button = (context: Context, key: string, more?: object) =>
  within(document.body).findByRole(
    "button",
    { name: storyI18n(context).t(key as never, more as never) as string },
    { timeout: 5000 },
  );
const chosen: StoryObj["play"] = async (context) => void (await button(context, "issues.files.add"));
const added: StoryObj["play"] = async (context) => {
  await userEvent.click(await button(context, "issues.files.add"));
};

export const Chosen: StoryObj = screen(at, { ...opened(dropping(THREE)), play: chosen });

/** Opened from the page's own button, before anything was chosen. */
export const NothingChosen: StoryObj = screen(at, {
  ...opened(dropping([["cake.png", 10]])),
  play: async (context) => {
    await userEvent.click(await button(context, "common.removeName", { name: "cake.png" }));
    await waitFor(() => expect(document.querySelector(".drive-uploads__row")).toBeNull());
  },
});

export const OneTooMany: StoryObj = screen(at, { ...opened(dropping(THREE, 2)), play: chosen });
export const OneTooManyOfOne: StoryObj = screen(at, { ...opened(dropping(THREE.slice(0, 2), 1)), play: chosen });

export const Sending: StoryObj = screen(at, {
  ...opened(dropping(THREE), {
    takes: async (file, { onProgress, onceBegun, onceSent }) => {
      await onceBegun?.();
      if (file.name === "cake.png") await onceSent?.();
      onProgress?.(0.42);
      return new Promise(() => {});
    },
  }),
  play: async (context) => {
    await added(context);
    await within(document.body).findByText(/42/, undefined, { timeout: 5000 });
  },
});

export const Failed: StoryObj = screen(at, {
  ...opened(dropping([...THREE, [LONG, 10]]), {
    takes: async (file, { onceBegun, onceSent }) => {
      await onceBegun?.();
      if (file.name === "invoice.pdf") throw new ApiError(429, "workspace_app.files_a_day", "", { seconds: 7200 });
      if (file.name === LONG) throw new ApiError(409, "workspace_app.paused", "");
      await onceSent?.();
      return new Promise(() => {});
    },
  }),
  play: async (context) => {
    await added(context);
    await button(context, "common.retry");
  },
});

export const LongNames: StoryObj = screen(at, {
  ...opened(
    dropping(
      Array.from({ length: 12 }, (_, i): [string, number] => [`${i + 1}-${LONG}`, 10_000 * (i + 1)]),
      10,
    ),
    {
      app: {
        id: "app-orders",
        handle: "orders",
        name: "Donaudampfschifffahrtsgesellschaft, orders for every conference",
        draft: false,
      },
    },
  ),
  play: chosen,
});

/** A picture, drawn here: the catalog has no server to ask for one. */
function cake(): string {
  const canvas = document.createElement("canvas");
  Object.assign(canvas, { width: 1200, height: 800 });
  const pen = canvas.getContext("2d") as CanvasRenderingContext2D;
  pen.fillStyle = "#f6c177";
  pen.fillRect(0, 0, 1200, 800);
  pen.fillStyle = "#fff4e0";
  pen.beginPath();
  pen.arc(600, 400, 220, 0, Math.PI * 2);
  pen.fill();
  return canvas.toDataURL("image/png");
}
const REF = "Y2FrZQ.c2lnbmVk";
/** The page asks this over and over, and the person presses it: no press of a script's counts in a browser. */
const asking = (message: string) =>
  `document.body.textContent = "Orders";
setInterval(() => parent.postMessage('{"agentes":1,${message}}', "*"), 200);`;
const press = async () => {
  Object.defineProperty(navigator, "userActivation", { value: { isActive: true }, configurable: true });
  const page = await waitFor(() => {
    const found = document.querySelector(".app-page__frame[data-ready] iframe");
    expect(found).not.toBeNull();
    return found as Element;
  });
  page.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
  await within(document.body).findByRole("dialog", undefined, { timeout: 5000 });
  Reflect.deleteProperty(navigator, "userActivation");
};
/** The person presses "Open" on the page. */
const opening = (file: { name: string; type: string; size: number; url?: string }): StoryObj =>
  screen(at, {
    ...opened(asking(`"type":"file","ref":"${REF}","to":"open"`), { files: { [REF]: file } }),
    play: press,
  });

/** Its bytes are drawn as the type the server keeps for it. */
export const Picture: StoryObj = opening({ name: "cake.png", type: "image/png", size: 184_000, url: cake() });
/** A page or a drawing that could run something only downloads. */
export const OnlyDownloads: StoryObj = opening({ name: "menu.html", type: "text/html", size: 5_200 });
export const TooLargeToShow: StoryObj = opening({ name: LONG, type: "image/png", size: 90_000_000 });
/** One that can't be played says so, with its download. */
export const CannotPlay: StoryObj = opening({
  name: "oven.mp4",
  type: "video/mp4",
  size: 48_000_000,
  url: "data:video/mp4;base64,AAAA",
});

let microphone: ReturnType<typeof fakeMicrophone> | undefined;
/** The person presses the page's Recorder, then does `next` in the product's dialog. */
const recording = (
  next?: NonNullable<StoryObj["play"]>,
  { open, ...over }: Partial<FakeWorkspaceApp> & { open?: () => Promise<unknown> } = {},
): StoryObj => ({
  ...screen(at, {
    ...opened(asking(`"type":"record","id":1,"to":"Zm9sZGVy.c2lnbmVk"`), over),
    play: async (context) => {
      await press();
      await next?.(context);
    },
  }),
  beforeEach: () => {
    microphone = fakeMicrophone(open);
    return () => microphone?.();
  },
});
const does = async (context: Context, ...keys: string[]) => {
  for (const key of keys) await userEvent.click(await button(context, key));
};
/** Long enough to be kept. */
const speaks = async (context: Context) => {
  await does(context, "voice.record");
  await new Promise((done) => setTimeout(done, 900));
};
const LONG_APP = {
  app: {
    id: "app-orders",
    handle: "orders",
    name: "Donaudampfschifffahrtsgesellschaft, orders for every conference",
    draft: false,
  },
};

/** The microphone opens at the person's press here, and not before. */
export const Recorder: StoryObj = recording();
export const RecorderLongName: StoryObj = recording(undefined, LONG_APP);
export const Recording: StoryObj = recording(async (context) => {
  // Its picture is taken with this clock stopped at one second in: seven seconds after this.
  performance.now = () => -6000;
  await does(context, "voice.record");
  await button(context, "voice.pause");
  performance.now = () => 1000;
  // Once the wave fills its row it no longer grows.
  await new Promise((done) => setTimeout(done, 5000));
});
export const RecordingPaused: StoryObj = recording(async (context) => {
  await speaks(context);
  await does(context, "voice.pause");
  await button(context, "voice.resume");
});
/** Unplugged, or taken by a phone call. */
export const MicrophoneLost: StoryObj = recording(async (context) => {
  await speaks(context);
  microphone?.lose();
  await button(context, "voice.listen");
});
export const MicrophoneRefused: StoryObj = recording(
  async (context) => {
    await does(context, "voice.record");
    await waitFor(() => expect(document.querySelector("[role=dialog] .ac-notice")).not.toBeNull());
  },
  { open: () => Promise.reject(new DOMException("Not allowed", "NotAllowedError")) },
);
export const RecordingGoing: StoryObj = recording(
  async (context) => {
    await speaks(context);
    await does(context, "workspaceApps.recorder.add");
    await within(document.body).findByText(/42/, undefined, { timeout: 5000 });
  },
  {
    takes: async (_file, { onProgress, onceBegun }) => {
      await onceBegun?.();
      onProgress?.(0.42);
      return new Promise(() => {});
    },
  },
);
export const RecordingFailed: StoryObj = recording(
  async (context) => {
    await speaks(context);
    await does(context, "workspaceApps.recorder.add");
    await button(context, "common.retry");
  },
  {
    takes: async () => {
      throw new ApiError(409, "workspace_app.paused", "");
    },
  },
);
