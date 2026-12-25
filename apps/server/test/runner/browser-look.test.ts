/**
 * A look at a page of the server's (ADR 0412 §11), in a real Chrome: it is somebody's page with nobody signed in, it
 * reaches that server alone, no port opens to it, and nothing of it is left.
 */
import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync } from "node:fs";
import path from "node:path";
import { type PageLookRequest, pageLookProblem, readPageLook } from "@agenteschat/adapters/page-look";
import { BrowserManager, chromeLaunchArgs } from "../../runner/browser";
import { lookAtPage } from "../../runner/browser-look";
import { removeDirs, tempDir } from "./helpers";
import { CHROME, html } from "./visit-sites";

setDefaultTimeout(60_000);
const dirs: string[] = [];
/** What was asked of each server, and with which cookies. */
const asked: string[] = [];
const elsewhere: string[] = [];
const other = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: (request) => {
    elsewhere.push(new URL(request.url).pathname);
    return new Response("no", { headers: { "access-control-allow-origin": "*" } });
  },
});
// By another name, as an outside service has.
const out = `http://localhost:${other.port}`;
/** Goes for the outside each way a page has, then says it is drawn. */
const TRIES = `for (const go of [() => fetch("${out}/fetch"), () => navigator.sendBeacon("${out}/beacon"),
    () => { new Image().src = "${out}/image"; }, () => { new WebSocket("${out.replace("http", "ws")}/socket"); },
    () => { new Worker(URL.createObjectURL(new Blob(['fetch("${out}/worker").catch(() => {})']))); },
    () => { const link = document.createElement("link"); link.rel = "stylesheet"; link.href = "${out}/style"; document.head.append(link); },
    () => { location.href = "${out}/left"; }]) try { Promise.resolve(go()).catch(() => {}); } catch {}`;
const inside = (body: string) => `<iframe sandbox="allow-scripts" srcdoc="${body.replaceAll('"', "&quot;")}"></iframe>`;
const stands = (word: string, ms = 0) =>
  `<script>setTimeout(() => { document.documentElement.dataset.look = "${word}" }, ${ms})</script>`;
const PAGES: Record<string, () => Response> = {
  "/page": () =>
    html(`<h1>Around</h1><p id="size"></p>${inside("<p>Inside the frame</p>")}
      <script>size.textContent = [innerWidth, innerHeight, matchMedia("(prefers-color-scheme: dark)").matches,
        document.cookie || "nobody", localStorage.length, document.visibilityState].join(" ")</script>${stands("drawn", 200)}`),
  "/tries": () => html(`<p>Tried</p>${inside(`<p>In here</p><script>${TRIES}</script>`)}${stands("drawn", 1500)}`),
  "/fails": () => html(`<p>It broke</p>${stands("failed")}`),
};
const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: (request) => {
    const { pathname } = new URL(request.url);
    asked.push(`${pathname} ${request.headers.get("cookie") ?? "nobody"}`);
    return PAGES[pathname]?.() ?? new Response(null, { status: 404 });
  },
});
let profile: string;
const look = (page: string, over: Partial<PageLookRequest> = {}) => {
  profile = path.join(tempDir(), "look");
  dirs.push(path.dirname(profile));
  const args = [
    ...chromeLaunchArgs(null, profile, process.platform, null),
    ...(process.env.CI ? ["--no-sandbox"] : []),
  ];
  const request = { url: `http://127.0.0.1:${server.port}${page}`, width: 1280, height: 800, dark: false, ...over };
  return lookAtPage({ exe: CHROME as string, args, profile, request });
};

describe.skipIf(CHROME === null)("in a real Chrome", () => {
  afterAll(async () => {
    await Promise.all([server.stop(true), other.stop(true)]);
    removeDirs(dirs);
  });

  test("a page is drawn with nobody signed in, at the size and in the theme asked for, with the words of its frame", async () => {
    const { look: shown, state } = await look("/page", { width: 390, height: 844, dark: true });
    expect(state).toBe("drawn");
    expect(shown.text).toBe("Around\n\n390 844 true nobody 0 visible\nInside the frame");
    const { picture } = readPageLook(shown) ?? {};
    const { width, height } = await new Bun.Image(Buffer.from(String(picture), "base64")).metadata();
    expect([width, height]).toEqual([390, 844]);
    // Nothing of it is left there.
    expect(existsSync(profile)).toBe(false);
  });
  test("whatever the page tries, nothing but the server is reached", async () => {
    const { look: shown } = await look("/tries");
    expect(shown.text).toStartWith("Tried");
    expect(elsewhere).toEqual([]);
    expect(asked.filter((one) => !one.endsWith("nobody"))).toEqual([]);
  });
  test("an agent looks at one page at a time, and what a look left as the computer went off is gone", async () => {
    const home = tempDir();
    dirs.push(home);
    const manager = new BrowserManager({
      ...{ home, userHome: home, log: () => {}, send: () => true, secret: async () => null },
      ...{ chrome: () => CHROME, chromeVersion: () => null, lookArgs: process.env.CI ? ["--no-sandbox"] : [] },
    });
    const left = path.join(home, ".agentes/browser/look/Default/Left");
    await Bun.write(left, "somebody's");
    const request = { url: `http://127.0.0.1:${server.port}/page`, width: 1280, height: 800, dark: false };
    const agent = { id: "0199a000-0000-7000-8000-0000000000a1", handle: "nora" } as Parameters<typeof manager.look>[0];
    const first = manager.look(agent, home, request);
    await expect(manager.look(agent, home, request)).rejects.toThrow("already");
    expect((await first).state).toBe("drawn");
    expect(existsSync(path.dirname(path.dirname(left)))).toBe(false);
    expect((await manager.look(agent, home, request)).state).toBe("drawn");
  });
  test("one that broke says so, and one that isn't there is told", async () => {
    expect((await look("/fails")).state).toBe("failed");
    await expect(look("/x", { url: "http://127.0.0.1:1/x" })).rejects.toThrow("couldn't open the page");
  });
});

test("only a page of a server's, at the sizes there are, is asked for", () => {
  const good = { url: "https://chat.example.com/app-look.html#a", width: 1280, height: 800, dark: false };
  expect(pageLookProblem(good)).toBeNull();
  for (const bad of [
    { url: "file:///etc/passwd" },
    { url: "https://ana:secret@chat.example.com/" },
    { url: "javascript:1" },
    { width: 20_000 },
    { height: 0 },
    { dark: "yes" },
  ])
    expect(pageLookProblem({ ...good, ...bad })).toBeString();
});
