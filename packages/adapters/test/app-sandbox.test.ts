import { afterEach, expect, test } from "bun:test";
import { type AddressInfo, connect, createServer } from "node:net";
import {
  APP_CALL_MS,
  APP_LOG_BYTES,
  APP_STEP_MAX_MS,
  type AppAnswer,
  type AppCall,
  AppRefusal,
  type AppSandbox,
  AppSocketAnswer,
  type AppSocketOver,
  createAppSandbox,
  type SocketEnd,
} from "../src/app-sandbox";
import {
  type CallMessage,
  PROGRAM_HEADER,
  REPLY_HEADER,
  type ReplyFrom,
  STOP_HEADER,
  TICKET_HEADER,
} from "../src/app-sandbox/protocol";
import { toolCall } from "./app-sandbox-contract";

// The server's side alone, against a stand-in for the service. The two together: apps/server/test/app-sandbox.
const open: { stop(): unknown }[] = [];
afterEach(async () => {
  for (const one of open.splice(0)) await one.stop();
});

function pair(answer: (message: CallMessage) => Response | Promise<Response>) {
  const service = Bun.serve({ port: 0, fetch: async (req) => answer((await req.json()) as CallMessage) });
  const sandbox = createAppSandbox({ url: `http://127.0.0.1:${service.port}`, hostname: "127.0.0.1" });
  open.push({ stop: () => service.stop(true) }, { stop: () => sandbox.close() });
  return sandbox;
}
const says = (from: ReplyFrom, body = "") => new Response(body, { headers: { [REPLY_HEADER]: from } });
const ok = (value: unknown) => says("process", JSON.stringify({ ok: true, value, logs: [] }));

const UPGRADE = [
  "connection: upgrade",
  "upgrade: websocket",
  "sec-websocket-version: 13",
  `sec-websocket-key: ${Buffer.alloc(16).toString("base64")}`,
  "\r\n",
].join("\r\n");
/** Sends `text` to the listener the code's requests come back to, and gives all it answers until it closes. */
const raw = (message: CallMessage, text: string, port = Number(message.callback.slice(1))) =>
  new Promise<string>((done, fail) => {
    let got = "";
    const socket = connect(port, "127.0.0.1", () => socket.write(text));
    socket.on("data", (chunk) => {
      got += chunk;
    });
    socket.on("end", () => done(got));
    socket.on("error", fail);
    setTimeout(() => fail(new Error(`left open after: ${got}`)), 3000).unref();
  });
const request = (ticket: string, path: string) =>
  `GET ${path} HTTP/1.1\r\nhost: x\r\nx-agentes-ticket: ${ticket}\r\n\r\n`;

/** The server's side, for whatever listens at `port`, and why its calls got no answer. */
function callsTo(port: number) {
  const causes: string[] = [];
  const url = `http://127.0.0.1:${port}`;
  const sandbox = createAppSandbox({ url, hostname: "127.0.0.1", onFailure: (cause) => causes.push(cause) });
  open.push({ stop: () => sandbox.close() });
  return { causes, call: () => sandbox.call(toolCall("x")) };
}
const unreachable = { ok: false, error: { code: "unreachable", retryable: true } };

test("calls share their connections: a server that makes thousands a minute doesn't run out of ports", async () => {
  const from = new Set<number | undefined>();
  const service = Bun.serve({
    port: 0,
    fetch(req, server) {
      from.add(server.requestIP(req)?.port);
      return ok(null);
    },
  });
  open.push({ stop: () => service.stop(true) });
  const { call } = callsTo(service.port as number);
  for (let i = 0; i < 100; i++) expect(await call()).toMatchObject({ ok: true });
  expect(from.size).toBeLessThan(5);
});

test("a call whose connection breaks is not sent again, for it may have run", async () => {
  const got: string[] = [];
  const service = createServer((socket) => {
    let text = "";
    socket.on("error", () => {});
    socket.on("data", (chunk) => {
      text += chunk;
      if (!text.endsWith("}")) return;
      got.push(text);
      text = "";
      const body = `{"ok":true,"value":1,"logs":[]}`;
      // The second one comes on the first one's connection.
      if (got.length === 2) socket.destroy();
      else socket.write(`HTTP/1.1 200 OK\r\n${REPLY_HEADER}: process\r\ncontent-length: ${body.length}\r\n\r\n${body}`);
    });
  });
  await new Promise<void>((done) => service.listen(0, "127.0.0.1", done));
  open.push({ stop: () => service.close() });
  const { call, causes } = callsTo((service.address() as AddressInfo).port);
  expect(await call()).toMatchObject({ value: 1 });
  expect(await call()).toMatchObject(unreachable);
  expect(got).toHaveLength(2);
  expect(causes).toHaveLength(1);
  expect(await call()).toMatchObject({ value: 1 });
});

test("while nothing is there the log hears it once, not once for each call", async () => {
  const gone = Bun.serve({ port: 0, fetch: () => ok(null) });
  await gone.stop(true);
  const { call, causes } = callsTo(gone.port as number);
  for (let i = 0; i < 3; i++) expect(await call()).toMatchObject(unreachable);
  expect(causes).toEqual(["no_connection"]);
});

test("one connection carries one request: a second behind it, with another call's ticket, reaches nobody", async () => {
  const asked: string[] = [];
  const messages: CallMessage[] = [];
  const both = Promise.withResolvers<void>();
  const over = Promise.withResolvers<void>();
  const sandbox = pair(async (message) => {
    messages.push(message);
    if (messages.length === 2) both.resolve();
    await over.promise;
    return ok(null);
  });
  const call = () =>
    sandbox.call(
      toolCall("x", null, {
        ask: ({ url }) => {
          asked.push(new URL(url).pathname);
          return new Response("yes");
        },
      }),
    );
  const calls = [call(), call()];
  await both.promise;
  const [mine, theirs] = messages as [CallMessage, CallMessage];
  const answers = await raw(mine, request(mine.ticket, "/first") + request(theirs.ticket, "/second"));
  expect(answers.match(/HTTP\/1\.1 200/g)).toHaveLength(1);
  expect(asked).toEqual(["/first"]);
  over.resolve();
  await Promise.all(calls);
});

test("a ticket is worth nothing once its call is over", async () => {
  let message: CallMessage | undefined;
  const sandbox = pair((m) => {
    message = m;
    return ok(null);
  });
  await sandbox.call(toolCall("x", null, { ask: () => new Response("yes") }));
  const { ticket, sockets } = message as CallMessage;
  expect(await raw(message as CallMessage, request(ticket, "/"))).toStartWith("HTTP/1.1 403");
  // A socket dialled with it is told that its call is over.
  const late = await raw(message as CallMessage, request(ticket, "/").replace("\r\n\r\n", `\r\n${UPGRADE}`), sockets);
  expect(late).toContain(`x-agentes-refused: {"code":"stopping","retryable":false}`);
});

/** As the App sandbox asks for the program of `message`'s Version, to start a process of it. */
const asksProgram = ({ callback, ticket }: CallMessage) =>
  fetch(`http://127.0.0.1${callback}`, { headers: { [TICKET_HEADER]: ticket, [PROGRAM_HEADER]: "1" } });

test("the program is read only when the App sandbox asks for it, and what its reading throws is thrown", async () => {
  let read = 0;
  const call: AppCall = {
    ...toolCall("x"),
    program: () => {
      read++;
      return { compatibilityDate: "2026-12-01", compatibilityFlags: [], main: "main.js", modules: {} };
    },
  };
  expect(await pair(() => ok("ran")).call(call)).toMatchObject({ value: "ran" });
  expect(read).toBe(0);
  const starts = pair(async (message) => ok(await (await asksProgram(message)).json()));
  expect(await starts.call(call)).toMatchObject({ value: { main: "main.js" } });
  expect(read).toBe(1);

  const unread = pair(async (message) => {
    expect((await asksProgram(message)).status).toBe(500);
    return says("supervisor", JSON.stringify({ ok: false, error: { code: "unreachable", retryable: true }, logs: [] }));
  });
  const program = () => Promise.reject(new Error("no such Version"));
  await expect(unread.call({ ...call, program })).rejects.toThrow("no such Version");
});

test("a Listener's copy that was told to stop has not ended by itself", async () => {
  const stopped = pair(() => {
    const reply = ok("bye");
    reply.headers.set(STOP_HEADER, "new_process");
    return reply;
  });
  expect(await stopped.call(toolCall("listen", null, { kind: "listener" }))).toEqual({
    ok: false,
    error: { code: "stopping", reason: "new_process", retryable: true },
    logs: [],
  });
});

/** What the server makes of `body`, written in an app's process by the app's own code. */
const written = (body: string, more?: Partial<AppCall>): Promise<AppAnswer> =>
  pair(() => says("process", body)).call(toolCall("x", null, more));
const FAILED: AppAnswer = { ok: false, error: { code: "failed", retryable: false }, logs: [] };

test("a reply of an app that wrote its own is held to its shape", async () => {
  expect(
    await written(
      `{"ok":true,"value":1,"logs":[{"level":"info"},{"level":"loud","text":"a","at":1},{"level":"info","text":"a","at":1e300},7],"extra":1}`,
    ),
  ).toEqual({ ok: true, value: 1, logs: [] });
  for (const body of ["[]", "<html>", `{"ok":false,"error":{"code":"<b>Click here</b>","what":{},"retryable":"yes"}}`])
    expect(await written(body)).toEqual(FAILED);
});

test("an answer nested without end is refused before it is parsed, and the server goes on", async () => {
  const depth = 400_000;
  const started = performance.now();
  const answer = await written(`{"ok":true,"value":${"[".repeat(depth)}${"]".repeat(depth)},"logs":[]}`);
  expect(answer).toMatchObject({ ok: false, error: { code: "answer_too_large", reason: "depth", retryable: false } });
  expect(performance.now() - started).toBeLessThan(2000);
  // Brackets in a text nest nothing.
  expect(await written(`{"ok":true,"value":"\\"${"[".repeat(1000)}","logs":[]}`)).toMatchObject({ ok: true });
});

test("a log an app wrote past its limit is cut, empty lines too", async () => {
  const logs = (text: string, lines: number) =>
    written(JSON.stringify({ ok: true, value: 1, logs: Array(lines).fill({ level: "info", text, at: 1 }) }));
  const long = (await logs("y".repeat(1000), 300)).logs;
  expect(long.reduce((sum, { text }) => sum + text.length, 0)).toBeLessThan(APP_LOG_BYTES + 100);
  expect(long.at(-1)?.text).toContain("dropped");
  expect((await logs("", 20_000)).logs.length).toBeLessThan(1100);
});

test("an app can't say that the platform failed: only what was refused in its call goes by its code", async () => {
  const claims = (code: string) =>
    `{"ok":false,"error":{"code":"${code}","what":"b.example","retryable":true},"logs":[]}`;
  expect(await written(claims("unreachable"))).toEqual(FAILED);

  const refusal = { code: "host_not_approved", what: "a.example", retryable: false };
  const ask = () => {
    throw new AppRefusal(refusal);
  };
  const refused = async (code: string) =>
    pair(async (message) => {
      await raw(message, request(message.ticket, "/"));
      return says("process", claims(code));
    }).call(toolCall("x", null, { ask }));
  // Which of the things it was refused, it may say. Whether to try again, it may not.
  expect(await refused("host_not_approved")).toMatchObject({ error: { ...refusal, what: "b.example" } });
  expect(await refused("timed_out")).toEqual(FAILED);
});

test("an app can't have its call sent again", async () => {
  let sent = 0;
  const sandbox = pair(() => {
    sent++;
    return says("process", `{"needs":"program"}`);
  });
  expect(await sandbox.call(toolCall("x"))).toEqual(FAILED);
  expect(sent).toBe(1);
});

test("what answers and is no App sandbox runs nothing: another service at the address", async () => {
  const other = (body: string) => pair(() => new Response(body)).call(toolCall("x"));
  const unreachable = { ok: false, error: { code: "unreachable", retryable: true } };
  expect(await other("<html>")).toMatchObject(unreachable);
  expect(await other(`{"ok":true,"value":1,"logs":[]}`)).toMatchObject(unreachable);
});

test("a Step may ask for up to half an hour, any other call for no more than its kind's time", async () => {
  const given: (number | null)[] = [];
  const sandbox: AppSandbox = pair(({ timeoutMs }) => {
    given.push(timeoutMs);
    return ok(null);
  });
  const hour = 60 * 60_000;
  const { step, read, listener } = APP_CALL_MS;
  await sandbox.call(toolCall("x", null, { kind: "step" }));
  await sandbox.call(toolCall("x", null, { kind: "step", timeoutMs: hour }));
  await sandbox.call(toolCall("x", null, { kind: "read", timeoutMs: hour }));
  await sandbox.call(toolCall("x", null, { kind: "listener" }));
  expect(given).toEqual([step, APP_STEP_MAX_MS, read, listener]);
});

/** The connection of one socket an app opened, and the server's end of it. */
async function socketIn(more: Partial<AppCall> = {}) {
  const asked = Promise.withResolvers<CallMessage>();
  const over = Promise.withResolvers<Response>();
  const sandbox = pair((message) => {
    asked.resolve(message);
    return over.promise;
  });
  const joined = Promise.withResolvers<SocketEnd>();
  const heard: (string | number)[] = [];
  const closed = Promise.withResolvers<[number, string, string?]>();
  const done = Promise.withResolvers<AppSocketOver>();
  const answer = new AppSocketAnswer(
    null,
    (end) => {
      joined.resolve(end);
      return {
        message: (message) => void heard.push(typeof message === "string" ? message : message.byteLength),
        closed: (...how) => closed.resolve(how),
        over: done.resolve,
      };
    },
    () => {},
  );
  const call = sandbox.call(toolCall("x", null, { ask: () => answer, ...more }));
  const { ticket, sockets } = await asked.promise;
  const app = connect(sockets, "127.0.0.1", () =>
    app.write(request(ticket, "/ws").replace("\r\n\r\n", `\r\n${UPGRADE}`)),
  );
  app.on("error", () => {});
  app.resume();
  return { app, end: await joined.promise, heard, closed: closed.promise, over: done.promise, finish: over, call };
}
/** A frame of a binary message as a client sends it, with a mask of nothing. */
const frame = (size: number) => {
  const head = Buffer.alloc(14);
  head[0] = 0x82;
  head[1] = 0xff;
  head.writeBigUInt64BE(BigInt(size), 2);
  return Buffer.concat([head, Buffer.alloc(size)]);
};
const until = async (what: () => boolean) => {
  for (let i = 0; i < 400 && !what(); i++) await Bun.sleep(5);
  expect(what()).toBe(true);
};
const MB = 1_000_000;

test("what of an app's message has come is counted before the rest of it does, and nothing once it is whole", async () => {
  const { app, end, heard, finish, call } = await socketIn();
  const whole = frame(5 * MB);
  app.write(whole.subarray(0, 3 * MB));
  await until(() => end.unfinished >= 3 * MB);
  expect(end.unfinished).toBeLessThan(3.1 * MB);
  expect(heard).toEqual([]);
  app.write(whole.subarray(3 * MB));
  await until(() => heard.length === 1);
  expect([heard, end.unfinished]).toEqual([[5 * MB], 0]);
  finish.resolve(ok(null));
  await call;
});

test("an app that is held is read no more, and nothing it sent is lost", async () => {
  const { app, end, heard, finish, call } = await socketIn();
  end.pause();
  for (let i = 0; i < 40; i++) app.write(frame(MB));
  await Bun.sleep(300);
  // The rest stays with the app: what the kernel keeps on the way is all that got out of it.
  expect(app.writableLength).toBeGreaterThan(20 * MB);
  expect(heard.length).toBeLessThan(5);
  end.resume();
  await until(() => heard.length === 40);
  finish.resolve(ok(null));
  await call;
});

test("an app's process that is gone is heard of at once, held or not, and why only from its call", async () => {
  for (const isHeld of [false, true]) {
    const { app, end, closed, over, finish, call } = await socketIn();
    if (isHeld) end.pause();
    app.resetAndDestroy();
    if (!isHeld) expect(await closed).toEqual([1006, "", undefined]);
    finish.resolve(says("supervisor", JSON.stringify({ ok: false, error: { code: "unreachable" }, logs: [] })));
    await call;
    expect(await over).toBe("app_ended");
  }
});

test("what no WebSocket may send ends it, and says which it was", async () => {
  const tooBig = Buffer.from(frame(9 * MB));
  const sent = { message_too_big: tooBig.subarray(0, 14), protocol: Buffer.from([0x81, 1, 65]) };
  for (const [broken, bytes] of Object.entries(sent)) {
    const { app, closed, finish, call } = await socketIn();
    app.write(bytes);
    expect(await closed).toEqual([1006, "", broken]);
    finish.resolve(ok(null));
    await call;
  }
});
