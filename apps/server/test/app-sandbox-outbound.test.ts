import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { connect, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serveOutbound } from "../app-sandbox/outbound";

// An app's way out to the server (ADR 0402 §6), spoken to as code that escaped the isolate could: byte by byte.
let dir = "";
let way: Server;
let server: ReturnType<typeof Bun.serve>;
let asked: string[] = [];
let broke: string[] = [];
const calls = new Map<string, { callback: URL; open: Set<Socket> }>();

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
  calls.set("good", { callback: new URL(server.url), open: new Set() });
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
