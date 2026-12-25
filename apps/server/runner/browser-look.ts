/**
 * `browser.look` (ADR 0412 §11): a page of this server's, opened by a one-time address in a Chrome of its own, beside the
 * agent's. It has an empty profile, so nobody is signed in to anything there. It never has a window, for the page is
 * somebody's and others may watch the agent's desktop. And it is driven over a pipe: with no port, no other program on this
 * computer can look into it. It reaches that server and nothing else, whatever its code asks for, and is gone, profile and
 * all, once its picture is taken.
 */
import { spawn } from "node:child_process";
import type { EventEmitter } from "node:events";
import { rm } from "node:fs/promises";
import type { Readable, Writable } from "node:stream";
import { APP_LOOK_MS, APP_LOOK_TEXT_CHARS } from "@agenteschat/adapters/app-guards";
import { isObject } from "@agenteschat/adapters/machine-protocol";
import {
  PAGE_LOOK_STATES,
  type PageLook,
  type PageLookRequest,
  type PageLookState,
} from "@agenteschat/adapters/page-look";
import type { StreamSocket } from "./browser";
import { type Cdp, openCdp } from "./browser-layout";
import { RunnerError } from "./errors";

/** Where the page around the app's says how that one stands (`apps/web/src/app-look/main.ts`). */
const STANDS = "document.documentElement.dataset.look";
const LOOK_AGAIN_MS = 100;
/** Of the time there is, what the picture and the words may take. */
const PICTURE_MS = 10_000;
/** A document whose code never stops says nothing: its picture is what there is of it. */
const WORDS_MS = 4_000;
/** No scripts of the page's see it, and none can answer for it. */
const WORLD = { worldName: "agentes-look" };

/** Chrome's own channel over a pair of pipes (`--remote-debugging-pipe`): each message ends in a NUL. */
function overPipe(to: Writable, from: Readable): StreamSocket {
  const socket: StreamSocket = {
    send: (data) => void to.write(`${String(data)}\0`),
    close: () => to.destroy(),
    onopen: null,
    onmessage: null,
    onclose: null,
    onerror: null,
  };
  let rest = Buffer.alloc(0);
  from.on("data", (piece: Buffer) => {
    rest = Buffer.concat([rest, piece]);
    for (let end = rest.indexOf(0); end >= 0; end = rest.indexOf(0)) {
      const data = rest.subarray(0, end).toString();
      rest = rest.subarray(end + 1);
      socket.onmessage?.({ data });
    }
  });
  to.on("error", () => {});
  from.on("error", () => {});
  from.on("close", () => socket.onclose?.());
  setTimeout(() => socket.onopen?.());
  return socket;
}

export interface LookOptions {
  exe: string;
  /** The command line of an agent's Chrome with no window, on `profile`. */
  args: readonly string[];
  /** A folder for this look alone, which goes with it. */
  profile: string;
  request: PageLookRequest;
  signal?: AbortSignal;
}

export async function lookAtPage(o: LookOptions): Promise<{ look: PageLook; state: PageLookState }> {
  const timeout = AbortSignal.timeout(APP_LOOK_MS);
  const signal = o.signal ? AbortSignal.any([o.signal, timeout]) : timeout;
  const args = o.args.filter((arg) => !arg.startsWith("--remote-debugging-port="));
  args.push("--remote-debugging-pipe");
  // Sockets don't pass `Fetch`, so no other name is found here. Behind a proxy it is the proxy that looks them up, and
  // this rule would hide the proxy itself.
  if (!args.some((arg) => arg.startsWith("--proxy-server=")))
    args.push(`--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE ${new URL(o.request.url).hostname}`);
  const chrome = spawn(o.exe, args, { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"], windowsHide: true });
  const gone = new Promise<void>((done) => {
    const its = chrome as unknown as EventEmitter;
    its.once("exit", () => done());
    its.once("error", () => done());
  });
  const [, , , to, from] = chrome.stdio;
  let link: Cdp | undefined;
  try {
    link = await openCdp("", () => overPipe(to as Writable, from as Readable), signal);
    return await seen(link, o.request);
  } catch (error) {
    throw timeout.aborted ? new RunnerError("internal", `The page took longer than ${APP_LOOK_MS / 1000} s`) : error;
  } finally {
    link?.close();
    chrome.kill("SIGKILL");
    await gone;
    await rm(o.profile, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  }
}

async function seen(
  link: Cdp,
  { url, width, height, dark }: PageLookRequest,
): Promise<{ look: PageLook; state: PageLookState }> {
  const { origin } = new URL(url);
  const until = Date.now() + APP_LOOK_MS - PICTURE_MS;
  const { targetId } = await link.call("Target.createTarget", { url: "about:blank" });
  const attached = await link.call("Target.attachToTarget", { targetId, flatten: true });
  const session = String(attached.sessionId);
  /** The frame that holds the app's page is a target of its own, and what it asks for is held to the server too. */
  const frames = new Map<string, string>();
  const hold = async (its: string) => {
    const on = { autoAttach: true, waitForDebuggerOnStart: true, flatten: true };
    await link.call("Fetch.enable", { patterns: [{ urlPattern: "*" }] }, its);
    await link.call("Target.setAutoAttach", on, its);
  };
  link.on((method, params, its) => {
    if (method === "Fetch.requestPaused") {
      const { requestId, request } = params;
      const asked = isObject(request) ? URL.parse(String(request.url)) : null;
      const isOurs = asked?.origin === origin;
      const failed = { requestId, errorReason: "BlockedByClient" };
      void (
        isOurs ? link.call("Fetch.continueRequest", { requestId }, its) : link.call("Fetch.failRequest", failed, its)
      ).catch(() => undefined);
    }
    if (method === "Target.attachedToTarget") {
      const child = String(params.sessionId);
      const info = isObject(params.targetInfo) ? params.targetInfo : {};
      if (info.type === "iframe") frames.set(child, String(info.targetId));
      // One that can't be held to the server never starts: nothing of ours is in another kind of target.
      void hold(child)
        .then(() => link.call("Runtime.runIfWaitingForDebugger", {}, child))
        .catch(() => undefined);
    }
    if (method === "Target.detachedFromTarget") frames.delete(String(params.sessionId));
  });
  await hold(session);
  await link.call("Browser.setDownloadBehavior", { behavior: "deny" });
  const size = { width, height, deviceScaleFactor: 1, mobile: false };
  await link.call("Emulation.setDeviceMetricsOverride", size, session);
  const features = [
    { name: "prefers-color-scheme", value: dark ? "dark" : "light" },
    { name: "prefers-reduced-motion", value: "reduce" },
  ];
  await link.call("Emulation.setEmulatedMedia", { media: "screen", features }, session);
  // As one that somebody looks at: nothing of it waits to be in front.
  await link.call("Emulation.setFocusEmulationEnabled", { enabled: true }, session);
  const { errorText } = await link.call("Page.navigate", { url }, session);
  if (errorText) throw new RunnerError("internal", `This computer couldn't open the page: ${String(errorText)}`);
  let state: PageLookState = "late";
  while (state === "late" && Date.now() < until) {
    await new Promise((go) => setTimeout(go, LOOK_AGAIN_MS));
    const { result } = await link.call("Runtime.evaluate", { expression: STANDS, returnByValue: true }, session);
    state = PAGE_LOOK_STATES.find((one) => isObject(result) && one === result.value) ?? "late";
  }
  const shot = await link.call("Page.captureScreenshot", { format: "jpeg", quality: 75 }, session);
  const text = await Promise.all(
    [[session, null] as const, ...frames].map(([its, frameId]) =>
      Promise.race([wordsOf(link, its, frameId), new Promise<null>((late) => setTimeout(late, WORDS_MS, null))]).catch(
        () => null,
      ),
    ),
  );
  if (state === "drawn" && text.includes(null)) state = "late";
  const said = text.filter(Boolean).join("\n").slice(0, APP_LOOK_TEXT_CHARS);
  return { look: { picture: String(shot.data), text: said }, state };
}

/** What a document and the frames that share its process show, read beside the page's own scripts. */
async function wordsOf(link: Cdp, session: string, frameId: string | null): Promise<string> {
  const { frameTree } = await link.call("Page.getFrameTree", {}, session);
  const ids = frameId === null ? idsIn(frameTree) : [frameId];
  const words: string[] = [];
  for (const id of ids) {
    const { executionContextId } = await link.call("Page.createIsolatedWorld", { frameId: id, ...WORLD }, session);
    const asked = { expression: "document.body?.innerText ?? ''", contextId: executionContextId, returnByValue: true };
    const { result } = await link.call("Runtime.evaluate", asked, session);
    if (isObject(result) && typeof result.value === "string") words.push(result.value.trim());
  }
  return words.filter(Boolean).join("\n");
}
const idsIn = (tree: unknown): string[] =>
  isObject(tree) && isObject(tree.frame)
    ? [String(tree.frame.id), ...(Array.isArray(tree.childFrames) ? tree.childFrames : []).flatMap(idsIn)]
    : [];
