/**
 * Stand-in sites for a Visit's Chrome (ADR 0411): `https://*.example.com` and every other name lead here, over a
 * certificate made as the test runs, and so does plain HTTP, where every request that arrives is written down.
 */
import { X509Certificate } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:https";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { createServer as createTlsServer } from "node:tls";
import { hasOpenssl, makeCertificate } from "../../../../packages/engine/test/certificate-files";
import { launchChrome, type OwnChrome } from "../../runner/browser";
import { canKeepCertificates } from "../../runner/visit-certificates";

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
/** With the programs too that put a certificate where Chrome reads it: `scripts/visit-certificates-test.sh` asks for them. */
export const canShowCertificates = canVisit && canKeepCertificates();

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

/** Where everything a Chrome of these tests asks for goes: ports of this computer. */
export interface SitePorts {
  secure: number;
  open: number;
  big?: number;
  signed?: number;
}
/**
 * A real Chrome with the runner's own command line, whose names all lead there. `withoutProxy`: past the second wall, so
 * that the first one holds alone.
 */
export const chromeTo =
  ({ secure, open, big, signed }: SitePorts, { withoutProxy = false } = {}) =>
  (exe: string, args: string[], profile: string, env?: Record<string, string>): Promise<OwnChrome> => {
    const its = withoutProxy ? args.filter((arg) => !arg.startsWith("--proxy-")) : args;
    // Its own come first: what they turn away leads nowhere.
    const RULES = "--host-resolver-rules=";
    const own = its.filter((arg) => arg.startsWith(RULES)).map((arg) => arg.slice(RULES.length));
    const to = (names: string, port: number | undefined) => (port ? [`MAP ${names} 127.0.0.1:${port}`] : []);
    const rules = [
      ...own,
      ...to("big.example.com:443", big),
      ...[443, 8443].flatMap((port) => to(`*.example.org:${port}`, signed)),
      ...[...to("*:443", secure), ...to("*:80", open)],
    ];
    const sandbox = process.env.CI ? ["--no-sandbox"] : [];
    return launchChrome(
      exe,
      [...its.filter((arg) => !arg.startsWith(RULES)), ...sandbox, "--ignore-certificate-errors", `${RULES}${rules}`],
      profile,
      env,
    );
  };

export type Page = (request: Request) => Response | Promise<Response>;

/**
 * Services at `*.example.org` that ask whoever calls for a certificate, and show nothing to one that has none. Each page says
 * whose it was, and of `/orders` the names of what was sent there. `port` 443 and 8443 lead to the same one. `answer`: what
 * they say in place of that, to whom.
 */
export function serveCertificateSites(answer?: (request: Request, subject: string | null) => Promise<Response>) {
  const { key, certificate } = makeCertificate({ name: "/CN=example.org" });
  /** Who came, as `host subject`, with the port where the address has one. */
  const came: string[] = [];
  const server = createTlsServer(
    {
      key,
      cert: certificate,
      requestCert: true,
      rejectUnauthorized: false,
    },
    (socket) => {
      socket.on("error", () => {});
      socket.on("data", (piece) => {
        const said = piece.toString("latin1");
        if (!/^(GET|POST) /.test(said) || said.startsWith("GET /favicon")) return void socket.end();
        const host = /^host: (.*?)\r?$/im.exec(said)?.[1];
        const peer = socket.getPeerCertificate();
        const subject = peer?.raw ? new X509Certificate(peer.raw).subject : null;
        const name =
          subject === null ? "nobody" : (/^CN=(.*)$/m.exec(subject)?.[1] ?? "somebody").replace(/\\(.)/g, "$1");
        came.push(`${host} ${name}`);
        if (answer) {
          const [line = "", ...lines] = said.split("\r\n");
          const cookie =
            lines
              .find((one) => /^cookie:/i.test(one))
              ?.slice("cookie:".length)
              .trim() ?? "";
          const request = new Request(`https://${host}${line.split(" ")[1]}`, { headers: { cookie } });
          void answer(request, subject && name).then(async (said) => {
            const body = Buffer.from(await said.arrayBuffer());
            const headers = [...said.headers].map(([key, value]) => `${key}: ${value}`);
            const head = [
              `HTTP/1.1 ${said.status} OK`,
              ...headers,
              "connection: close",
              `content-length: ${body.length}`,
            ];
            socket.end(Buffer.concat([Buffer.from(`${head.join("\r\n")}\r\n\r\n`), body]));
          });
          return;
        }
        const page = `<!doctype html><meta charset=utf-8><title>t</title><h1 id="notices">${Bun.escapeHTML(name)}</h1><input id="pass" type="password"><a href="/">Again</a>`;
        const head = [
          "HTTP/1.1 200 OK",
          "content-type: text/html",
          "connection: close",
          "set-cookie: signed=in; Max-Age=86400",
        ];
        socket.end(`${head.join("\r\n")}\r\ncontent-length: ${Buffer.byteLength(page)}\r\n\r\n${page}`);
      });
    },
  );
  server.listen(0, "127.0.0.1");
  return {
    came,
    port: () => (server.address() as AddressInfo).port,
    stop: async () => void server.close(),
  };
}

export function serveSites(
  /** By their paths, or what answers for all of them. */
  pages: Record<string, Page> | Page,
  large?: ReturnType<typeof serveLarge>,
  signed?: ReturnType<typeof serveCertificateSites>,
) {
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
      return (
        (typeof pages === "function" ? pages : pages[pathname])?.(request) ?? new Response("none", { status: 404 })
      );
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
  const ports = (): SitePorts => ({
    ...{ secure: secure.port as number, open: open.port as number },
    ...{ big: large?.port(), signed: signed?.port() },
  });
  return {
    plain,
    others,
    /** Of those, what a page asked for: Chrome asks sites of its own for things too, whenever it likes. */
    elsewhere: () => others.filter((one) => /^[^/]*example\.(com|org|net)\//.test(one)),
    ports,
    startChrome: (over?: { withoutProxy?: boolean }) => chromeTo(ports(), over),
    stop: () => Promise.all([secure.stop(true), open.stop(true)]),
  };
}
