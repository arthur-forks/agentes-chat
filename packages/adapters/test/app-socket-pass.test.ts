/** What a WebSocket has on its way through a `Pass`, counted by what its frames take (ADR 0408 §12). */
import { afterEach, expect, test } from "bun:test";
import { connect, type Socket } from "node:net";
import { AppSocketAnswer, type AppSocketHeard, type SocketEnd } from "../src/app-sandbox/socket";
import { listenForSockets } from "../src/app-sandbox/socket-listener";

let listener: ReturnType<typeof listenForSockets>;
let raw: Socket | undefined;
afterEach(async () => {
  raw?.destroy();
  await listener.close();
});

const OPENING = [
  "GET /socket HTTP/1.1",
  ...["host: x", "upgrade: websocket", "connection: upgrade", "sec-websocket-version: 13"],
  "sec-websocket-key: SmjrjCe3723eWe5CrmXtvA==\r\n\r\n",
].join("\r\n");
/** A frame of a client's, masked with nothing. */
const frame = (opcode: number, body: Uint8Array) =>
  Buffer.concat([Buffer.from([0x80 | opcode, 0x80 | body.byteLength, 0, 0, 0, 0]), body]);

async function opened(heard: Partial<AppSocketHeard> = {}) {
  const joined = Promise.withResolvers<SocketEnd>();
  const answer = new AppSocketAnswer(
    null,
    (app) => {
      joined.resolve(app);
      return { message() {}, closed() {}, over() {}, ...heard };
    },
    () => {},
  );
  listener = listenForSockets({ hostname: "127.0.0.1", port: 0, open: async () => ({ answer, until() {} }) });
  const app = connect(await listener.port, "127.0.0.1");
  raw = app;
  app.on("error", () => {});
  app.write(OPENING);
  return { app, end: await joined.promise };
}
async function until(is: () => boolean) {
  for (let i = 0; i < 500 && !is(); i++) await Bun.sleep(10);
  expect(is()).toBe(true);
}

test("what a side that takes nothing hasn't taken is counted, wherever on the way it is", async () => {
  const { app, end } = await opened();
  app.pause();
  const piece = new Uint8Array(2 ** 20);
  for (let i = 0; i < 80; i++) {
    end.send(piece);
    if (i % 8 === 0) await Bun.sleep(5);
  }
  await Bun.sleep(300);
  // The system holds some of it past us, on its way to the app: 36 MiB at the most.
  expect(end.waiting).toBeGreaterThan(43 * 2 ** 20);
  app.resume();
  await until(() => end.waiting === 0);
});

test("pings, which are answered on the way, leave nothing counted", async () => {
  const heard: unknown[] = [];
  const { app, end } = await opened({ message: (message) => heard.push(message) });
  app.resume();
  for (let i = 0; i < 2000; i++) app.write(frame(9, new Uint8Array(100)));
  app.write(frame(1, Buffer.from("over")));
  await until(() => heard.length === 1);
  await until(() => end.waiting === 0);
  // One more message counts to the byte, or something of the pings is left over.
  app.pause();
  const large = new Uint8Array(60 * 2 ** 20);
  end.send(large);
  await Bun.sleep(300);
  expect(end.waiting).toBeGreaterThan(23 * 2 ** 20);
  expect(end.unfinished).toBe(0);
  app.write(frame(9, new Uint8Array(50)));
  app.write(Buffer.from([0x82, 0xfe, 0x10, 0x00, 0, 0, 0, 0, ...new Uint8Array(1000)]));
  await until(() => end.unfinished === 1008);
});
