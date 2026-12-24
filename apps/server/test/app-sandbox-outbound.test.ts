import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { connect, createServer, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type OutboundCall, serveOutbound } from "../app-sandbox/outbound";

// An app's way out to the server (ADR 0402 §6), spoken to as code that escaped the isolate could: byte by byte.
let dir = "";
let way: Server;
let server: ReturnType<typeof Bun.serve>;
let asked: string[] = [];
let broke: string[] = [];
const calls = new Map<string, OutboundCall>();

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "way-out-"));
  asked = [];
  broke = [];
  server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(req) {
      asked.push(`${req.method} ${new URL(req.url).pathname} ${(await req.text()).length}`);
      return new Response("from the server", { headers: { connection: "close" } });
    },
  });
  calls.set("good", { callback: new URL(server.url), sockets: 0, open: new Set() });
});
afterEach(async () => {
  way.close();
  calls.clear();
  await server.stop(true);
  rmSync(dir, { recursive: true, force: true });
});

const start = async (key: string | null) => {
  way = serveOutbound(
    join(dir, "out.sock"),
    key,
    (ticket) => calls.get(ticket),
    (cause) => broke.push(cause),
  );
  while (!way.listening) await Bun.sleep(1);
};
/** Writes `parts` one after another and gives the answer whole. */
const send = (...parts: string[]) =>
  new Promise<string>((done, fail) => {
    let got = "";
    const socket = connect(join(dir, "out.sock"), async () => {
      for (const part of parts) {
        socket.write(part);
        await Bun.sleep(5);
      }
    });
    socket.on("data", (chunk) => {
      got += chunk;
    });
    socket.on("end", () => done(got));
    socket.on("error", fail);
  });
const head = (...headers: string[]) => `GET / HTTP/1.1\r\nhost: x\r\n${headers.map((h) => `${h}\r\n`).join("")}\r\n`;

test("a request with its call's ticket is copied whole, however it is cut up on the way", async () => {
  await start(null);
  const body = "b".repeat(300_000);
  const got = await send(
    "POST /page HTTP/1.1\r\nho",
    `st: x\r\nX-Agentes-Ticket: good\r\ncontent-length: ${body.length}\r\n\r`,
    `\n${body}`,
  );
  expect(got).toStartWith("HTTP/1.1 200");
  expect(got).toEndWith("from the server");
  expect(asked).toEqual(["POST /page 300000"]);
});

test("no ticket, one of no call here, or two of them: refused, and the server hears nothing", async () => {
  await start(null);
  for (const headers of [[], ["x-agentes-ticket: other"], ["x-agentes-ticket: good", "x-agentes-ticket: other"]])
    expect(await send(head(...headers))).toStartWith("HTTP/1.1 403");
  expect(asked).toEqual([]);
});

test("an app can't ask for its program, which is the supervisor's to ask for", async () => {
  await start(null);
  expect(await send(head("x-agentes-ticket: good", "X-Agentes-Program: 1"))).toStartWith("HTTP/1.1 403");
  expect(asked).toEqual([]);
});

test("where apps hold keys, a good ticket without this app's key is refused", async () => {
  await start("the-key");
  const ticket = "x-agentes-ticket: good";
  expect(await send(head(ticket))).toStartWith("HTTP/1.1 403");
  expect(await send(head(ticket, "x-agentes-key: another"))).toStartWith("HTTP/1.1 403");
  expect(asked).toEqual([]);
  expect(await send(head(ticket, "x-agentes-key: the-key"))).toStartWith("HTTP/1.1 200");
});

test("headers without an end are given up, not kept in memory", async () => {
  await start(null);
  expect(await send(`GET / HTTP/1.1\r\nx: ${"a".repeat(300_000)}`)).toStartWith("HTTP/1.1 403");
});

test("a server that went away is told as unreachable, which may be tried again, and the log hears why", async () => {
  await start(null);
  await server.stop(true);
  expect(await send(head("x-agentes-ticket: good"))).toContain(
    `"code":"unreachable","reason":"server","retryable":true`,
  );
  expect(broke).toEqual(["server: ECONNREFUSED"]);
});

/** The ports of this computer that a closed connection to the server keeps for another minute. */
const portsKept = () => {
  const to = `:${(server.port as number).toString(16).toUpperCase().padStart(4, "0")}`;
  return readFileSync("/proc/net/tcp", "utf8")
    .split("\n")
    .map((line) => line.trim().split(/\s+/))
    .filter(([, , remote, state]) => remote?.endsWith(to) && state === "06").length;
};

test.skipIf(process.platform !== "linux")(
  "an app's requests use up no port, whether the app or its call was done with them before the server was",
  async () => {
    await start(null);
    // It leaves its connections open, as every server does for the moment between its answer and its goodbye.
    await server.stop(true);
    server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("from the server") });
    const call = { callback: new URL(server.url), sockets: 0, open: new Set() } satisfies OutboundCall;
    calls.set("good", call);
    const answered = () =>
      new Promise<Socket>((done, fail) => {
        const socket = connect(join(dir, "out.sock"), () => socket.write(head("x-agentes-ticket: good")));
        socket.on("data", () => done(socket));
        socket.on("error", fail);
      });
    for (let i = 0; i < 20; i++) (await answered()).destroy();
    await Promise.all(Array.from({ length: 20 }, answered));
    for (const cut of call.open) cut();
    for (let i = 0; i < 100 && server.pendingRequests + call.open.size > 0; i++) await Bun.sleep(5);
    await Bun.sleep(50);
    expect(call.open.size).toBe(0);
    expect(portsKept()).toBe(0);
  },
);

/** What takes the sockets of the call `good`, on a port of its own, each handed over as it is joined. */
async function socketsOf(take: (socket: Socket) => void) {
  const theirs = createServer({ allowHalfOpen: true }, (socket) => {
    socket.on("error", () => {});
    take(socket);
  }).listen(0, "127.0.0.1");
  while (!theirs.listening) await Bun.sleep(1);
  const { port } = theirs.address() as { port: number };
  const call: OutboundCall = { callback: new URL(server.url), sockets: port, open: new Set() };
  calls.set("good", call);
  return { call, stop: () => theirs.close() };
}
const OPENING = head("x-agentes-ticket: good", "upgrade: websocket");

test("a WebSocket goes to the port of its own, and its goodbye reaches a server that is slow to read it", async () => {
  await start(null);
  const heard = Promise.withResolvers<string>();
  const { stop } = await socketsOf((socket) => {
    let got = "";
    socket.pause();
    setTimeout(() => socket.resume(), 200);
    socket.on("data", (chunk) => {
      got += chunk;
      if (got.endsWith("goodbye")) heard.resolve(got);
    });
  });
  const app = connect(join(dir, "out.sock"), async () => {
    app.write(OPENING);
    await Bun.sleep(50);
    app.end("goodbye");
  });
  expect(await heard.promise).toEndWith("goodbye");
  expect(asked).toEqual([]);
  stop();
});

test("the server's last words reach an app that is slow to read them, and both sides are let go of", async () => {
  await start(null);
  const words = "w".repeat(5_000_000);
  const { call, stop } = await socketsOf((socket) => socket.end(words));
  let got = 0;
  const over = Promise.withResolvers<void>();
  const app = connect(join(dir, "out.sock"), () => app.write(OPENING));
  app.on("data", (chunk) => {
    got += chunk.byteLength;
    app.pause();
    setTimeout(() => app.resume(), 1);
  });
  app.on("end", over.resolve);
  await over.promise;
  expect(got).toBe(words.length);
  for (let i = 0; i < 100 && call.open.size > 0; i++) await Bun.sleep(5);
  expect(call.open.size).toBe(0);
  stop();
});

test("a socket is cut with its call, and dialled for one that ended it is told so", async () => {
  await start(null);
  const cut = Promise.withResolvers<void>();
  const { call, stop } = await socketsOf((socket) => {
    socket.resume();
    socket.on("close", () => cut.resolve());
  });
  const app = connect(join(dir, "out.sock"), () => app.write(OPENING));
  app.on("error", () => {});
  while (call.open.size === 0) await Bun.sleep(1);
  await Bun.sleep(20);
  for (const end of call.open) end();
  await cut.promise;
  expect(call.open.size).toBe(0);
  calls.clear();
  expect(await send(OPENING)).toContain(`{"code":"stopping","retryable":false}`);
  stop();
});
