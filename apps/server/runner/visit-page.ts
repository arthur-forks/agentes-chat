import { open, readFile, writeFile } from "node:fs/promises";
import {
  APP_LOOK_TEXT_CHARS,
  APP_VISIT_ELEMENT_MS,
  APP_VISIT_FILE_MS,
  APP_VISIT_FRAMES,
  APP_VISIT_NAVIGATION_MS,
  APP_VISIT_READ_BYTES,
  APP_VISIT_ROWS,
  APP_VISIT_SECRET_LEAST,
  APP_VISIT_TABS,
} from "@agenteschat/adapters/app-guards";
import { hostOf, hostTakesIn } from "@agenteschat/adapters/app-sandbox/hosts";
import type { BrowserInputEvent } from "@agenteschat/adapters/machine-protocol";
import { CAPTCHA_DESCRIPTOR_MAX_BYTES, isObject } from "@agenteschat/adapters/machine-protocol";
import type {
  VisitAnswer,
  VisitCommand,
  VisitDrive,
  VisitDriven,
  VisitFile,
  VisitLook,
  VisitRefusal,
  VisitScreen,
  VisitSecretCommand,
  VisitSpot,
  VisitTarget,
  VisitUploadCommand,
  VisitValue,
} from "@agenteschat/adapters/visits";
import { type InputState, type PageCall, pageCalls, type StreamSocket } from "./browser";
import {
  applyCaptcha,
  type CaptchaBridge,
  type CaptchaObservation,
  detectCaptcha,
  isCaptchaApply,
} from "./browser-captcha";
import { type CdpCommand, NO_PASSKEYS } from "./browser-traffic";
import { RunnerError } from "./errors";
import {
  type Box,
  HUMAN,
  holdMs,
  type Point,
  pointerPath,
  pointInBox,
  randomSource,
  startPoint,
  typingDelays,
} from "./human-input";
import { Downloads, Refused } from "./visit-downloads";
import type { VisitFiles } from "./visit-files";
import { handCalls } from "./visit-hands";
import { MASKED, VISIT_SCRIPT } from "./visit-script";
import { TypedSecrets } from "./visit-secrets";
import { pageInLines, type SeenDocument, SpotNumbers } from "./visit-seen";

/**
 * The browser of one Visit (ADR 0411 §3 to §6), driven over one DevTools connection of its own. Nothing goes through a
 * command line, so no value can be read as a switch, and nothing an app wrote becomes part of a script: each goes to our
 * own functions as an argument, in a world of theirs beside the page's.
 *
 * What holds it to its sites is in Chrome, on every tab before its first request (a new one is held until it is there):
 * a document that a tab goes to is stopped unless its address is https, one of the sites and public, and so is every
 * `http://` request whatever asked for it. Stopped before it is sent, it leaves the page where it was. `visitChromeArgs`
 * (`visit-chrome.ts`) is the second wall: with it Chrome has no way out for plain HTTP at all, nor one to this computer itself.
 */

export interface VisitPageOptions {
  sites: readonly string[];
  /** The addresses of a name, as this computer resolves it. */
  lookup: (host: string) => Promise<string[]>;
  isPublic: (address: string) => boolean;
  /** Chrome goes out through a proxy: the address it reports is the proxy's. */
  proxied?: boolean;
  identity?: readonly CdpCommand[] | null;
  /** Where Chrome writes what a page has it download, and we what it makes of one. */
  files: VisitFiles;
  /** Tests: opens the DevTools connection. */
  connect?: (url: string) => StreamSocket;
  navigationMs?: number;
  elementMs?: number;
  /** Its Chrome shows a certificate to some addresses: any other that asks for one never loads. */
  showsCertificate?: boolean;
}

/** The Visit's browser is gone, or was closed under the command. */
export class VisitOver extends Error {}

/** `error`: Chrome's own word for why it didn't get there. */
const stalled = (url: string, error: string) =>
  new Refused({ code: "navigation_stalled", what: url, reason: error.replace(/^net::/, "").toLowerCase() });
type PlainCommand = Exclude<VisitCommand, VisitSecretCommand | VisitUploadCommand>;
type DownloadCommand = Extract<VisitCommand, { verb: "download" }>;
type PictureCommand = Extract<VisitCommand, { verb: "screenshot" | "pdf" }>;
type Params = Record<string, unknown>;
interface Tab {
  sessionId: string;
  /** Its main frame's id too. */
  targetId: string;
  /** The document it is going to: the address first asked for, until its DOM is there. */
  loading: string | null;
}
interface Element {
  objectId: string;
}
type Look =
  | { state: "missing" | "hidden" | "disabled" | "covered" }
  | { state: "ready"; box: Box; view: { width: number; height: number }; field: "text" | "set" | null };

/** On A4, unless the page says another. No tags: they would say again what is covered. */
const PRINT = {
  ...{ transferMode: "ReturnAsStream", printBackground: true, preferCSSPageSize: true },
  ...{ paperWidth: 8.27, paperHeight: 11.69, generateTaggedPDF: false },
};
const MAKES: Record<"screenshot" | "pdf", [method: string, params: Params]> = {
  screenshot: ["Page.captureScreenshot", { format: "png" }],
  pdf: ["Page.printToPDF", PRINT],
};

/** Of what is pressed but has no role that says so. */
const POINTERS = 300;
/** Of one page's text, before what an agent didn't ask for is left out. */
const TEXT_CHARS = 5_000_000;

/** For a person's eyes: small, and as often as it changes. */
const LOOKS = { format: "jpeg", quality: 60, optimizeForSpeed: true };

/** The parts of our script that answer with elements. */
const KEPT = new Set(["find", "document", "holder", "veiled", "pointers", "labels"]);
/** A page that goes on by itself (a script, a refresh, a form just sent) does so within this. */
const SETTLES_MS = 120;
const LOOK_EVERY_MS = 100;
/** A press may show what it did only once its site answered. */
const LATE_MS = 400;
/** Of a text, at once. */
const READ_CHARS = APP_VISIT_READ_BYTES / 4;
/** Of an address or an element that a refusal names. */
const WHAT_CHARS = 300;
/** One DevTools call that isn't a navigation. */
const CALL_MS = 20_000;
/** An address that was looked up is taken for the same this long. */
const LOOKED_UP_MS = 30_000;

/** What a Chrome gets for each of the two things it does as it closes: a tenth of a second is usual. */
const QUIT_MS = 2000;

/** A cookie as Chrome lists it, as it takes it: without a dot before its domain it is that host's alone. */
function cookieAgain({ name, value, domain, path, secure, httpOnly, sameSite, partitionKey }: Params): Params {
  const host = String(domain);
  return {
    ...{ name, value, path, secure, httpOnly, sameSite, partitionKey },
    ...(host.startsWith(".") ? { domain } : { url: `${secure ? "https" : "http"}://${host}${path}` }),
  };
}

const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
const urlOf = (raw: string): URL | null => {
  try {
    return new URL(raw);
  } catch {
    return null;
  }
};
/** What a command is for: the app's own words for it, or the number an agent saw on it. */
type Target = VisitTarget | VisitSpot;
/** The same command, whichever of the two its element goes by. */
type Meant<C> = C extends { target: VisitTarget } ? Omit<C, "target"> & { target: Target } : C;
const said = (target: Target) =>
  (typeof target === "string" ? target : "seen" in target ? target.seen : `${target.role} "${target.name}"`).slice(
    0,
    200,
  );
/** What a page changed as it was read answers: there was no page to say anything of. */
const changed = (what?: string) => new Refused({ code: "element_not_found", what, reason: "page_changed" });
const bytesOf = (value: unknown) => Buffer.byteLength(JSON.stringify(value));

export class VisitPage {
  private nextId = 0;
  private readonly waiting = new Map<number, { done: (result: Params) => void; fail: (error: Error) => void }>();
  /** By their session, in the order they opened. */
  private readonly tabs = new Map<string, Tab>();
  /** The tab commands go to: the last one that opened and is there still. */
  private current: Tab | null = null;
  /** The last navigation that was refused while a command ran. */
  private refused: VisitRefusal | null = null;
  /** The plain address a page asked for last, already told of. */
  private askedPlain: string | null = null;
  private readonly lookedUp = new Map<string, { at: number; isPublic: boolean }>();
  private pointer: Point | undefined;
  private readonly random = randomSource();
  private readonly secrets = new TypedSecrets();
  private readonly numbers = new SpotNumbers();
  /** The verification an agent was told of last: it is answered once. */
  private captcha: CaptchaObservation | null = null;
  private readonly downloads: Downloads;
  /** Set once the connection or the page's process is gone. */
  private over = false;
  private readonly closing = Promise.withResolvers<never>();
  /** Fails with it, for what waits on Chrome's word. */
  private readonly closed = this.closing.promise;
  onOver: () => void = () => {};

  private constructor(
    private readonly wsUrl: string,
    private readonly socket: StreamSocket,
    private readonly opts: VisitPageOptions,
  ) {
    this.closed.catch(() => {});
    this.downloads = new Downloads({
      folder: opts.files.folder,
      cancel: (guid) => this.tell("Browser.cancelDownload", { guid }),
      whyNot: (url) => this.whyNoFile(url),
    });
  }

  /** Connects to a Chrome that shows nothing yet, and holds what it opens to the sites from its first request on. */
  static async open(wsUrl: string, opts: VisitPageOptions): Promise<VisitPage> {
    const socket = opts.connect?.(wsUrl) ?? (new WebSocket(wsUrl) as unknown as StreamSocket);
    const page = new VisitPage(wsUrl, socket, opts);
    await new Promise<void>((done, fail) => {
      socket.onopen = done;
      socket.onerror = () => fail(new VisitOver("its DevTools connection didn't open"));
      socket.onclose = () => {
        fail(new VisitOver("its DevTools connection closed"));
        page.end();
      };
    });
    socket.onmessage = ({ data }) => page.hear(String(data));
    const downloadPath = opts.files.folder;
    await page.send("Browser.setDownloadBehavior", { behavior: "allowAndName", downloadPath, eventsEnabled: true });
    await page.send("Target.setAutoAttach", {
      autoAttach: true,
      waitForDebuggerOnStart: true,
      flatten: true,
      filter: [{ type: "page" }, { exclude: true }],
    });
    if (!page.current) await page.send("Target.createTarget", { url: "about:blank" });
    const first = page.current;
    if (!first) throw new VisitOver("it has no page");
    // Answered once all that was asked of the tab before it is done.
    await page.send("Page.getFrameTree", {}, first.sessionId);
    return page;
  }

  close() {
    this.end();
    this.socket.close();
  }

  /**
   * Has Chrome close by itself, so that it writes down what its profile keeps. A cookie for as long as the browser is
   * open is what most sites sign a person in with: those go to a file of ours, for the next Visit on the profile.
   */
  async quit(file: string) {
    const ends = this.over ? Promise.resolve() : new Promise<void>((done) => (this.onOver = done));
    try {
      const { cookies } = await this.send("Storage.getCookies", {}, undefined, QUIT_MS);
      const its = (Array.isArray(cookies) ? cookies : []).filter((one) => isObject(one) && one.session === true);
      await writeFile(file, JSON.stringify(its), { mode: 0o600 });
    } catch {
      // A browser that is gone or stuck: the profile stays as it last was.
    }
    if (this.over) return;
    this.tell("Browser.close", {});
    await Promise.race([ends, sleep(QUIT_MS)]);
  }

  /** The cookies `quit` kept, before the first page is asked for. */
  async bringBack(file: string) {
    const kept: unknown = await readFile(file, "utf8").then(JSON.parse, () => null);
    const cookies = (Array.isArray(kept) ? kept : []).filter(isObject).map(cookieAgain);
    if (cookies.length > 0) await this.send("Storage.setCookies", { cookies }).catch(() => {});
  }

  private end() {
    if (this.over) return;
    this.over = true;
    this.closing.reject(new VisitOver("closed"));
    for (const { fail } of this.waiting.values()) fail(new VisitOver("closed"));
    this.waiting.clear();
    this.onOver();
  }

  /** Does one command. A refusal is an answer; it throws `VisitOver` alone. */
  run = (command: PlainCommand) => this.answer(() => this.does(command));

  /** Types what an app may never read, only on a page of `hosts`; answers with the page's, for the record of its use. */
  fillSecret = (target: VisitTarget, hosts: readonly string[], value: string) =>
    this.answer(() => this.typeSecret(target, hosts, value));

  /** Every answer to the app's code goes out through here, with whatever the platform typed masked in it. */
  private answer = (does: () => Promise<VisitValue>): Promise<VisitAnswer> =>
    this.orRefused(async () => ({ value: this.secrets.mask(await does()) }));
  private async orRefused<T>(does: () => Promise<T>): Promise<T | { refused: VisitRefusal }> {
    this.refused = null;
    const no = ({ what, ...rest }: VisitRefusal) => ({
      refused: { ...rest, ...(what === undefined ? {} : { what: this.secrets.mask(what).slice(0, WHAT_CHARS) }) },
    });
    try {
      const answer = await does();
      return this.refused ? no(this.refused) : answer;
    } catch (error) {
      if (error instanceof VisitOver || this.over) throw new VisitOver("closed");
      // The computer's own trouble with a file, and nothing of the page's.
      if (error instanceof RunnerError) throw error;
      // What was refused as it ran is why it got no further.
      if (error instanceof Refused) return no(this.refused ?? error.refusal);
      // Chrome's own word that a tab, a frame or an element went away as it was read.
      return no(this.refused ?? { code: "element_not_found", reason: "page_changed" });
    }
  }

  private async does(command: Meant<PlainCommand>): Promise<VisitValue> {
    if (command.verb === "goto") return this.goTo(command.url);
    await this.stands();
    if (command.verb === "press") {
      const { key } = command;
      await this.guarded(key, () => this.keys(key));
      return this.settles();
    }
    if (command.verb === "download") return this.download(command);
    if (command.verb === "screenshot" || command.verb === "pdf") return this.pictureOf(command);
    const { target } = command;
    switch (command.verb) {
      case "click": {
        await this.press(target);
        return this.settles();
      }
      case "fill":
        await this.guarded(said(target), () => this.fill(target, command.text));
        return this.settles();
      case "select":
        await this.until(target, async (element) => {
          const state = await this.call("choose", element, command.value);
          if (state === "not_a_list") throw new Refused({ code: "invalid_input", what: said(target), reason: state });
          return state === "done" || String(state);
        });
        return this.settles();
      case "waitFor":
        await this.until(target, async (element) => (await this.look(element)).state !== "hidden" || "hidden", command);
        return null;
      case "text":
        return this.read(target, "text");
      case "attr":
        return this.read(target, "attribute", command.name);
      case "html":
        return this.read(target, "markup");
      case "all": {
        const matches = await this.matches(target);
        const given = [command.attributes, APP_VISIT_ROWS, APP_VISIT_READ_BYTES];
        return this.unmasked(await this.call("rows", matches, ...given), target) as VisitValue;
      }
    }
  }

  // ── Where it goes ──────────────────────────────────────────────────────────

  /** Why a tab may not go there, or null. */
  private async whyNot(raw: string): Promise<VisitRefusal | null> {
    const url = urlOf(raw);
    if (url?.protocol !== "https:") return { code: "insecure_address", what: raw };
    const host = hostOf(url);
    if (!this.opts.sites.some((site) => hostTakesIn(site, host))) return { code: "host_not_approved", what: host };
    return (await this.isPublic(url.hostname)) ? null : { code: "host_not_approved", what: host, reason: "private" };
  }

  /** A name with no address here is Chrome's to fail, or a proxy's to find. */
  private async isPublic(name: string): Promise<boolean> {
    const known = this.lookedUp.get(name);
    if (known && Date.now() - known.at < LOOKED_UP_MS) return known.isPublic;
    const addresses = await this.opts.lookup(name).catch(() => []);
    const isPublic = addresses.every(this.opts.isPublic);
    this.lookedUp.set(name, { at: Date.now(), isPublic });
    return isPublic;
  }

  private async goTo(url: string): Promise<null> {
    const why = await this.whyNot(url);
    if (why) throw new Refused(why);
    const tab = this.tab();
    tab.loading = url;
    let failed: Refused | null = null;
    let isAsked = true;
    this.send("Page.navigate", { url }, tab.sessionId, this.navigationMs + CALL_MS)
      .then(({ errorText, loaderId, isDownload }) => {
        // To another place of the same page, nothing loads.
        if (typeof errorText === "string" || loaderId === undefined) tab.loading = null;
        if (typeof errorText !== "string") return;
        // An address that answers with a file has no page to show.
        failed = stalled(url, isDownload === true ? "download" : errorText);
      })
      // Its tab is gone, or never said: whatever stands there now isn't that page.
      .catch(() => (failed = new Refused({ code: "navigation_stalled", what: url })))
      .finally(() => (isAsked = false));
    await this.settles(() => isAsked);
    if (failed) throw failed;
    return null;
  }

  private get navigationMs() {
    return this.opts.navigationMs ?? APP_VISIT_NAVIGATION_MS;
  }

  /** Waits for whatever the tab is loading, and what that goes on to, up to the limit of a navigation. Then it is stopped. */
  private async settles(isAsked: () => boolean = () => false): Promise<null> {
    const until = Date.now() + this.navigationMs;
    let quietSince = Date.now();
    while (Date.now() - quietSince < SETTLES_MS) {
      const tab = this.tab();
      if (tab.loading !== null || isAsked()) {
        quietSince = Date.now();
        if (quietSince > until) {
          const what = tab.loading ?? (await this.address());
          tab.loading = null;
          await this.send("Page.stopLoading", {}, tab.sessionId);
          const why = this.opts.showsCertificate ? { reason: "certificate" } : {};
          throw new Refused({ code: "navigation_stalled", what, ...why });
        }
      }
      await sleep(20);
    }
    if (this.refused) throw new Refused(this.refused);
    return null;
  }

  /** The page's own address is one of the sites', whichever way it came there. */
  private async stands() {
    const url = await this.address();
    if (url === "about:blank" || url.startsWith("chrome-error:")) return;
    const why = await this.whyNot(url.replace(/^blob:/, ""));
    if (why) throw new Refused(why);
  }
  private async address(): Promise<string> {
    const { frameTree } = await this.send("Page.getFrameTree", {}, this.tab().sessionId);
    const frame = isObject(frameTree) && isObject(frameTree.frame) ? frameTree.frame : {};
    return String(frame.url ?? "");
  }

  // ── Files ──────────────────────────────────────────────────────────────────

  /** What a file's address may not be: where it goes on to was looked at as any page's, but a script may fetch by itself. */
  private async whyNoFile(raw: string): Promise<VisitRefusal | null> {
    const url = urlOf(raw.replace(/^blob:/, ""));
    if (!url?.hostname || url.origin === "null") return null;
    if (url.protocol !== "https:") return { code: "insecure_address", what: raw };
    return (await this.isPublic(url.hostname))
      ? null
      : { code: "host_not_approved", what: hostOf(url), reason: "private" };
  }

  private async download({ from, most, timeoutMs = this.navigationMs }: DownloadCommand): Promise<VisitValue> {
    const coming = this.downloads.next(most);
    try {
      const started = Date.now();
      if (typeof from === "string" || "role" in from) await this.press(from);
      else await this.asksFor(from.url);
      while (!coming.hasBegun) {
        if (this.refused) throw new Refused(this.refused);
        if (Date.now() - started >= timeoutMs) {
          const what = typeof from === "object" && "url" in from ? from.url : said(from);
          const seconds = Math.round(timeoutMs / 1000);
          throw new Refused({ code: "element_not_found", what, seconds, reason: "no_download" });
        }
        this.tab();
        await sleep(20);
      }
      const late = setTimeout(() => coming.drop({ code: "navigation_stalled", reason: "download" }), APP_VISIT_FILE_MS);
      const { file, name } = await Promise.race([coming.done, this.closed]).finally(() => clearTimeout(late));
      return await this.opts.files.told(file, name);
    } finally {
      coming.drop();
    }
  }
  /** Does it to a page that shows dots where a typed value would be. */
  private async covered<T>(does: () => Promise<T>): Promise<T> {
    const { values } = this.secrets;
    if (values.length === 0) return does();
    await this.call("cover", null, values);
    return does().finally(async () => {
      if ((await this.call("uncover", null).catch(() => false)) !== true) throw new Error("the page changed");
    });
  }
  /** What shows now, or the whole page as it prints, with dots where a typed value would be. */
  private async pictureOf({ verb, most }: PictureCommand): Promise<VisitFile> {
    const { file, at } = this.opts.files.newOne();
    const { sessionId } = this.tab();
    const disk = await open(at, "wx", 0o600);
    let size = 0;
    const keep = async (data: unknown) => {
      const bytes = Buffer.from(String(data), "base64");
      size += bytes.byteLength;
      if (size > most) throw new Refused({ code: "message_too_large" });
      await disk.write(bytes);
    };
    try {
      const made = await this.covered(() => this.send(...MAKES[verb], sessionId, APP_VISIT_FILE_MS));
      if (verb === "screenshot") await keep(made.data);
      else
        for (let isOver = false; !isOver; ) {
          const piece = await this.send("IO.read", { handle: made.stream, size: 1 << 20 }, sessionId);
          await keep(piece.data);
          isOver = piece.eof === true;
        }
    } finally {
      await disk.close();
    }
    return { file, name: verb === "pdf" ? "page.pdf" : "screenshot.png", size };
  }

  /** Where a file may be put: its own field, which a page often hides, or that field's label. */
  private takesFile = (target: VisitTarget) =>
    this.until(target, async (elements) => {
      const state = await this.call("takes", elements);
      if (state === "not_a_file_field") throw new Refused({ code: "invalid_input", what: said(target), reason: state });
      return state === true || String(state);
    });
  /** `lent`: has the file on this computer while it is given to the page. */
  upload = (target: VisitTarget, lent: (use: (at: string) => Promise<void>) => Promise<void>) =>
    this.answer(async () => {
      await this.stands();
      await this.takesFile(target);
      await lent(async (at) => {
        await this.stands();
        const holder = await this.call("holder", null);
        if (typeof holder !== "string") throw new Error("the page changed");
        const { sessionId } = this.tab();
        await this.send("DOM.setFileInputFiles", { files: [at], objectId: holder }, sessionId);
        await this.until(target, async (elements) => {
          const state = await this.call("attach", [{ objectId: holder }, ...elements]);
          return state === true || String(state);
        });
      });
      return this.settles();
    });

  /** Goes to an address that answers with a file: the tab stays where it is. */
  private async asksFor(url: string) {
    const why = await this.whyNot(url);
    if (why) throw new Refused(why);
    const { errorText, isDownload } = await this.send(
      "Page.navigate",
      { url },
      this.tab().sessionId,
      this.navigationMs,
    );
    if (typeof errorText !== "string" || isDownload === true) return;
    throw stalled(url, errorText);
  }

  // ── Elements ───────────────────────────────────────────────────────────────

  private async world(): Promise<unknown> {
    const { sessionId, targetId } = this.tab();
    const asked = { frameId: targetId, worldName: "agentes-visit" };
    return (await this.send("Page.createIsolatedWorld", asked, sessionId)).executionContextId;
  }

  /** Runs one of our own functions in a world of its own beside the page's. What an app wrote is an argument of it. */
  private async call(name: string, on: Element[] | Element | null, ...given: unknown[]): Promise<unknown> {
    const { sessionId } = this.tab();
    const executionContextId = await this.world();
    // What it finds or makes stays in the page, and is named by its id.
    const isKept = KEPT.has(name);
    const elements = on === null ? [] : Array.isArray(on) ? on : [on];
    const answer = await this.send(
      "Runtime.callFunctionOn",
      {
        functionDeclaration: VISIT_SCRIPT,
        executionContextId,
        arguments: [{ value: name }, { value: given }, ...elements.map(({ objectId }) => ({ objectId }))],
        returnByValue: !isKept,
        awaitPromise: true,
      },
      sessionId,
      name === "attach" ? APP_VISIT_FILE_MS : undefined,
    );
    if (isObject(answer.exceptionDetails)) {
      const { exception } = answer.exceptionDetails;
      const text = isObject(exception) ? String(exception.description ?? "") : "";
      if (/^SyntaxError/.test(text)) throw new Refused({ code: "invalid_input", reason: "selector" });
      throw new Error("the page changed");
    }
    const { result } = answer;
    if (!isObject(result)) return undefined;
    return isKept ? (result.objectId ?? result.value ?? null) : result.value;
  }

  /** Every element there is of the target, on the page and in its frames of the same site. */
  private async matches(target: Target): Promise<Element[]> {
    const { sessionId } = this.tab();
    if (typeof target === "object" && "seen" in target) return [await this.seenBefore(target)];
    if (typeof target === "string") {
      const list = await this.call("find", null, target, this.secrets.values);
      if (list === MASKED) throw new Refused({ code: "field_masked", what: target });
      return typeof list === "string" ? [{ objectId: list }] : [];
    }
    const found: Element[] = [];
    for (let nth = 0; nth < APP_VISIT_FRAMES; nth++) {
      const root = await this.call("document", null, nth);
      if (typeof root !== "string") break;
      const { nodes } = await this.send(
        "Accessibility.queryAXTree",
        { objectId: root, role: target.role, accessibleName: target.name },
        sessionId,
      );
      for (const node of Array.isArray(nodes) ? nodes : []) {
        if (!isObject(node) || node.ignored === true || typeof node.backendDOMNodeId !== "number") continue;
        const its = await this.element(node.backendDOMNodeId, sessionId);
        if (its) found.push(its);
      }
    }
    return found;
  }

  private async element(backendNodeId: number, sessionId: string): Promise<Element | null> {
    const its = { backendNodeId, executionContextId: await this.world() };
    const { object } = await this.send("DOM.resolveNode", its, sessionId);
    return isObject(object) && typeof object.objectId === "string" ? { objectId: object.objectId } : null;
  }

  /** Tries `act` on the target until it says true, or a word of why not yet. Then the word is the refusal's. */
  private async until(
    target: Target,
    act: (element: Element[]) => Promise<true | string>,
    { timeoutMs = this.opts.elementMs ?? APP_VISIT_ELEMENT_MS }: { timeoutMs?: number } = {},
  ): Promise<void> {
    const started = Date.now();
    let why = "missing";
    for (;;) {
      try {
        const matches = await this.matches(target);
        const did = matches.length === 0 ? "missing" : await act(matches);
        if (did === true) return;
        why = did;
      } catch (error) {
        if (error instanceof Refused || error instanceof VisitOver) throw error;
        // The page went on to another one as it was looked at.
        why = "missing";
      }
      if (Date.now() - started >= timeoutMs) break;
      await sleep(Math.min(LOOK_EVERY_MS, Math.max(1, timeoutMs)));
    }
    const seconds = Math.round(timeoutMs / 1000);
    throw new Refused({
      ...{ code: "element_not_found", what: said(target), seconds },
      ...(why === "missing" ? {} : { reason: why }),
    });
  }

  private look = async (on: Element[], at?: Point) => (await this.call("look", on, at ?? null)) as Look;

  private async read(target: Target, what: "text" | "attribute" | "markup", name?: string): Promise<string | null> {
    let value: string | null = null;
    await this.until(target, async (element) => {
      const read = await this.call(what, element, name ?? null, APP_VISIT_READ_BYTES);
      value = this.unmasked(read, target) as string | null;
      return true;
    });
    if (value !== null && bytesOf(value) > APP_VISIT_READ_BYTES)
      throw new Refused({ code: "answer_too_large", what: said(target) });
    return value;
  }

  /** The page's part says so in place of what is in a field the platform typed into. */
  private unmasked(read: unknown, target: Target): unknown {
    if (isObject(read) && read.masked === true) throw new Refused({ code: "field_masked", what: said(target) });
    return read;
  }

  // ── A person's hands ───────────────────────────────────────────────────────

  private async input(calls: PageCall[] | null) {
    const { sessionId } = this.tab();
    for (const { method, params } of calls ?? []) await this.send(method, params, sessionId);
  }
  private mouse = (type: string, at: Point, pressed = false) =>
    this.input(
      pageCalls({
        ...{ action: "input_mouse", type, x: at.x, y: at.y },
        ...(type === "mouseMoved" ? { button: "none" } : { button: "left", clickCount: 1, buttons: pressed ? 1 : 0 }),
      }),
    );
  private keys = (key: string) => this.input(pageCalls({ action: "press", key }));

  /** Keys that would leave a typed value less a piece of it, for the page to say, do nothing and are refused. */
  private async guarded(what: string, does: () => Promise<unknown>, byHand = false) {
    const { values } = this.secrets;
    if (values.length === 0) return void (await does());
    await this.call("guard", null, values, byHand);
    await does();
    // A page that is gone took its fields along.
    const isMet = await this.call("guarded", null).catch(() => false);
    if (isMet === true) throw new Refused({ code: "field_masked", what });
  }

  /** Moves to the target once it stands still with nothing over it, and presses it. */
  private async press(
    target: Target,
    how: { holdMs?: number; only?: "hover" } = {},
  ): Promise<Look & { state: "ready" }> {
    let pressed: (Look & { state: "ready" }) | undefined;
    await this.until(target, async (matches) => {
      let element = matches;
      let seen = await this.look(element);
      if (seen.state !== "ready" && typeof target === "object" && "seen" in target) {
        // An agent sees a box or a choice by its name, though the page shows its label alone.
        element = await this.those("labels", matches);
        seen = element.length > 0 ? await this.look(element) : seen;
      }
      if (seen.state !== "ready") return seen.state;
      const at = pointInBox(seen.box, this.random);
      const from = this.pointer ?? startPoint(at, seen.view, this.random);
      const size = Math.min(seen.box.width, seen.box.height);
      for (const { x, y, ms } of pointerPath(from, at, this.random, { size, bounds: seen.view })) {
        await this.mouse("mouseMoved", { x, y });
        await sleep(ms);
      }
      this.pointer = at;
      // The way there took a moment: what is under the pointer now has to be the element, or part of it.
      const now = await this.look(element, at);
      if (now.state !== "ready") return now.state;
      if (how.only !== "hover") {
        await this.mouse("mousePressed", at, true);
        await sleep(how.holdMs ?? holdMs(this.random));
      }
      if (how.only !== "hover") await this.mouse("mouseReleased", at);
      pressed = now;
      return true;
    });
    if (!pressed) throw new Error("not pressed");
    return pressed;
  }

  private async fill(target: Target, text: string) {
    const { field } = await this.fieldOf(target);
    // A date, a colour or a range has no keys that say the same everywhere.
    if (field === "set") {
      await this.until(target, async (element) => (await this.call("set", element, text)) === true || "disabled");
      return;
    }
    await this.press(target);
    await this.until(target, async (element) => (await this.call("take", element)) === true || "disabled");
    const chars = [...text];
    if (chars.length === 0) return this.keys("Backspace");
    if (chars.length > HUMAN.typeMaxChars || /[\r\n\t]/.test(text)) return this.insert(text);
    const waits = typingDelays(text, this.random);
    for (const [i, char] of chars.entries()) {
      await sleep(waits[i] ?? 0);
      if (/^[!-~]$/.test(char)) await this.keys(char);
      else if (char === " ") await this.keys("Space");
      else await this.insert(char);
    }
  }
  /**
   * Whole, by one step inside the page that first makes sure of where it is: key by key, a page that moves on or takes
   * the focus elsewhere halfway would have the rest typed where it can be read.
   */
  private async typeSecret(target: Target, hosts: readonly string[], value: string): Promise<string> {
    if ([...value].length < APP_VISIT_SECRET_LEAST)
      throw new Refused({ code: "invalid_input", what: said(target), reason: "too_short" });
    await this.fieldOf(target);
    // Before it is typed: from then on the page may say it back.
    this.secrets.add(value);
    let host = "";
    await this.until(target, async (element) => {
      await this.stands();
      const url = urlOf(await this.address());
      host = url ? hostOf(url) : "";
      if (!url || !hosts.some((one) => hostTakesIn(one, host)))
        throw new Refused({ code: "host_not_approved", what: host, reason: "account" });
      const typed = await this.call("secret", element, url.origin, value);
      if (typed === "not_a_field") throw new Refused({ code: "invalid_input", what: said(target), reason: typed });
      return typed === "done" || String(typed);
    });
    await this.settles();
    // A field may write it its own way, as a document's number with its dots, or keep only the start of it.
    await this.matches(target)
      .then((elements) => this.call("kept", elements))
      .then((kept) => typeof kept === "string" && this.secrets.add(kept))
      .catch(() => {});
    return host;
  }

  private insert = (text: string) => this.input([{ method: "Input.insertText", params: { text } }]);

  private async fieldOf(target: Target): Promise<{ field: "text" | "set" }> {
    let field: "text" | "set" | null = null;
    await this.until(target, async (element) => {
      const seen = await this.look(element);
      if (seen.state !== "ready" && seen.state !== "covered") return seen.state;
      field = (await this.call("field", element)) as typeof field;
      if (!field) throw new Refused({ code: "invalid_input", what: said(target), reason: "not_a_field" });
      return true;
    });
    if (!field) throw new Error("no field");
    return { field };
  }

  // ── Whoever has it in place of the app's code (ADR 0411 §10) ───────────────

  /** What the page shows, with what it says where `words` asks. Null: it went on to another as it was looked at. */
  async show(words = false): Promise<VisitLook | null> {
    try {
      await this.stands();
      const { sessionId } = this.tab();
      const taken = await this.covered(() => this.send("Page.captureScreenshot", LOOKS, sessionId));
      const about = await this.call("about", null);
      if (typeof taken.data !== "string" || !isObject(about)) return null;
      const said = words ? await this.call("text", await this.matches("body"), null, APP_VISIT_READ_BYTES) : null;
      const url = urlOf(await this.address());
      return {
        ...{ mark: new Bun.CryptoHasher("sha256").update(taken.data).digest("hex"), data: taken.data },
        ...{ width: Number(about.width), height: Number(about.height), host: url ? hostOf(url) : "" },
        title: this.secrets.mask(String(about.title)).slice(0, WHAT_CHARS),
        // A page that says more than may be read says nothing. Its picture is there still.
        ...(words
          ? { words: typeof said === "string" ? this.secrets.maskWords(said).slice(0, APP_LOOK_TEXT_CHARS) : "" }
          : {}),
      };
    } catch (error) {
      if (error instanceof VisitOver || this.over) throw new VisitOver("closed");
      return null;
    }
  }

  private readonly hands: InputState = { held: new Set() };
  /** A person's presses and keys, one after the other. `kept`: some would have changed what the platform typed. */
  async takeHands(events: readonly BrowserInputEvent[], back: boolean): Promise<{ kept: boolean }> {
    const started = Date.now();
    let kept = false;
    for (const event of events) {
      const its = handCalls(event, this.hands, Date.now(), started);
      if (!its) continue;
      if (its.waitMs > 0) await sleep(its.waitMs);
      try {
        await this.stands();
        if (its.acts) await this.call("guard", null, this.secrets.values, true);
        await this.input(its.calls);
        if (its.acts && (await this.call("guarded", null)) === true) kept = true;
      } catch (error) {
        if (error instanceof VisitOver || this.over) throw new VisitOver("closed");
        // The page went away under it: what comes next is for the one that is there then.
      }
    }
    if (back) await this.goBack().catch(() => {});
    if (this.over) throw new VisitOver("closed");
    return { kept };
  }
  /** The page before, or the tab before where this one began here. */
  private async goBack() {
    const { sessionId, targetId } = this.tab();
    const { entries, currentIndex } = await this.send("Page.getNavigationHistory", {}, sessionId);
    const before = Array.isArray(entries) ? entries[Number(currentIndex) - 1] : undefined;
    if (isObject(before) && before.url !== "about:blank")
      await this.send("Page.navigateToHistoryEntry", { entryId: before.id }, sessionId);
    else if (this.tabs.size > 1) await this.send("Target.closeTarget", { targetId });
  }

  // ── An agent (ADR 0411 §10) ────────────────────────────────────────────────

  /**
   * One thing an agent does or reads. All it is told goes out through here, masked: what it is shown of the page by
   * `pageInLines`, the rest by the mask itself.
   */
  drive(its: VisitDrive, secret: string | null): Promise<VisitDriven> {
    return this.orRefused(async (): Promise<VisitDriven> => {
      if (its.does === "open") await this.goTo(its.url);
      else await this.stands();
      switch (its.does) {
        case "see":
        case "open":
          return { screen: await this.screen(0) };
        case "back":
          await this.goBack();
          return { screen: await this.screen(0) };
        case "read":
          return this.readFrom(its.css ?? "body", its.all, its.from);
        case "wait":
          return { found: await this.shows(its.css, its.ms) };
        case "captcha":
          return { captcha: await this.challenge() };
        case "solve":
          return { solved: await this.solve(its.request) };
        case "secret":
          return { host: await this.typeSecret(its.at, its.hosts, secret ?? ""), screen: await this.screen(0) };
        case "scroll":
          await this.call("scroll", its.at ? await this.matches(its.at) : null, its.x, its.y);
          return { screen: await this.screen(0) };
      }
      await this.acts(its);
      return { screen: await this.screen(its.does === "click" || its.does === "press" ? LATE_MS : 0) };
    });
  }
  private async acts(its: Extract<VisitDrive, { does: "click" | "hover" | "check" | "fill" | "select" | "press" }>) {
    if (its.does === "fill") return this.does({ verb: "fill", target: its.at, text: its.text });
    if (its.does === "select") return this.does({ verb: "select", target: its.at, value: its.value });
    const byHand = (what: string, does: () => Promise<unknown>) => this.guarded(what, does, true);
    if (its.does === "press") {
      const { key, count, intervalMs } = its;
      const { url } = await this.showing();
      for (let nth = 0; nth < count; nth++) {
        if (nth > 0) await sleep(intervalMs);
        // The rest of them were for the page that was there.
        if (this.refused || (nth > 0 && (await this.showing()).url !== url)) break;
        await byHand(key, () => this.keys(key));
      }
      return;
    }
    const what = said(its.at);
    if (its.does === "hover") return byHand(what, () => this.press(its.at, { only: "hover" }));
    if (its.does === "click") return byHand(what, () => this.press(its.at, { holdMs: its.holdMs }));
    const isOn = await this.call("checked", await this.matches(its.at));
    if (typeof isOn !== "boolean") throw new Refused({ code: "invalid_input", what, reason: "not_a_box" });
    if (isOn !== its.on) await byHand(what, () => this.press(its.at));
  }

  /** The document that shows, and its address. */
  private async showing(): Promise<{ page: string; url: string; frames: { id: string; within: string | null }[] }> {
    const { sessionId } = this.tab();
    const { frameTree } = await this.send("Page.getFrameTree", {}, sessionId);
    const frames: { id: string; within: string | null }[] = [];
    let first: Params = {};
    const add = (tree: unknown, within: string | null) => {
      if (!isObject(tree) || !isObject(tree.frame) || frames.length >= APP_VISIT_FRAMES) return;
      const { frame } = tree;
      if (within === null) first = frame;
      // One of another site is as closed to an agent as to the app's code.
      if (frame.securityOrigin !== first.securityOrigin) return;
      frames.push({ id: String(frame.id), within });
      for (const child of Array.isArray(tree.childFrames) ? tree.childFrames : []) add(child, String(frame.id));
    };
    add(frameTree, null);
    return { page: `${sessionId} ${first.loaderId}`, url: String(first.url ?? ""), frames };
  }

  private async seenBefore({ seen }: VisitSpot): Promise<Element> {
    const { sessionId } = this.tab();
    const node = this.numbers.nodeOf(seen, (await this.showing()).page);
    const element = node === undefined ? null : await this.element(node, sessionId).catch(() => null);
    // Asked again: found on the page after it, a node of the same number would be another element.
    if (!element || this.numbers.nodeOf(seen, (await this.showing()).page) !== node) throw changed(seen);
    return element;
  }

  /** The elements a part of our script answers with. */
  private async those(part: "veiled" | "pointers" | "labels", on: Element[] | null, ...given: unknown[]) {
    const list = await this.call(part, on, ...given);
    if (typeof list !== "string") throw new Error("the page changed");
    const { result } = await this.send(
      "Runtime.getProperties",
      { objectId: list, ownProperties: true },
      this.tab().sessionId,
    );
    return (Array.isArray(result) ? result : []).flatMap((one) =>
      isObject(one) && /^\d+$/.test(String(one.name)) && isObject(one.value) && typeof one.value.objectId === "string"
        ? [{ objectId: one.value.objectId }]
        : [],
    );
  }
  private async nodesOf(elements: Promise<Element[]>): Promise<Set<number>> {
    const { sessionId } = this.tab();
    const told = (await elements).map(({ objectId }) => this.send("DOM.describeNode", { objectId }, sessionId));
    return new Set((await Promise.all(told)).map(({ node }) => (isObject(node) ? Number(node.backendNodeId) : -1)));
  }

  /** The page once it stands still. Null: it kept going on to another as it was looked at. */
  private async screen(lateMs: number): Promise<VisitScreen | null> {
    for (let nth = 0; nth < 3; nth++) {
      await this.settles();
      // On its way elsewhere, there is nothing of this one to wait for.
      await this.call("quiet", null, nth === 0 ? lateMs : 0).catch(() => {});
      await this.settles();
      await this.stands();
      const seen = await this.seen().catch((error: unknown) => {
        if (error instanceof VisitOver || this.over) throw error;
        return null;
      });
      if (seen) return seen;
    }
    return null;
  }
  private async seen(): Promise<VisitScreen | null> {
    const { sessionId } = this.tab();
    const { page, url, frames } = await this.showing();
    const documents = await Promise.all(
      frames.map(async ({ id, within }): Promise<SeenDocument> => {
        const { nodes } = await this.send("Accessibility.getFullAXTree", { frameId: id }, sessionId);
        if (within === null) return { nodes, within };
        const owner = await this.send("DOM.getFrameOwner", { frameId: id }, sessionId);
        return { nodes, within: Number(owner.backendNodeId) };
      }),
    );
    const [veiled, pointers] = await Promise.all([
      this.nodesOf(this.those("veiled", null, this.secrets.values)),
      this.nodesOf(this.those("pointers", null, POINTERS)),
    ]);
    // What was read of two pages is a picture of neither.
    if ((await this.showing()).page !== page) return null;
    this.numbers.on(page);
    const mask = (text: string) => this.secrets.maskWords(text);
    return { url: mask(url), ...pageInLines(documents, this.numbers, { veiled, pointers, mask }) };
  }

  /** Masked whole before it is cut, or a piece of a typed value could stand at the edge. */
  private async readFrom(css: string, all: boolean, from: number): Promise<VisitDriven> {
    const matches = await this.matches(css);
    if (matches.length === 0) return all ? { items: [] } : { text: null };
    if (!all) {
      const longest = Math.max(0, ...this.secrets.values.map((one) => one.length));
      const read = this.unmasked(await this.call("text", matches, null, TEXT_CHARS), css);
      let text = this.secrets.maskWords(String(read ?? ""));
      if (String(read ?? "").length > TEXT_CHARS) text = text.slice(0, -(longest + 1));
      const its = text.slice(from, from + READ_CHARS);
      return { text: its, ...(text.length > from + its.length ? { more: true } : {}) };
    }
    const names = ["aria-label", "href", "src", "alt"];
    const read = this.unmasked(await this.call("rows", matches, names, TEXT_CHARS, APP_VISIT_READ_BYTES, from), css);
    const { rows, cut } = read as Extract<VisitValue, { rows: unknown }>;
    const items = rows.map(({ text, attributes: { "aria-label": label, ...rest } }) => ({
      text: this.secrets.maskWords(text),
      ...Object.fromEntries(
        Object.entries({ label, ...rest }).flatMap(([name, value]) =>
          value ? [[name, this.secrets.maskWords(value)]] : [],
        ),
      ),
    }));
    return { items, ...(cut ? { more: true } : {}) };
  }

  private async shows(css: string, timeoutMs: number): Promise<boolean> {
    try {
      const isThere = async (matches: Element[]) => (await this.look(matches)).state !== "hidden" || "hidden";
      await this.until(css, isThere, { timeoutMs });
      return true;
    } catch (error) {
      if (error instanceof Refused && error.refusal.code === "element_not_found") return false;
      throw error;
    }
  }

  /** On a connection of its own to the tab, which is held to its sites all the same. */
  private readonly bridge: CaptchaBridge = {
    open: (targetId, signal) => ({
      wsUrl: new URL(`/devtools/page/${targetId}`, this.wsUrl).href,
      connect: this.opts.connect ?? ((url) => new WebSocket(url) as unknown as StreamSocket),
      ...(signal ? { signal } : {}),
    }),
  };
  /** What a service is asked to solve goes out of here with the page's address: none with a typed value in it. */
  private async challenge(): Promise<Extract<VisitDriven, { captcha: unknown }>["captcha"]> {
    this.captcha = null;
    const found = await detectCaptcha({
      ...{ bridge: this.bridge, targetId: this.tab().targetId },
      allowed: (url) => this.opts.sites.some((site) => hostTakesIn(site, hostOf(new URL(url)))),
    });
    if (found.status !== "detected") return found;
    const { descriptor, form } = found.observation;
    const isLong = Buffer.byteLength(JSON.stringify(descriptor)) > CAPTCHA_DESCRIPTOR_MAX_BYTES;
    if (isLong || this.secrets.isIn(descriptor) || this.secrets.isIn(form))
      return { status: "unsupported", kind: descriptor.kind };
    this.captcha = found.observation;
    return { status: "detected", descriptor, ...(form ? { form } : {}) };
  }
  private async solve(request: unknown): Promise<Extract<VisitDriven, { solved: unknown }>["solved"]> {
    if (!isCaptchaApply(request)) return { status: "refused", reason: "attempt" };
    const its = this.captcha;
    if (its?.descriptor.widget.id !== request.widgetId) return { status: "refused", reason: "duplicate" };
    this.captcha = null;
    const { widget } = its.descriptor;
    if (Math.min(widget.expiresAt, request.expiresAt) <= Date.now()) return { status: "stale", reason: "expired" };
    if (widget.fingerprint !== request.expectedFingerprint) return { status: "refused", reason: "fingerprint" };
    if (its.targetId !== this.tab().targetId) return { status: "stale", reason: "tab" };
    return applyCaptcha({ bridge: this.bridge, observation: its, request });
  }

  // ── The connection ─────────────────────────────────────────────────────────

  private tab(): Tab {
    if (this.over || !this.current) throw new VisitOver("closed");
    return this.current;
  }

  private send(method: string, params: Params, sessionId?: string, ms = CALL_MS): Promise<Params> {
    return new Promise((resolve, reject) => {
      if (this.over) return reject(new VisitOver("closed"));
      const id = ++this.nextId;
      const timer = setTimeout(() => settled(() => reject(new Error(`${method} took too long`))), ms);
      const settled = (then: () => void) => {
        clearTimeout(timer);
        this.waiting.delete(id);
        then();
      };
      this.waiting.set(id, {
        done: (result) => settled(() => resolve(result)),
        fail: (error) => settled(() => reject(error)),
      });
      this.socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }
  /** For what nothing waits on: a tab that went away meanwhile answers nothing worth hearing. */
  private tell(method: string, params: Params, sessionId?: string) {
    this.send(method, params, sessionId).catch(() => {});
  }

  private hear(data: string) {
    const message = JSON.parse(data) as Params;
    if (typeof message.id === "number") {
      const asked = this.waiting.get(message.id);
      if (isObject(message.error)) asked?.fail(new Error(String(message.error.message)));
      else asked?.done(isObject(message.result) ? message.result : {});
      return;
    }
    const params = isObject(message.params) ? message.params : {};
    const tab = typeof message.sessionId === "string" ? this.tabs.get(message.sessionId) : undefined;
    switch (message.method) {
      case "Target.attachedToTarget":
        return this.opened(params);
      case "Target.detachedFromTarget":
        return this.gone(String(params.sessionId));
      case "Inspector.targetCrashed":
        // Its page died, and what the code had done on it with it.
        return tab === this.current ? this.close() : undefined;
      case "Fetch.requestPaused":
        if (tab) void this.paused(tab, params);
        return;
      case "Browser.downloadWillBegin":
        // The tab that asked for it goes nowhere.
        for (const one of this.tabs.values()) if (one.targetId === params.frameId) one.loading = null;
        return this.downloads.begins(params);
      case "Browser.downloadProgress":
        return this.downloads.goesOn(params);
      case "Page.domContentEventFired":
        if (tab) tab.loading = null;
        return;
      case "Page.frameStoppedLoading":
        if (tab && params.frameId === tab.targetId) tab.loading = null;
        return;
      case "Page.frameRequestedNavigation":
        // Said as the page asks. Chrome's own page about a form, below, may come once the command after it runs.
        if (tab && params.frameId === tab.targetId && String(params.url).startsWith("http:")) {
          this.askedPlain = String(params.url);
          this.refused = { code: "insecure_address", what: this.askedPlain };
        }
        return;
      case "Page.frameNavigated": {
        // Chrome's own page about a form that goes to a plain address: it asks before it sends, and nobody answers.
        const url = isObject(params.frame) && params.frame.parentId === undefined ? params.frame.unreachableUrl : null;
        if (typeof url !== "string" || !url.startsWith("http:")) return;
        if (url !== this.askedPlain) this.refused = { code: "insecure_address", what: url };
        this.askedPlain = null;
        return;
      }
      case "Page.javascriptDialogOpening":
        // Nobody is there to answer: what only tells or lets the page go is accepted, and nothing is agreed to.
        if (tab)
          this.tell(
            "Page.handleJavaScriptDialog",
            { accept: params.type === "alert" || params.type === "beforeunload" },
            tab.sessionId,
          );
        return;
      case "Network.responseReceived":
        if (tab && params.type === "Document" && params.frameId === tab.targetId && isObject(params.response))
          this.arrived(tab, params.response);
    }
  }

  /** A tab, held by Chrome until all this was asked of it. */
  private opened({ sessionId, targetInfo }: Params) {
    if (typeof sessionId !== "string" || !isObject(targetInfo)) return;
    const tab: Tab = { sessionId, targetId: String(targetInfo.targetId), loading: null };
    if (this.tabs.size >= APP_VISIT_TABS) return this.tell("Target.closeTarget", { targetId: tab.targetId });
    this.tabs.set(sessionId, tab);
    this.current = tab;
    const asked: CdpCommand[] = [
      {
        method: "Fetch.enable",
        params: {
          patterns: [
            { urlPattern: "*", resourceType: "Document", requestStage: "Request" },
            { urlPattern: "http://*", requestStage: "Request" },
          ],
        },
      },
      { method: "Network.enable", params: { maxPostDataSize: 1, maxResourceBufferSize: 1, maxTotalBufferSize: 1 } },
      { method: "Network.setBlockedURLs", params: { urls: ["http://*", "ws://*"] } },
      { method: "Page.enable", params: {} },
      // A page made ahead of a click would load with none of this on it.
      { method: "Page.setPrerenderingAllowed", params: { isAllowed: false } },
      // A press on a file field would open a dialog nobody sees.
      { method: "Page.setInterceptFileChooserDialog", params: { enabled: true } },
      { method: "Inspector.enable", params: {} },
      ...(this.opts.identity ?? []),
      ...NO_PASSKEYS,
      { method: "Runtime.runIfWaitingForDebugger", params: {} },
    ];
    for (const { method, params } of asked) this.tell(method, params, sessionId);
  }

  private gone(sessionId: string) {
    const tab = this.tabs.get(sessionId);
    if (!tab) return;
    this.tabs.delete(sessionId);
    if (this.current !== tab) return;
    this.current = [...this.tabs.values()].at(-1) ?? null;
    // The page closed itself, the last one.
    if (!this.current && !this.over) this.tell("Target.createTarget", { url: "about:blank" });
  }

  private async paused(tab: Tab, { requestId, request, resourceType, frameId }: Params) {
    const url = isObject(request) ? String(request.url) : "";
    const isPage = resourceType === "Document" && frameId === tab.targetId;
    if (isPage) tab.loading ??= url;
    const why = isPage || url.startsWith("http:") ? await this.whyNot(url) : null;
    if (!why) return this.tell("Fetch.continueRequest", { requestId }, tab.sessionId);
    // Aborted, a page stays where it is. Anything else would put Chrome's own error page in its place.
    this.tell("Fetch.failRequest", { requestId, errorReason: isPage ? "Aborted" : "BlockedByClient" }, tab.sessionId);
    if (!isPage) return;
    tab.loading = null;
    this.refused = why;
    // A new tab that got nowhere: the page that opened it is the one still there.
    if (this.tabs.size > 1 && !(await this.hasPage(tab))) this.tell("Target.closeTarget", { targetId: tab.targetId });
  }
  private async hasPage({ sessionId }: Tab): Promise<boolean> {
    const { entries } = await this.send("Page.getNavigationHistory", {}, sessionId).catch(() => ({ entries: [] }));
    return Array.isArray(entries) && entries.some((one) => isObject(one) && !/^(about:blank)?$/.test(String(one.url)));
  }

  /** What answered in place of the name's own address: a name that changed between our look and Chrome's. */
  private arrived(tab: Tab, { remoteIPAddress, url }: Params) {
    if (this.opts.proxied || typeof remoteIPAddress !== "string" || !remoteIPAddress) return;
    if (this.opts.isPublic(remoteIPAddress.replace(/^\[|\]$/g, ""))) return;
    this.refused = { code: "host_not_approved", what: urlOf(String(url))?.host, reason: "private" };
    this.tell("Page.navigate", { url: "about:blank" }, tab.sessionId);
  }
}
