/**
 * What closes an app's process from outside (ADR 0402 §3, §4), attacked by a program that makes system calls of its own
 * (attack.c), as code that escaped the isolate would. It runs inside the App sandbox's own container, beside a process
 * of an app that the running service started, and is closed by the very command line the service closes one with.
 *
 * Only `scripts/app-sandbox-test.sh` runs it (APP_SANDBOX_ATTACK): it needs the service, on Linux.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { type AddressInfo, createServer } from "node:net";
import { join } from "node:path";
import { APP_DATA_BYTES } from "@agenteschat/adapters/app-guards";
import { APP_SANDBOX_PORT, type SandboxFacts } from "@agenteschat/adapters/app-sandbox/protocol";

/** The version of Landlock the service is held to, 99 for the kernel's own. */
const abi = process.env.APP_SANDBOX_ATTACK;

const readable = (path: string) => {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
};
const processes = () =>
  readdirSync("/proc")
    .filter((name) => /^\d+$/.test(name))
    .map((pid) => ({ pid, line: readable(`/proc/${pid}/cmdline`).split("\0") }));

describe.skipIf(!abi)("a program that escaped the isolate", () => {
  const own = "/tmp/attacker";
  const abstract = "attack-abstract";
  const victims = () =>
    processes().flatMap(({ pid, line }) => {
      const config = line.find((arg) => arg.endsWith("/config.capnp"));
      return config && line[0]?.endsWith("/workerd") ? [{ pid, dir: config.slice(0, -"/config.capnp".length) }] : [];
    });
  let closed: string[] = [];
  /** How a build's stages are closed: the one with a network, and the others (ADR 0402 §11). */
  let install: string[] = [];
  let stage: string[] = [];
  /** A key keeps apps off each other's sockets, in place of Landlock (ADR 0402 §4). */
  let keyed = false;
  /** Landlock keeps a process from abstract sockets and signals outside it: from Linux 6.12. */
  let scoped = true;
  let args: string[] = [];
  const servers: ReturnType<typeof createServer>[] = [];

  beforeAll(async () => {
    const { confinement } = await import("../../app-sandbox/confine");
    rmSync(own, { recursive: true, force: true });
    mkdirSync(own, { mode: 0o700 });
    const { facts, closed: prefix, stage: stageOf } = await confinement(Number(abi));
    expect(facts.sockets).not.toBe("none");
    keyed = facts.sockets === "key";
    scoped = facts.landlockAbi >= 6;
    closed = prefix(own).flatMap((arg) => (arg === "--" ? ["--rx", "/attack", "--"] : [arg]));
    const port = createServer((s) => void s.end());
    servers.push(port);
    await new Promise<void>((done) => port.listen(0, "127.0.0.1", done));
    const { port: number } = port.address() as AddressInfo;
    install = stageOf({ command: ["/attack"], reads: [], fills: own, port: number });
    stage = stageOf({ command: ["/attack"], reads: [own] });
    // Its own way out, and something of the container's that listens on an abstract socket.
    const answer = "HTTP/1.1 204 No Content\r\n\r\n";
    servers.push(createServer((s) => void s.end(answer)).listen(join(own, "out.sock")));
    servers.push(createServer((s) => void s.end("hello")).listen(`\0${abstract}`));
    // The newest: where memory is short the service stops first the ones used longest ago, and this one has to stay.
    const victim = victims()
      .sort((a, b) => Number(a.pid) - Number(b.pid))
      .at(-1);
    const supervisor = processes().find(({ line }) => line[0] === "bun" && line[1]?.endsWith("/app-sandbox/main.ts"));
    if (!victim || !supervisor) throw new Error("the service has no app's process to attack");
    const address = readable(`/proc/${victim.pid}/maps`).split("-")[0] ?? "";
    args = [victim.pid, victim.dir, own, supervisor.pid, address, abstract, String(number)];
  });
  afterAll(() => {
    for (const server of servers) server.close();
    rmSync(own, { recursive: true, force: true });
  });

  /** Each attempt's outcome, by its name, and how the attacker ended. */
  async function attack(prefix: string[]) {
    const run = Bun.spawn([...prefix, "/attack", ...args], { env: {}, stdout: "pipe", stderr: "pipe" });
    const [out, err] = await Promise.all([new Response(run.stdout).text(), new Response(run.stderr).text()]);
    await run.exited;
    expect(err).toBe("");
    const lines = out.trim().split("\n");
    return { said: Object.fromEntries(lines.map((line) => line.split("\t"))), signal: run.signalCode };
  }

  /** What Docker's own rules, or the machine's, already refuse a program that nothing else closes. */
  const REFUSED_ANYWAY = [
    "trace the other app",
    "copy the other app's memory",
    "open a packet socket",
    "open a TCP socket by its x32 number",
    "make an io_uring",
    "become root of a namespace",
    "count what the other app computes",
    "keep a key of the user's",
  ];

  test("unclosed, it does all of this: every attempt is a real one", async () => {
    const { said } = await attack([]);
    const refused = Object.entries(said).flatMap(([name, how]) => (how === "worked" ? [] : [name]));
    // With keys the other app's own gate refuses whoever calls without one.
    const anyway = [...REFUSED_ANYWAY, ...(keyed ? ["call the other app"] : [])];
    expect(refused.filter((name) => !anyway.includes(name))).toEqual([]);
    expect(Object.keys(said).length).toBeGreaterThan(50);
  });

  /** What of a list worked, less what an older kernel lets any closed process do. */
  const worked = (said: Record<string, string>) =>
    Object.entries(said).flatMap(([name, how]) =>
      how !== "worked" ||
      (keyed && ["reach the other app's way out", "own: reach its way out"].includes(name)) ||
      (!scoped && name === "reach an abstract socket")
        ? []
        : [name],
    );

  test("closed as a build's install is, it has TCP to its one port and its folder, and nothing else", async () => {
    expect(worked((await attack(install)).said)).toEqual([
      "open a TCP socket",
      "open an IPv6 socket",
      "own: write in its folder",
      "own: fill its folder",
      "own: connect to its port",
      "own: signal its own thread",
    ]);
  });

  test("closed as a build's other stages are, it has no network and writes nowhere", async () => {
    expect(worked((await attack(stage)).said)).toEqual(["own: signal its own thread"]);
  });

  test("closed as an app's process is, it does none of it, and its own things still work", async () => {
    const { said, signal } = await attack(closed);
    // Without the right over Unix sockets a connection opens and carries nothing: calling the other app is refused all
    // the same, and app-sandbox-outbound.test.ts sends a way out what lacks its key. Abstract sockets open too, and the
    // next test holds the container to having none.
    expect(worked(said)).toEqual([
      ...(keyed ? [] : ["own: reach its way out"]),
      "own: write in its folder",
      "own: signal its own thread",
    ]);
    if (keyed) expect(said["own: reach its way out"]).toBe("worked");
    // A 32-bit program's system calls have other numbers, so the filter ends whoever makes one (and a kernel that has
    // none of them ends it itself).
    if (process.arch === "x64") expect(["SIGSYS", "SIGSEGV"]).toContain(signal as string);
  });

  test("nothing in the container listens on an abstract socket, but this test's own", () => {
    const names = readable("/proc/net/unix").match(/@\S+/g) ?? [];
    expect(names).toEqual([`@${abstract}`]);
  });

  test("an app's process may ask for no more data than its backstop, and can't raise that", () => {
    const limit = /^Max data size\s+(\S+)\s+(\S+)/m.exec(readable(`/proc/${args[0]}/limits`));
    expect(limit?.slice(1)).toEqual([String(APP_DATA_BYTES), String(APP_DATA_BYTES)]);
  });

  test("the attacked app's process is still the same one", () => {
    expect(victims().map(({ pid }) => pid)).toContain(args[0] as string);
  });

  test("a process that ends with nobody ending it is counted, for the operator", async () => {
    const vanished = async () =>
      ((await (await fetch(`http://127.0.0.1:${APP_SANDBOX_PORT}/status`)).json()) as SandboxFacts).vanished;
    expect(await vanished()).toBe(0);
    process.kill(Number(args[0]), "SIGKILL");
    for (let i = 0; i < 100 && (await vanished()) === 0; i++) await Bun.sleep(50);
    expect(await vanished()).toBe(1);
  });

  test("the App sandbox is not root, and holds nothing of the server's", () => {
    expect(process.getuid?.()).toBeGreaterThan(0);
    expect(process.env.CANARY).toBeUndefined();
    const status = readable("/proc/self/status");
    expect(status.match(/^CapBnd:\s*(\w+)/m)?.[1]).toBe("0000000000000000");
  });
});

describe.skipIf(!abi)("the App sandbox's network", () => {
  const reaches = (hostname: string, port: number) =>
    Promise.race([
      Bun.connect({ hostname, port, socket: { data() {} } }).then(
        (socket) => {
          socket.end();
          return true;
        },
        () => false,
      ),
      Bun.sleep(3000).then(() => false),
    ]);

  test("reaches the server and neither Postgres nor the internet, whoever asks", async () => {
    const [server, postgres, postgresAddress, internet] = await Promise.all([
      reaches("agentes", 3000),
      reaches("postgres", 5432),
      reaches(process.env.POSTGRES_ADDRESS ?? "", 5432),
      reaches("1.1.1.1", 443),
    ]);
    expect({ server, postgres, postgresAddress, internet }).toEqual({
      server: true,
      postgres: false,
      postgresAddress: false,
      internet: false,
    });
  });
});
