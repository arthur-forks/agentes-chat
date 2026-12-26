/**
 * The App kit as this server hands it out (ADR 0410 §10): the files the web app's build left in `WEB_DIR`, each named by
 * its hash. A host writes them into the document of an app's page, so what it asks for here it keeps.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { KitFiles, KitList, KitOfMajor } from "@agenteschat/app-kit-runtime/files";
import { PAGE_CSP, PAGE_SANDBOX } from "@agenteschat/client/lib/isolated-page";
import { APP_PAGE_FRAME } from "@agenteschat/client/lib/page-text";
import type { OpenAPIHono } from "@hono/zod-openapi";
import { serveStatic } from "hono/bun";
import { apiError } from "./http/errors";

export const KIT_PATH = "/api/app-kit";
const FRAME_PATH = "/app-kit/frame";
const FOREVER = "public, max-age=31536000, immutable";

export interface AppKit {
  list(): Promise<KitList>;
  /** A file's text where it is only in memory: one of a build on disk is served from there. */
  text(file: string): Promise<string | undefined>;
  /** The web app's build that holds the files, or null while they are only in memory. */
  webDir: string | null;
}

/** The kit in `webDir`. Where no build left one (development, tests) it is built here, the first time it is asked for. */
export function createAppKit(webDir: string | undefined): AppKit {
  const folder = webDir ? join(webDir, "app-kit") : null;
  if (folder && existsSync(join(folder, "kit.json"))) {
    const list = JSON.parse(readFileSync(join(folder, "kit.json"), "utf8")) as KitList;
    return { list: async () => list, text: async () => undefined, webDir: webDir ?? null };
  }
  let built: Promise<KitFiles<KitList>> | undefined;
  const build = () => {
    built ??= (async () => {
      // By names no bundler follows: what builds the kit is no part of a server that ships.
      const [scripts, files, frozen] = ["build", "files", "frozen"].map(
        (name) => `@agenteschat/app-kit-runtime/${name}`,
      );
      const { buildKit } = (await import(scripts as string)) as typeof import("@agenteschat/app-kit-runtime/build");
      const { kitFiles } = (await import(files as string)) as typeof import("@agenteschat/app-kit-runtime/files");
      const { kitBefore } = (await import(frozen as string)) as typeof import("@agenteschat/app-kit-runtime/frozen");
      return kitFiles(await buildKit(), kitBefore());
    })();
    built.catch(() => {
      built = undefined;
    });
    return built;
  };
  return {
    list: async () => (await build()).list,
    text: async (file) => (await build()).files.get(file),
    webDir: null,
  };
}

/** The files of the major a page was built with. Undefined: this server serves it no more (ADR 0410 §9). */
export const ofMajor = (list: KitList, major: number): KitOfMajor | undefined =>
  [list, list.before].find((one) => one?.major === major);

/**
 * Where a host fetches the kit of a page: the core's files, then those of the pieces it takes, in that order. `marks`: and
 * what lets the person mark an element of it (ADR 0412 §12).
 */
export function kitOf({ major, parts }: KitOfMajor, pieces: readonly string[], marks = false) {
  const files = ["core", ...pieces, ...(marks ? ["marks"] : [])].flatMap((name) => parts[name] ?? []);
  return {
    major,
    marks,
    frame: `/api${FRAME_PATH}`,
    scripts: files.map(({ script }) => `${KIT_PATH}/${script}`),
    styles: files.map(({ styles }) => `${KIT_PATH}/${styles}`),
  };
}

/**
 * The empty document a browser draws an app's page in, sealed by its own answer. A policy inside a page leaves ways out in
 * Chrome that only the answer can close (ADR 0410 §1): `Connection-Allowlist` with nobody on it lets no connection of the
 * document's through, nor of one it goes to. `Permissions-Policy`: it takes the focus only after a press in it, where a
 * browser knows the word (§3).
 */
const FRAME_HEADERS = {
  "connection-allowlist": "()",
  "permissions-policy": "focus-without-user-activation=()",
  "content-security-policy": `${PAGE_CSP}; sandbox ${PAGE_SANDBOX}; frame-ancestors 'self'`,
  "x-frame-options": "SAMEORIGIN",
  "referrer-policy": "no-referrer",
  "cache-control": "no-cache",
};

/** `GET /api/app-kit/frame` and `GET /api/app-kit/<file>`: public like the web app's own files, for they hold nobody's data. */
export function registerAppKit(api: OpenAPIHono, kit: AppKit): void {
  const { webDir } = kit;
  api.get(FRAME_PATH, (c) => c.html(APP_PAGE_FRAME, 200, FRAME_HEADERS));
  // Compressed by the web app's build, beside each file.
  const onDisk = webDir
    ? serveStatic({ root: webDir, precompressed: true, rewriteRequestPath: (path) => path.replace("/api", "") })
    : null;
  api.get("/app-kit/:file{[a-z]+\\.[0-9a-f]{16}\\.(?:js|css)}", async (c) => {
    const file = c.req.param("file");
    const text = onDisk ? undefined : await kit.text(file);
    const found = text === undefined ? await onDisk?.(c, async () => {}) : new Response(text);
    // One of another build's: the page is opened again and told of this one's.
    if (!found) return apiError(c, 404, "not_found", "No such file of the App kit");
    found.headers.set("cache-control", FOREVER);
    found.headers.set("content-type", `${file.endsWith(".js") ? "text/javascript" : "text/css"}; charset=utf-8`);
    found.headers.set("x-content-type-options", "nosniff");
    return found;
  });
}
