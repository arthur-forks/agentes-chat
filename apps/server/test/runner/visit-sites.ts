/**
 * Stand-in sites for a Visit's Chrome (ADR 0411): `https://*.example.com` and every other name lead here, over a
 * certificate made as the test runs, and so does plain HTTP, where every request that arrives is written down.
 */
import { join } from "node:path";
import { hasOpenssl, makeCertificate } from "../../../../packages/engine/test/certificate-files";
import { launchChrome, type OwnChrome } from "../../runner/browser";

/** CI's Google Chrome, or the Chromium that Playwright keeps. */
function findChrome(): string | null {
  const folder = join(process.env.HOME ?? "", ".cache/ms-playwright");
  const kept = () => {
    try {
      const all = [...new Bun.Glob("chromium-*/chrome-*/chrome").scanSync({ cwd: folder })];
      return all
        .sort()
        .reverse()
        .slice(0, 1)
        .map((file) => join(folder, file));
    } catch {
      return [];
    }
  };
  const known = [process.env.CHROME_BIN, Bun.which("google-chrome"), Bun.which("google-chrome-stable"), ...kept()];
  return known.find((file) => file && Bun.file(file).size > 0) ?? null;
}
export const CHROME = findChrome();
export const canVisit = CHROME !== null && hasOpenssl;

export const html = (body: string, headers: Record<string, string> = {}) =>
  new Response(`<!doctype html><title>t</title>${body}`, {
    headers: { "content-type": "text/html; charset=utf-8", ...headers },
  });

export type Page = (request: Request) => Response | Promise<Response>;

export function serveSites(pages: Record<string, Page>) {
  const { key, certificate } = makeCertificate({ name: "/CN=example.com" });
  /** What went out over plain HTTP, and what asked a host other than `shop.example.com`. */
  const plain: string[] = [];
  const others: string[] = [];
  const secure = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    tls: { key, cert: certificate },
    fetch(request) {
      const { pathname } = new URL(request.url);
      const host = request.headers.get("host") ?? "";
      if (host !== "shop.example.com") others.push(`${host}${pathname}`);
      return pages[pathname]?.(request) ?? new Response("none", { status: 404 });
    },
  });
  const open = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(request) {
      plain.push(`${request.headers.get("host")}${new URL(request.url).pathname}`);
      return html("<h1>plain</h1>");
    },
  });
  /**
   * A real Chrome with the runner's own command line, whose names all lead here. `withoutProxy`: past the second wall, so
   * that the first one holds alone.
   */
  const startChrome =
    ({ withoutProxy = false } = {}) =>
    (exe: string, args: string[], profile: string): Promise<OwnChrome> => {
      const its = withoutProxy ? args.filter((arg) => !arg.startsWith("--proxy-")) : args;
      // Its own come first: what they turn away leads nowhere.
      const RULES = "--host-resolver-rules=";
      const own = its.filter((arg) => arg.startsWith(RULES)).map((arg) => arg.slice(RULES.length));
      const rules = [...own, `MAP *:443 127.0.0.1:${secure.port}`, `MAP *:80 127.0.0.1:${open.port}`];
      const sandbox = process.env.CI ? ["--no-sandbox"] : [];
      return launchChrome(
        exe,
        [...its.filter((arg) => !arg.startsWith(RULES)), ...sandbox, "--ignore-certificate-errors", `${RULES}${rules}`],
        profile,
      );
    };
  return {
    plain,
    others,
    startChrome,
    stop: () => Promise.all([secure.stop(true), open.stop(true)]),
  };
}
