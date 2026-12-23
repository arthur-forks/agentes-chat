/**
 * Where the runtime differs from Node, what the platform's fixes make of it (ADR 0402 §12): the same program in the App
 * sandbox and in Node, call by call. A server release that upgrades workerd runs it: a fix the runtime no longer needs
 * fails here, and goes.
 *
 * Only `scripts/app-sandbox-test.sh build 2g` runs it (APP_SANDBOX_LIMITS): it needs the service, and Node beside it.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { type AppProgram, AppRefusal, type AppSandbox, createAppSandbox } from "@agenteschat/adapters/app-sandbox";
import { built, source } from "../../../../packages/adapters/test/app-build-contract";

const url = process.env.APP_SANDBOX_LIMITS ? (process.env.APP_SANDBOX_TEST_URL as string) : undefined;
const FIXES = ["buffer-write", "generate-key-pair", "raw-headers", "set-cookie"] as const;
type Answers = Record<string, Record<string, unknown>>;

/** The guide's list of Node's modules, from what came of using each in the App sandbox (`node-modules.ts`). */
function modulesList(came: Record<string, string>) {
  const names = (is: string) =>
    Object.keys(came)
      .filter((name) => came[name]?.split(" ")[0] === is)
      .sort()
      .map((name) => `\`${name}\``)
      .join(", ");
  const lines = { Work: names("works"), "Load, and fail in use": names("throws"), "Are not there": names("missing") };
  return Object.entries(lines)
    .filter(([, list]) => list)
    .map(([what, list]) => `- **${what}**: ${list}.`)
    .join("\n");
}

/** Written byte by byte, so that each header arrives as it is here. */
const SERVICE: Record<string, string> = {
  "/cookies":
    "HTTP/1.1 200 OK\r\nX-Sent-Twice: one\r\nx-sent-twice: two\r\nSet-Cookie: a=1; Path=/; Expires=Wed, 23 Dec 2026 10:00:00 GMT\r\nSet-Cookie: b=2; HttpOnly\r\nContent-Length: 2\r\n\r\nok",
  "/once":
    "HTTP/1.1 200 OK\r\nX-Zebra: 1\r\nContent-Type: text/plain\r\nSet-Cookie: a=1\r\nVary: accept, origin\r\nContent-Length: 2\r\n\r\nok",
  "/none": "HTTP/1.1 204 No Content\r\n\r\n",
  "/echo": "HTTP/1.1 200 OK\r\nX-Heard: yes\r\nContent-Length: 5\r\n\r\nheard",
};

describe.skipIf(!url)("what Node answers, an app's code gets", () => {
  const service = Bun.listen({
    hostname: "0.0.0.0",
    port: 0,
    socket: {
      data(socket, data) {
        const path = /^\S+ (\S+) HTTP/.exec(data.toString("latin1"))?.[1];
        if (path)
          socket.end((SERVICE[path] ?? "HTTP/1.1 404 Not Found\r\n\r\n").replace("\r\n", "\r\nConnection: close\r\n"));
      },
    },
  });
  let sandbox: AppSandbox;
  let program: AppProgram;
  let versions = 0;
  const input = { service: `http://agentes:${service.port}` };
  const build = async (file: string) => {
    const files = { "index.ts": readFileSync(new URL(file, import.meta.url), "utf8") };
    return built(await sandbox.build({ orgId: "org-1", files: source(files) })).program;
  };
  const here = async <T = Answers>(runs: AppProgram): Promise<T> => {
    const id = `node-${++versions}`;
    const answer = await sandbox.call({
      version: { id, appId: id, orgId: "org-1" },
      program: () => runs,
      kind: "tool",
      name: "ask",
      input,
      caller: { via: "agent" },
      ask: (request) => {
        // Nothing outside is asked, not even for a name.
        if (new URL(request.url).hostname !== "agentes")
          throw new AppRefusal({ code: "host_not_approved", retryable: false });
        return fetch(request, { redirect: "manual" });
      },
    });
    if (!answer.ok) throw new Error(JSON.stringify(answer));
    return answer.value as T;
  };
  const inNode = async <T = Answers>(runs: AppProgram): Promise<T> => {
    const request = { kind: "tool", name: "ask", input, caller: { via: "agent" } };
    const answer = await fetch("http://node:3400/", {
      method: "POST",
      body: JSON.stringify({ program: runs, request }),
    });
    const text = await answer.text();
    if (!answer.ok) throw new Error(text);
    return JSON.parse(text).value;
  };
  const without = (...fixes: readonly string[]): AppProgram => ({
    ...program,
    modules: { ...program.modules, ...Object.fromEntries(fixes.map((name) => [`${name}.js`, ""])) },
  });

  beforeAll(async () => {
    sandbox = createAppSandbox({ url: url as string });
    program = await build("node-calls.ts");
  });
  afterAll(async () => {
    service.stop(true);
    await sandbox?.close();
  });

  test("the calls the platform fixes are answered as Node answers them", async () => {
    expect(await here(program)).toEqual(await inNode(program));
  });

  test("and Node itself answers the same with the fixes as without", async () => {
    expect(await inNode(program)).toEqual(await inNode(without(...FIXES)));
  });

  test.each(FIXES)("the runtime still needs %s", async (fix) => {
    const [bare, node] = await Promise.all([here(without(fix)), inNode(program)]);
    expect(bare[fix]).not.toEqual(node[fix]);
  });

  test("the guide's list of Node's modules is what this runtime does with each", async () => {
    const modules = await build("node-modules.ts");
    const [came, node] = await Promise.all([
      here<Record<string, string>>(modules),
      inNode<Record<string, string>>(modules),
    ]);
    // Each is used as Node takes it, and none of Node's was forgotten.
    expect(Object.entries(node).filter(([, answer]) => answer !== "works")).toEqual([]);
    const guide = readFileSync(
      new URL("../../../../packages/app/skills/what-code-runs-on.md", import.meta.url),
      "utf8",
    );
    expect(guide).toContain(modulesList(came));
  });
});
