import { afterEach, expect, test } from "bun:test";
import { connect } from "node:net";
import { type AppAnswer, type AppCall, type AppSandbox, createAppSandbox } from "../src/app-sandbox";
import type { CallMessage } from "../src/app-sandbox/protocol";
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
const ok = (value: unknown) => Response.json({ ok: true, value, logs: [] });

/** Sends `text` to the listener the code's requests come back to, and gives all it answers until it closes. */
const raw = (message: CallMessage, text: string) =>
  new Promise<string>((done, fail) => {
    let got = "";
    const socket = connect(Number(message.callback.slice(1)), "127.0.0.1", () => socket.write(text));
    socket.on("data", (chunk) => {
      got += chunk;
    });
    socket.on("end", () => done(got));
    socket.on("error", fail);
    setTimeout(() => fail(new Error(`left open after: ${got}`)), 3000).unref();
  });
const request = (ticket: string, path: string) =>
  `GET ${path} HTTP/1.1\r\nhost: x\r\nx-agentes-ticket: ${ticket}\r\n\r\n`;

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
  expect(await raw(message as CallMessage, request((message as CallMessage).ticket, "/"))).toStartWith("HTTP/1.1 403");
});

test("the program is read only when the App sandbox asks for it, and sent once", async () => {
  const sent: boolean[] = [];
  const sandbox = pair((message) => {
    sent.push(message.program !== undefined);
    return message.program || sent.length > 2 ? ok("ran") : Response.json({ needs: "program" });
  });
  const call: AppCall = toolCall("x");
  expect(await sandbox.call(call)).toMatchObject({ value: "ran" });
  expect(await sandbox.call({ ...call, program: () => Promise.reject(new Error("read again")) })).toMatchObject({
    value: "ran",
  });
  expect(sent).toEqual([false, true, false]);
});

test("a reply of an app that wrote its own is held to its shape", async () => {
  const reply = async (body: string): Promise<AppAnswer> => pair(() => new Response(body)).call(toolCall("x"));
  expect(
    await reply(`{"ok":true,"value":1,"logs":[{"level":"info"},{"level":"loud","text":"a","at":1},7],"extra":1}`),
  ).toEqual({
    ok: true,
    value: 1,
    logs: [],
  });
  expect(await reply(`{"ok":false,"error":{"code":"<b>Click here</b>","what":{},"retryable":"yes"}}`)).toEqual({
    ok: false,
    error: { code: "failed", retryable: false },
    logs: [],
  });
  expect(await reply("[]")).toMatchObject({ ok: false, error: { code: "failed" } });
  // Not even JSON: whatever it was, it isn't an answer.
  expect(await reply("<html>")).toMatchObject({ ok: false, error: { code: "unreachable" } });
});

test("a Step may ask for up to half an hour, any other call for no more than its kind's time", async () => {
  const given: (number | null)[] = [];
  const sandbox: AppSandbox = pair(({ timeoutMs }) => {
    given.push(timeoutMs);
    return ok(null);
  });
  const hour = 60 * 60_000;
  await sandbox.call(toolCall("x", null, { kind: "step" }));
  await sandbox.call(toolCall("x", null, { kind: "step", timeoutMs: hour }));
  await sandbox.call(toolCall("x", null, { kind: "read", timeoutMs: hour }));
  await sandbox.call(toolCall("x", null, { kind: "listener" }));
  expect(given).toEqual([5 * 60_000, 30 * 60_000, 10_000, null]);
});
