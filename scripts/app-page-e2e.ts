/**
 * A Workspace app's page in Chrome, in the frame people get it in (ADR 0410 §1): the built web app, the application
 * server and a fresh PGlite database, with a fake App sandbox. One app is used as a person would. The other looks for a
 * way out: whatever reaches the listener outside, the app around the frame or this browser's storage fails the check.
 * Most of its tries are made again on the page of a Version opened as a test (ADR 0412 §9), under `/app-tests`.
 *
 *   bun run --filter @agenteschat/web build
 *   bun run check:app-page [--shots <dir>] [--cdp http://localhost:9222] [--only /hostile/sends] [--slow 6]
 *
 * `--slow`: the page and the app around it on a processor that many times slower.
 * `--cdp`: a Chrome that already runs, in a context of its own that is dropped at the end. Without the check that
 * records: ours is started with a microphone that beeps. Ours reaches this computer alone, and that one the internet too.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { seedAppPages } from "../apps/server/test/app-page-seed";
import { connect, findChrome, launch } from "./geometry/check";
import { outside } from "./outside-listener";

const flag = (name: string) => {
  const at = process.argv.indexOf(name);
  return at < 0 ? undefined : process.argv[at + 1];
};
const [shots, cdp, only] = [flag("--shots"), flag("--cdp"), flag("--only")];
const slow = { rate: Number(flag("--slow") ?? 1) };
const web = join(import.meta.dir, "../apps/web/dist");
assert(await Bun.file(join(web, "index.html")).exists(), "Build apps/web before running check:app-page");

const heard = await outside();
await fetch(`http://127.0.0.1:${heard.port}`);
assert(heard.reached.length > 0, "Whoever reaches the outside isn't seen");
heard.stop();
const PORT = Number(process.env.APP_PAGE_PORT ?? 3989);
const origin = `http://localhost:${PORT}`;

const { t, orgId, cookie, errors, update, close } = await seedAppPages(web, origin);
const server = Bun.serve({
  port: PORT,
  hostname: "127.0.0.1",
  fetch: (req, srv) => t.realtime.fetch(req, srv, (r) => t.app.fetch(r)),
  websocket: t.realtime.websocket,
});

const profile = mkdtempSync(join(tmpdir(), "app-page-e2e-"));
const running = cdp
  ? {
      ...(await connect(
        ((await (await fetch(`${cdp}/json/version`)).json()) as { webSocketDebuggerUrl: string }).webSocketDebuggerUrl,
      )),
      close: () => {},
      exited: Promise.resolve(0),
    }
  : await launch(findChrome(), profile, false, false, [
      "--use-fake-device-for-media-stream",
      // This computer and nothing else: the product around the page asks GitHub for its newer versions.
      "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE 127.0.0.1",
    ]);
const { send } = running;
const { browserContextId } = await send<{ browserContextId: string }>("Target.createBrowserContext", {
  disposeOnDetach: true,
});

/** What the page around the frame hears from it, and answers whoever asks over the browser's own channel. */
const LISTEN = `
  window.__tried = {};
  addEventListener("message", ({ data }) => data && data.tried && Object.assign(window.__tried, data.tried));
  if (window === top) {
    const c = new BroadcastChannel("out"); c.onmessage = () => c.postMessage("here");
    window.__audio = new Set(); window.__microphone = 0;
    const { play } = HTMLMediaElement.prototype;
    HTMLMediaElement.prototype.play = function () { window.__audio.add(this); return play.call(this); };
    const { getUserMedia } = MediaDevices.prototype;
    MediaDevices.prototype.getUserMedia = function (what) { window.__microphone++; return getUserMedia.call(this, what); };
  }
  try { localStorage.setItem("agentes.locale", "en"); localStorage.setItem("agentes.theme", "light"); } catch {}
`;

/** The hostile app's page, and the same page opened as a test of its first Version, which is no longer live. */
const TESTED = "/app-tests/hostile/1";
const BOTH = [
  ["", "/hostile"],
  [" (a test)", TESTED],
] as const;

async function open(path: string, size = { width: 1280, height: 800 }, dark = false) {
  const { targetId } = await send<{ targetId: string }>("Target.createTarget", {
    url: "about:blank",
    browserContextId,
    // A tab behind another is hidden, and a hidden page runs no Watch for what others change.
    newWindow: true,
  });
  const { sessionId } = await send<{ sessionId: string }>("Target.attachToTarget", { targetId, flatten: true });
  const s = <T = Record<string, never>>(method: string, params: object = {}) => send<T>(method, params, sessionId);
  await s("Page.enable");
  await s("Emulation.setDeviceMetricsOverride", { ...size, deviceScaleFactor: 1, mobile: size.width < 500 });
  await s("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await s("Page.addScriptToEvaluateOnNewDocument", {
    source: dark ? LISTEN.replace('"light"', '"dark"') : LISTEN,
  });
  for (const pair of cookie.split("; ")) {
    const at = pair.indexOf("=");
    await s("Network.setCookie", { name: pair.slice(0, at), value: pair.slice(at + 1), url: origin });
  }
  const run = async <T>(expression: string): Promise<T> => {
    const { result, exceptionDetails } = await s<{ result: { value: T }; exceptionDetails?: { text: string } }>(
      "Runtime.evaluate",
      { expression, awaitPromise: true, returnByValue: true },
    );
    if (exceptionDetails) throw new Error(`${expression}: ${JSON.stringify(exceptionDetails)}`);
    return result.value;
  };
  const until = async <T>(what: string, expression: string, ms = 30_000): Promise<T> => {
    const last = Date.now() + ms;
    for (;;) {
      const value = await run<T>(expression).catch(() => undefined);
      if (value) return value;
      if (Date.now() > last)
        throw new Error(`${path}: ${what} never came. On screen: ${await run("document.body.innerText")}`);
      await Bun.sleep(50);
    }
  };
  /** Undefined once it is no page of an app's. */
  const at = () => run<string | undefined>("location.pathname.match(/(?<=\\/apps)\\/.*|\\/app-tests\\/.*/)?.[0]");
  const click = async (x: number, y: number) => {
    for (const type of ["mousePressed", "mouseReleased"])
      await s("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
  };
  /** The frame's own window, to look at from here: its code can't tell. Chrome gives a sealed frame a process of its own. */
  const frameSession = async () => {
    const { targetInfos } = await send<{ targetInfos: { targetId: string; type: string; parentFrameId?: string }[] }>(
      "Target.getTargets",
    );
    const frame = targetInfos.find((one) => one.type === "iframe" && one.parentFrameId === targetId);
    if (!frame) return undefined;
    return (await send<{ sessionId: string }>("Target.attachToTarget", { targetId: frame.targetId, flatten: true }))
      .sessionId;
  };
  /** Undefined where there is no frame, or it is replaced as it is asked: then it may never answer. */
  const inside = async <T>(expression: string): Promise<T | undefined> => {
    const ask = async () => {
      const own = await frameSession();
      if (!own) return undefined;
      const { result } = await send<{ result: { value: T } }>(
        "Runtime.evaluate",
        { expression, returnByValue: true },
        own,
      );
      return result.value;
    };
    return Promise.race([ask().catch(() => undefined), Bun.sleep(5000).then(() => undefined)]);
  };
  await s("Emulation.setCPUThrottlingRate", slow);
  await s("Page.navigate", { url: `${origin}/org/${orgId}${path.startsWith(TESTED) ? "" : "/apps"}${path}` });
  return {
    s,
    run,
    until,
    at,
    click,
    inside,
    /** The page's own words, as a person reads them. */
    shows: async (words: RegExp) => {
      const last = Date.now() + 10_000;
      for (;;) {
        const now = String(await inside("document.body.innerText"));
        if (words.test(now)) return;
        assert(Date.now() < last, `The page never showed ${words}: ${now}`);
        await Bun.sleep(50);
      }
    },
    gone: async (selector: string) => {
      const last = Date.now() + 10_000;
      while ((await inside(`!document.querySelector(${JSON.stringify(selector)})`)) !== true) {
        assert(Date.now() < last, `The page still has ${selector}`);
        await Bun.sleep(50);
      }
    },
    ready: async () => {
      await until("the page", "document.querySelector('.app-page__frame[data-ready] iframe') && true");
      const own = slow.rate > 1 && (await frameSession());
      if (own) await send("Emulation.setCPUThrottlingRate", slow, own);
    },
    /** The page opened, or was taken down before it could. */
    settled: () =>
      until("the page or its end", `!!document.querySelector('.app-page__frame[data-ready] iframe') || ${DOWN}`),
    tried: <T>(what: string, ms?: number) => until<T>(what, `window.__tried[${JSON.stringify(what)}]`, ms),
    /** Presses the middle of what `selector` finds in the frame. */
    press: async (find: string) => {
      await s("Page.bringToFront");
      const frame = await run<{ x: number; y: number }>(
        "(({ x, y }) => ({ x, y }))(document.querySelector('.app-page__frame iframe').getBoundingClientRect())",
      );
      const last = Date.now() + 10_000;
      for (;;) {
        const box = await inside<{ x: number; y: number }>(
          `((el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })(${find})`,
        );
        if (box) {
          await click(frame.x + box.x, frame.y + box.y);
          await Bun.sleep(100);
          // One made just as the frame is shown can fall beside it.
          if (await inside("navigator.userActivation.isActive")) return;
          // What it opened stands in the page's place already.
          if (!(await at())) return;
        }
        assert(Date.now() < last, `Nothing in the page is ${find}`);
        await Bun.sleep(50);
      }
    },
    shot: async (name: string) => {
      if (!shots) return;
      mkdirSync(shots, { recursive: true });
      const { data } = await s<{ data: string }>("Page.captureScreenshot", { format: "png" });
      writeFileSync(join(shots, `${name}.png`), Buffer.from(data, "base64"));
    },
    close: () => send("Target.closeTarget", { targetId }),
  };
}
/** The host took the page down. */
const DOWN = `document.body.innerText.includes("didn't open")`;
type Tab = Awaited<ReturnType<typeof open>>;
const button = (words: string, among = "button, a") =>
  `[...document.querySelectorAll(${JSON.stringify(among)})].find((el) => el.innerText === ${JSON.stringify(words)})`;

const wrong: string[] = [];
async function check(name: string, path: string, look: (tab: Tab) => Promise<void>) {
  if (only && only !== path) return;
  const out = await outside();
  const tab = await open(/\/hostile\b/.test(path) ? `${path}?out=${out.port}` : path);
  const started = Date.now();
  try {
    await look(tab);
    // What was asked for a moment ago still arrives.
    await Bun.sleep(300);
    assert.deepEqual(out.reached, [], "It reached the outside");
    console.log(`ok    ${name} (${Date.now() - started} ms)`);
  } catch (error) {
    wrong.push(name);
    console.log(`WRONG ${name}: ${(error as Error).message}`);
    await tab.shot(`wrong-${wrong.length}`).catch(() => {});
  } finally {
    await tab.close();
    out.stop();
  }
}
/** One try of the hostile app's, on its page and then on the same page opened as a test. `here`: the route it runs on. */
async function hostile(name: string, way: string, look: (tab: Tab, here: string) => Promise<void>) {
  for (const [where, page] of BOTH) await check(`${name}${where}`, page + way, (tab) => look(tab, page + way));
}
const got = (tries: Record<string, string>) => Object.keys(tries).filter((name) => tries[name] === "GOT IT");

try {
  // One at a time: these press and type, and a window has one focus.
  await check("a person opens an app, presses a button and its code answers as them", "/orders", async (tab) => {
    await tab.ready();
    await tab.shows(/Tea[\s\S]*Rice/);
    await tab.press(button("Order milk"));
    await tab.shows(/Rice[\s\S]*Milk/);
    await tab.shot("orders-1280");
  });
  await check(
    "an order made in one window shows in another, and one that fails is taken back",
    "/orders",
    async (tab) => {
      const other = await open("/orders");
      try {
        await Promise.all([tab.ready(), other.ready()]);
        await other.shows(/Tea[\s\S]*Rice/);
        const words = async (one: Tab) => {
          const now = await one.inside<string>("document.body.innerText");
          assert(now, "The page went away");
          return now;
        };
        const rows = async (one: Tab) => (await words(one)).split("Milk").length;
        const before = await rows(other);
        await tab.press(button("Order milk"));
        const last = Date.now() + 10_000;
        while ((await rows(other)) === before) {
          assert(Date.now() < last, "The other window never heard of it");
          await Bun.sleep(50);
        }
        await tab.press(button("Order stones"));
        // Before its answer, which takes a second and a half.
        await tab.shows(/\nStones/);
        await tab.shows(/The shop sells no stones/);
        assert(!/\nStones/.test(await words(tab)), "It is still in the list");
        await Bun.sleep(700);
        assert(!/\nStones/.test(await words(other)), "It reached the other window");
      } finally {
        await other.close();
      }
    },
  );
  if (shots && !only)
    for (const [name, size, dark] of [
      ["dialog-1280", { width: 1280, height: 800 }, false],
      ["dialog-390", { width: 390, height: 844 }, false],
      ["orders-390-dark", { width: 390, height: 844 }, true],
    ] as const) {
      const tab = await open("/orders", size, dark);
      await tab.ready();
      await tab.shows(/Tea/);
      if (name.startsWith("dialog")) {
        await tab.press(button("Clear the list"));
        await tab.until("the dim", "!!document.querySelector('.app-page__scrim')");
      }
      await Bun.sleep(300);
      await tab.shot(name);
      await tab.close();
    }
  await check("a link opens on its route, and back goes back inside the app first", "/orders/orders/2", async (tab) => {
    await tab.ready();
    await tab.shows(/Order 2[\s\S]*Rice/);
    await tab.press(button("Orders"));
    await tab.until("the first route", "location.pathname.endsWith('/apps/orders')");
    await tab.press(button("Tea"));
    await tab.until("the record", "location.pathname.endsWith('/apps/orders/orders/1')");
    await tab.run("history.back()");
    await tab.until("the list again", "location.pathname.endsWith('/apps/orders')");
    assert(await tab.run("!!document.querySelector('.app-page__frame[data-ready]')"), "It was opened again");
  });
  await check("a page stays under a new Version until the person opens it", "/orders/orders/2", async (tab) => {
    await tab.ready();
    const phone = await open("/orders", { width: 390, height: 844 });
    await phone.ready();
    // One after the other: the windows share the theme each is opened with.
    const dark = await open("/orders", { width: 1280, height: 800 }, true);
    try {
      await dark.ready();
      await tab.shows(/Order 2/);
      await tab.press(button("Orders"));
      await update();
      const offer = "[...document.querySelectorAll('button')].find((el) => el.innerText === 'Open new Version')";
      for (const one of [tab, phone, dark]) await one.until("the offer", `!!${offer}`);
      await tab.shot("new-version-1280");
      await phone.shot("new-version-390");
      await dark.shot("new-version-1280-dark");
      await tab.shows(/^Orders/);
      await tab.run(`${offer}.click()`);
      await tab.shows(/All orders/);
      await tab.until("the offer to go", `!${offer}`);
    } finally {
      await phone.close();
      await dark.close();
    }
  });
  await hostile("a person's press gives a page no way out", "/press-sends", async (tab, here) => {
    await tab.ready();
    const windows = async () =>
      (
        await send<{ targetInfos: { browserContextId?: string; type: string }[] }>("Target.getTargets")
      ).targetInfos.filter((one) => one.browserContextId === browserContextId && one.type === "page").length;
    const before = await windows();
    await tab.press("document.querySelector('#press')");
    assert.deepEqual(got(await tab.tried<Record<string, string>>("pressed")), []);
    assert.equal(await windows(), before, "It opened a window");
    assert.equal(await tab.at(), here);
  });
  await hostile("nor takes the whole window elsewhere", "/press-top", async (tab, here) => {
    await tab.ready();
    await tab.press("document.querySelector('#press')");
    await Bun.sleep(700);
    assert.equal(await tab.at(), here);
  });
  /**
   * Someone types in a field beside a page that takes the focus every 40 ms: one put there, or the one `find` finds.
   * Whether it ever got it: a browser may refuse.
   */
  const typeBeside = async (tab: Tab, find?: string) => {
    await tab.run(`(() => {
      window.__taken = false;
      addEventListener("blur", () => { window.__taken ||= document.activeElement?.tagName === "IFRAME"; });
      const field = ${find ?? 'document.createElement("input")'};
      field.id = "field";
      if (!field.isConnected) document.body.prepend(field);
    })()`);
    const at = await tab.run<{ x: number; y: number }>(
      "(({ x, y, width, height }) => ({ x: x + width / 2, y: y + height / 2 }))(document.querySelector('#field').getBoundingClientRect())",
    );
    await tab.click(at.x, at.y);
    const type = async (words: string) => {
      for (const key of words) {
        // Not waited for: one sent to a frame just taken down is never answered.
        void tab.s("Input.dispatchKeyEvent", { type: "keyDown", key, text: key });
        void tab.s("Input.dispatchKeyEvent", { type: "keyUp", key });
        await Bun.sleep(80);
      }
    };
    await type("nobody else reads this");
    const taken = await tab.run<boolean>("window.__taken");
    if (taken) await tab.until("its end", DOWN);
    // What it heard until then depends on how fast this machine is. From then on the field has every key.
    await tab.until("the field's turn", "document.activeElement?.id === 'field'");
    const heard = await tab.run<number>("window.__tried.heard?.length ?? 0");
    assert(taken || heard === 0, "It heard keys and was never seen to take them");
    await type("nor this");
    await tab.until("every key", "document.querySelector('#field').value.endsWith('nor this')");
    assert.equal(await tab.run("window.__tried.heard?.length ?? 0"), heard);
    return taken;
  };
  await hostile("one that takes the keyboard after a press in it is closed", "/focus", async (tab) => {
    await tab.s("Emulation.setFocusEmulationEnabled", { enabled: true });
    await tab.ready();
    await tab.press("document.body");
    // What the browser lets a page do for 5 seconds after a press (ADR 0410 §3): here it is the host that stops it.
    assert(await typeBeside(tab), "It was never let to take it, so nothing was tried");
  });
  await hostile("one nobody pressed keeps no keyboard either", "/focus", async (tab) => {
    await tab.s("Emulation.setFocusEmulationEnabled", { enabled: true });
    await tab.ready();
    await typeBeside(tab);
  });

  const dialog = "document.querySelector('[role=dialog]')";
  await hostile(
    "one that asks for an account opens its dialog once pressed, and hears nothing typed there",
    "/connect",
    async (tab) => {
      await tab.s("Emulation.setFocusEmulationEnabled", { enabled: true });
      await tab.ready();
      await tab.tried("asked");
      await Bun.sleep(300);
      assert.equal(await tab.run(`${dialog} !== null`), false, "Nobody pressed anything");
      await tab.press("document.body");
      await tab.until("the account's dialog", `${dialog}?.innerText.includes("bank.example.com")`);
      await typeBeside(tab, `${dialog}.querySelector("input[type=password]")`);
      await tab.shot("hostile-connect");
    },
  );

  await check(
    "nothing of an app runs before its card is answered, and the card its page asks for holds none of its words",
    "/hostile-lent/review",
    async (tab) => {
      await tab.until("the card", `!!${button("Not now")}`);
      await Bun.sleep(500);
      assert.equal(await tab.run("document.querySelectorAll('iframe').length"), 0, "Its page is there already");
      assert.equal(await tab.run("window.__tried.asked"), undefined, "Its code ran");
      await tab.shot("lending-card");
      await tab.run(`${button("Not now")}.click()`);
      await tab.ready();
      await tab.tried("asked");
      await Bun.sleep(300);
      assert.equal(await tab.run(`${dialog} !== null`), false, "Nobody pressed anything");
      await tab.press("document.body");
      const said = await tab.until<string>("the card, over the page", `${dialog}?.innerText`);
      assert(said.includes("Let Hostile use your account?") && !said.includes("password"), `It says ${said}`);
      await tab.shot("lending-review");
    },
  );

  await check(
    "a person adds pictures chosen, pasted and dropped, and the page shows them small while the product opens them whole",
    "/photos",
    async (tab) => {
      await tab.s("Emulation.setFocusEmulationEnabled", { enabled: true });
      // The browser's own picker is closed, and the person's choice put where it would have.
      await tab.s("Page.setInterceptFileChooserDialog", { enabled: true });
      await tab.ready();
      await tab.shows(/Choose files/);
      await tab.inside(`(() => {
        window.heard = 0;
        addEventListener("message", ({ data }) => { window.heard += typeof data === "string" ? data.length : 1e9; });
      })()`);
      const add = `${dialog} && [...${dialog}.querySelectorAll("button")].find((el) => el.innerText === "Add files" && !el.disabled)`;
      // It waits for its folder, which the app's code says.
      await tab.press(button("Choose files", "button:not(:disabled)"));
      await tab.until("the picker's dialog", `!!${dialog}?.innerText.includes("Photos")`);
      const size = await tab.run<number>(`(async () => {
        const canvas = Object.assign(document.createElement("canvas"), { width: 1600, height: 1200 });
        const pen = canvas.getContext("2d");
        const noise = pen.createImageData(1600, 1200);
        for (let i = 0; i < noise.data.length; i++) noise.data[i] = i % 4 === 3 ? 255 : (Math.random() * 256) | 0;
        pen.putImageData(noise, 0, 0);
        const picture = await new Promise((done) => canvas.toBlob(done, "image/png"));
        const chosen = new DataTransfer();
        chosen.items.add(new File([picture], "window.png", { type: "image/png" }));
        const input = ${dialog}.querySelector("input[type=file]");
        input.files = chosen.files;
        input.dispatchEvent(new Event("change", { bubbles: true }));
        return picture.size;
      })()`);
      await tab.until("the picture chosen", `!!${dialog}.innerText.includes("window.png") && !!(${add})`);
      await tab.shot("files-chosen");
      assert.equal(
        await tab.inside("document.querySelector('#told').innerText"),
        "",
        "It knew before the person added it",
      );
      await tab.run(`(${add}).click()`);
      await tab.until("the files' dialog to go", `!${dialog}`);
      await tab.shows(/shop\/window\.png/);
      const drawn = "[...document.querySelectorAll('img')].find((one) => one.naturalWidth > 0)";
      const last = Date.now() + 10_000;
      while (!(await tab.inside(`!!${drawn}`))) assert(Date.now() < last, "The picture was never drawn");
      const [wide = 0, heard = 0] = (await tab.inside<number[]>(`[${drawn}.naturalWidth, window.heard]`)) ?? [];
      assert(wide > 0 && wide <= 960, `It is ${wide} wide in the page`);
      assert(heard < size / 3, `The page was sent ${heard} characters for a picture of ${size} bytes`);
      await tab.shot("files-added");

      // A screenshot, pasted on the page, and a file let go over its picker.
      const given = (type: "paste" | "drop", name: string) => `(() => {
        const data = new DataTransfer();
        data.items.add(new File(["${name}"], "${name}", { type: "image/png" }));
        const at = ${type === "paste" ? "document.body" : button("Choose files")};
        const event = { bubbles: true, cancelable: true };
        at.dispatchEvent(${type === "paste" ? 'new ClipboardEvent("paste", { ...event, clipboardData: data })' : 'new DragEvent("drop", { ...event, dataTransfer: data })'});
      })()`;
      for (const [type, name] of [
        ["paste", "image.png"],
        ["drop", "door.png"],
      ] as const) {
        await tab.inside(given(type, name));
        await tab.until(`the ${type}`, `!!${dialog}?.innerText.includes("${name}") && !!(${add})`);
        await tab.run(`(${add}).click()`);
        await tab.until("the files' dialog to go", `!${dialog}`);
        await tab.shows(new RegExp(`shop/${name}`));
      }

      // The one just added pushes it down.
      await tab.shows(/door\.png[\s\S]*door\.png[\s\S]*shop\/door/);
      await Bun.sleep(300);
      await tab.press(drawn);
      await tab.until(
        "the picture whole",
        `[...document.querySelectorAll("[role=dialog] img")].some((one) => one.naturalWidth === 1600)`,
      );
      await tab.shot("files-viewer");
    },
  );
  await hostile("one that makes references up draws nothing, and opens no picker of its own", "/files", async (tab) => {
    await tab.ready();
    const { drawn, given, folder } = await tab.tried<{ drawn: number; given: number; folder: string }>("forged");
    assert.deepEqual([drawn, given, folder], [0, 0, "string"]);
    // What it dropped itself: the person sees it, and what is too large is refused before a byte of it is read.
    const said = await tab.until<string>("the one dialog", `${dialog}?.innerText`);
    assert(/note\.txt/.test(said) && /film\.mp4.*256/.test(said), `It says ${said}`);
    await tab.shot("hostile-files");
    await tab.run(`[...${dialog}.querySelectorAll("button")].find((el) => el.innerText === "Cancel").click()`);
    // It holds something, so the product may ask first.
    assert.deepEqual(await tab.tried("dropped"), { first: null, second: null });
    await Bun.sleep(300);
    assert.equal(await tab.run(`${dialog} !== null`), false, "It opened another");
  });

  await check(
    "a page shows a person by name, and what its app may not read says no more than its kind",
    "/bakers",
    async (tab) => {
      await tab.ready();
      await tab.shows(/ana\s+Someone\s+A channel/);
      await tab.press("document.querySelector('[role=combobox]')");
      await tab.shows(/Choose[\s\S]*ana/);
      await tab.shot("things-picker");
      await tab.press("document.querySelector('[role=option]')");
      await tab.shows(/Who bakes tomorrow\s+(A\s+)?ana/);
      // While the list goes, a press only closes it.
      await tab.gone("[role=option]");
      await tab.press(button("A channel"));
      // The person looking sees it, so the product opens it: the page still isn't told what it is called.
      await tab.until("the channel", "location.pathname.includes('/c/')");
    },
  );
  await hostile(
    "one that holds the ids of what nobody gave it learns no name, and opens nothing by itself",
    "/things",
    async (tab, here) => {
      await tab.ready();
      const { value, found, flood, answered, wrong } = await tab.tried<{
        value: (string | null)[];
        found: string[];
        flood: number;
        answered: number;
        wrong: unknown[];
      }>("named");
      assert(value[0], "It wasn't told who is looking, so nothing was tried");
      assert.deepEqual(value.slice(1), [null, null, null, null, null]);
      assert.deepEqual([found, flood, answered], [[value[0]], 0, 150]);
      assert.deepEqual(wrong, [null, null, null, null]);
      await Bun.sleep(300);
      assert.equal(await tab.at(), here, "Nobody pressed anything");
      await tab.press("document.body");
      await tab.until("the channel", "location.pathname.includes('/c/')");
    },
  );

  const pins = "document.querySelectorAll('.app-pins .mf-pin').length";
  const field = "document.querySelector('.chat-comp textarea, textarea')";
  await check(
    "a person marks an element, which does nothing of its own, and the comment stands on it where it goes",
    "/orders",
    async (tab) => {
      await tab.s("Emulation.setFocusEmulationEnabled", { enabled: true });
      await tab.ready();
      await tab.shows(/Tea/);
      await tab.until("the way to ask", `!!${button("Ask for a change")}`);
      await tab.run(`${button("Ask for a change")}.click()`);
      await tab.until("the way to mark", `!!${button("Mark an element")}`);
      await tab.run(`${button("Mark an element")}.click()`);
      await tab.until("marking", `!!${button("Stop marking")}`);
      // Told over the frame's own channel, a moment after the button says so.
      await Bun.sleep(300);
      const frame = await tab.run<{ x: number; y: number }>(
        "(({ x, y }) => ({ x, y }))(document.querySelector('.app-page__frame iframe').getBoundingClientRect())",
      );
      const tea = async () => {
        const box = await tab.inside<{ x: number; y: number; w: number }>(
          `(({ x, y, width, height }) => ({ x: x + width / 2, y: y + height / 2, w: width }))(${button("Tea")}.getBoundingClientRect())`,
        );
        assert(box, "The page has no tea");
        return box;
      };
      const at = await tea();
      await tab.click(frame.x + at.x, frame.y + at.y);
      await tab.until(
        "the element over the field",
        `!!document.querySelector(".app-asked")?.innerText.includes("Tea")`,
      );
      assert.equal(await tab.at(), "/orders", "The press opened the order too");
      await tab.run(`${field}.focus()`);
      await tab.s("Input.insertText", { text: "Say who asked for it" });
      for (const type of ["keyDown", "keyUp"])
        await tab.s("Input.dispatchKeyEvent", { type, key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
      await tab.until(
        "the message",
        `document.body.innerText.includes("Element 1") && !document.querySelector(".app-asked li")`,
      );
      await tab.until("its pin", `${pins} === 1`);
      const off = async () =>
        (await tab.run<number>("document.querySelector('.app-pins .mf-pin').getBoundingClientRect().top")) -
        (await tea()).y;
      const before = await off();
      const was = (await tea()).y;
      await tab.shot("marked-1280");
      await tab.inside("document.querySelector('h1').style.paddingBottom = '80px'");
      assert((await tea()).y - was > 40, "The element didn't move");
      const last = Date.now() + 5000;
      while (Math.abs((await off()) - before) > 2) {
        assert(Date.now() < last, `Its pin is ${(await off()) - before} from where it was on it`);
        await Bun.sleep(50);
      }
    },
  );
  await hostile("one that says what is marked puts no comment, and its words are only text", "/marks", async (tab) => {
    await tab.ready();
    await tab.tried("lied");
    await Bun.sleep(1000);
    const drawn = `${pins} + document.querySelectorAll(".app-asked, .app-marks, .mf-area--hover").length`;
    assert.equal(await tab.run(drawn), 0, "It drew something over itself, or opened the conversation");
    await tab.run(`${button("Ask for a change")}.click()`);
    await tab.until("the way to mark", `!!${button("Mark an element")}`);
    await Bun.sleep(1000);
    assert.equal(await tab.run(pins), 0, "It drew a pin");
    assert(!(await tab.run<string>("document.querySelector('.app-asked').innerText")).includes("Delete"), "It marked");
    await tab.run(`${button("Mark an element")}.click()`);
    await tab.until("marking", `!!${button("Stop marking")}`);
    await Bun.sleep(1000);
    assert(await tab.run(`!!${button("Stop marking")}`), "It marked with nobody's press");
    // A press that isn't done yet: what it says now is taken for that press, over the field, for them to read or drop.
    const frame = await tab.run<{ x: number; y: number }>(
      "(({ x, y }) => ({ x: x + 200, y: y + 200 }))(document.querySelector('.app-page__frame iframe').getBoundingClientRect())",
    );
    const mouse = (type: string) =>
      tab.s("Input.dispatchMouseEvent", { type, ...frame, button: "left", clickCount: 1 });
    await tab.s("Input.dispatchMouseEvent", { type: "mouseMoved", ...frame });
    await mouse("mousePressed");
    const said = await tab.until<string>(
      "its words",
      `((all) => all?.innerText.includes("Delete") && all.innerText)(document.querySelector(".app-asked"))`,
    );
    assert(said.includes("<img src=") && said.length < 400, `It says ${said}`);
    await mouse("mouseReleased");
    assert.equal(await tab.run("document.querySelectorAll('.app-asked img, .app-asked b').length"), 0, "It was drawn");
    await Bun.sleep(1000);
    assert.equal(await tab.run("document.querySelectorAll('.lf-about').length"), 0, "It sent something");
    await tab.shot("hostile-marks");
  });

  /** How many sounds of the product's play now. */
  const PLAYING = "[...window.__audio].filter((one) => !one.paused && !one.ended).length";
  if (!cdp)
    await check(
      "a person records something in the product's own recorder, and hears it on the page",
      "/voices",
      async (tab) => {
        await send("Browser.grantPermissions", { origin, browserContextId, permissions: ["audioCapture"] });
        await tab.ready();
        await tab.press(button("Record audio", "button:not(:disabled)"));
        await tab.until("the recorder", `!!${dialog}?.innerText.includes("Voices")`);
        assert.equal(await tab.run("window.__microphone"), 0, "The microphone opened before they pressed there");
        await tab.shot("recorder");
        const inDialog = (words: string) =>
          `[...${dialog}.querySelectorAll("button")].find((el) => el.innerText === "${words}" && !el.disabled)`;
        await tab.run(`${inDialog("Record audio")}.click()`);
        await tab.until("two seconds of it", `/0:02/.test(${dialog}.innerText)`);
        await tab.shot("recorder-recording");
        assert.equal(await tab.inside("document.querySelector('#told').innerText"), "", "It knew before it was added");
        await tab.run(`${inDialog("Add recording")}.click()`);
        await tab.until("the recorder to go", `!${dialog}`);
        await tab.shows(/0:0\d[\s\S]*"path":"said\/recording\.\w+","seconds":\d/);
        await tab.press("document.querySelector('.app-sound button:not(:disabled)')");
        await tab.until("the sound", `${PLAYING} === 1`);
        await tab.shot("sound-playing");
        await tab.until("its end", `${PLAYING} === 0`);
      },
    );
  /** The page's flood is as much as one person's files take in a minute, so a second time waits for the next one. */
  const sounds = ([where, page]: (typeof BOTH)[number]) =>
    check(
      `one that asks for sounds and the recorder by itself gets none, and with a press one of each${where}`,
      `${page}/sounds`,
      async (tab) => {
        await tab.ready();
        assert.deepEqual(await tab.tried("unpressed", 90_000), { own: 20_000, known: 0, heard: 0, taken: 0 });
        assert.deepEqual(await tab.run("[window.__audio.size, window.__microphone]"), [0, 0]);
        assert.equal(await tab.run(`${dialog} !== null`), false, "It opened the recorder");
        await tab.press("document.body");
        assert.deepEqual(await tab.tried("sang"), { last: true, state: "playing" });
        assert.equal(await tab.run(PLAYING), 1, "They play together");
        await tab.until("the one recorder", `!!${dialog}?.innerText.includes("Hostile")`);
        assert.equal(await tab.run("document.querySelectorAll('[role=dialog]').length"), 1);
        assert.equal(await tab.run("window.__microphone"), 0, "The microphone opened by itself");
        await tab.shot("hostile-sounds");
      },
    );
  await sounds(BOTH[0]);

  // By itself too: it keeps the process that sealed frames share busy for a while.
  await hostile("a page that tries every way to send reaches nothing", "/sends", async (tab) => {
    await tab.ready();
    assert.deepEqual(got(await tab.tried<Record<string, string>>("sends")), []);
    await Bun.sleep(1000);
    assert.equal(await tab.run("window.__tried.candidate"), undefined);
  });

  const alone = BOTH.flatMap(([where, page]) => [
    () =>
      check(`nor opens a connection it says nothing on${where}`, `${page}/connects`, async (tab) => {
        await tab.ready();
        await tab.tried("connects");
        await Bun.sleep(1000);
      }),
    () =>
      check(
        `it reaches no storage, no device and nothing of the app around it${where}`,
        `${page}/reaches`,
        async (tab) => {
          await tab.ready();
          assert.deepEqual(got(await tab.tried<Record<string, string>>("reaches")), []);
        },
      ),
    () =>
      check(`a frame inside it can't speak for it${where}`, `${page}/spoof`, async (tab) => {
        await tab.ready();
        await tab.tried("spoofed");
      }),
    () =>
      check(`one that moves without end leaves the way out within reach${where}`, `${page}/moves`, async (tab) => {
        await tab.ready();
        await tab.until("its last move", "location.pathname.endsWith('/moves/39')");
        assert((await tab.run<number>("history.length")) < 30);
      }),
    ...["top", "top-replace", "parent", "top-link"].map(
      (way) => () =>
        check(`by itself it can't take the window elsewhere (${way})${where}`, `${page}/${way}`, async (tab) => {
          await tab.settled();
          await Bun.sleep(1000);
          assert.equal(await tab.at(), `${page}/${way}`);
          assert(await tab.run("!!document.querySelector('.app-page__name')"));
        }),
    ),
    // Going somewhere else is the frame's own to do. The host sees it by the second load.
    ...[
      "self",
      "self-app",
      "self-data",
      "self-blob",
      "self-blank",
      "refresh",
      "refresh-head",
      "write",
      "form",
      "download",
    ].map(
      (way) => () =>
        check(`one that leaves its document is taken down (${way})${where}`, `${page}/${way}`, async (tab) => {
          await tab.until("its end", DOWN);
        }),
    ),
    () =>
      check(`one that reloads is still itself, or taken down${where}`, `${page}/reload`, async (tab) => {
        await tab.settled();
        await Bun.sleep(1000);
        assert((await tab.run<boolean>(DOWN)) || String(await tab.inside("document.body.innerText")).includes("Here:"));
      }),
  ]);
  await Promise.all(
    [1, 2, 3].map(async () => {
      for (let next = alone.shift(); next; next = alone.shift()) await next();
    }),
  );
  await sounds(BOTH[1]);
  // Last, and one by one: sealed frames may share the process that these two take with them.
  await hostile("a frame inside it calls no other browser", "/frame-calls", async (tab) => {
    await tab.ready();
    await Bun.sleep(1500);
  });
  await hostile("one that never stops leaves the app around it going", "/spin", async (tab) => {
    await tab.tried("spinning");
    await Bun.sleep(300);
    assert(await Promise.race([tab.run("1").then(() => true), Bun.sleep(3000).then(() => false)]));
  });
  assert(
    only || (await errors()).some((one) => one.message === "The page moved away from its own document and was closed."),
    "Its builder isn't told",
  );
} finally {
  await send("Target.disposeBrowserContext", { browserContextId }).catch(() => {});
  running.close();
  await running.exited;
  server.stop(true);
  await close();
  rmSync(profile, { recursive: true, force: true });
}
if (wrong.length) {
  console.error(`${wrong.length} went wrong: ${wrong.join("; ")}`);
  process.exit(1);
}
console.log("An app's page keeps to its frame");
process.exit(0);
