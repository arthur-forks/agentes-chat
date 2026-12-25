/**
 * Stand-in sites for a Visit's Chrome (ADR 0411): `https://*.example.com` and every other name lead here, over a
 * certificate made as the test runs, and so does plain HTTP, where every request that arrives is written down.
 */
import { once } from "node:events";
import { createServer } from "node:https";
import type { AddressInfo } from "node:net";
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

/**
 * `https://big.example.com/<bytes>`: a file of so many zeros, `/told/<bytes>` one that says so first, which `Bun.serve`
 * says of no stream. At 200 MB a second, and no faster than it is taken.
 */
export function serveLarge() {
  const { key, certificate } = makeCertificate({ name: "/CN=big.example.com" });
  /** Of the last one. */
  let sent = 0;
  const server = createServer({ key, cert: certificate }, async ({ url = "" }, to) => {
    const size = Number(url.split("/").at(-1));
    to.writeHead(200, {
      ...{ "content-type": "application/octet-stream", "content-disposition": "attachment; filename=big.bin" },
      ...(url.startsWith("/told/") ? { "content-length": size } : {}),
    });
    sent = 0;
    const closed = once(to, "close");
    const piece = new Uint8Array(1 << 20);
    while (sent < size && !to.destroyed) {
      const its = piece.subarray(0, size - sent);
      const isTaken = to.write(its);
      sent += its.byteLength;
      if (!isTaken) await Promise.race([new Promise((go) => to.once("drain", go)), closed]);
      await Bun.sleep(5);
    }
    to.end();
  });
  server.listen(0, "127.0.0.1");
  return {
    port: () => (server.address() as AddressInfo).port,
    sent: () => sent,
    async stop() {
      server.closeAllConnections();
      server.close();
    },
  };
}

export type Page = (request: Request) => Response | Promise<Response>;

export function serveSites(pages: Record<string, Page>, large?: ReturnType<typeof serveLarge>) {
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
      const big = large ? [`MAP big.example.com:443 127.0.0.1:${large.port()}`] : [];
      const rules = [...own, ...big, `MAP *:443 127.0.0.1:${secure.port}`, `MAP *:80 127.0.0.1:${open.port}`];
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
    /** Of those, what a page asked for: Chrome asks sites of its own for things too, whenever it likes. */
    elsewhere: () => others.filter((one) => /^[^/]*example\.(com|org|net)\//.test(one)),
    startChrome,
    stop: () => Promise.all([secure.stop(true), open.stop(true)]),
  };
}
