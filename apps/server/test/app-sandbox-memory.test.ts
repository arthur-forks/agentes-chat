import { expect, test } from "bun:test";
import { type BuildRoom, Memory, type MemoryHolder } from "../app-sandbox/memory";

// The rules on the memory of all processes together (ADR 0402 §9), on a container made up here. The real one, with real
// processes: apps/server/test/app-sandbox/together.test.ts.
const MB = 2 ** 20;
const GB = 1024;

interface Made extends MemoryHolder {
  name: string;
  ended?: string;
}

/** A container of `limit` MB where the platform itself holds `platform`. */
function made(limit: number, platform = 40) {
  let processes: Made[] = [];
  /** What a build's process that is ending still holds, by the container's count alone. */
  let ending = 0;
  const builds = new Map<number, number>();
  let clock = 0;
  const memory = new Memory<Made>(
    {
      limit: limit * MB,
      held: () =>
        (platform + ending) * MB +
        processes.reduce((all, { own }) => all + own, 0) +
        [...builds.values()].reduce((all, mb) => all + mb * MB, 0),
    },
    () => processes,
    (pid) => (builds.has(pid) ? (builds.get(pid) as number) * MB : null),
    (process, why) => {
      process.leaving = true;
      process.idle = false;
      process.ended = why;
    },
  );
  return {
    memory,
    builds,
    /** The build's process with this number is ending, and holds `mb` until it is gone. */
    buildEnds(pid: number, mb: number) {
      builds.set(pid, 0);
      ending = mb;
    },
    buildGone(pid: number) {
      builds.delete(pid);
      ending = 0;
    },
    /** Starts processes of `orgId` that hold `mb` each, the first of them used longest ago. */
    run(orgId: string, mb: number, { count = 1, idle = true } = {}) {
      const started = Array.from({ length: count }, () => {
        const name = `${orgId}-${++clock}`;
        return { name, orgId, own: mb * MB, gained: 0, idle, lastUsed: clock, leaving: false } as Made;
      });
      processes.push(...started);
      return started;
    },
    /** The memory of what was ended is back. */
    back() {
      processes = processes.filter(({ leaving }) => !leaving);
    },
    ended: () => processes.filter(({ ended }) => ended).map(({ name, ended }) => `${name} ${ended}`),
  };
}

test("past the ceiling idle processes go, from the workspace that holds the most and its longest idle first", () => {
  // 1 GB: 524 MB for everything, 484 beside the platform's 40.
  const { run, memory, ended, back } = made(GB);
  run("small", 60, { count: 2 });
  run("big", 100, { count: 2, idle: false });
  run("big", 60, { count: 2 });
  memory.tick();
  expect(ended()).toEqual([]);

  const [grower] = run("small", 10, { idle: false }) as [Made];
  grower.own = 100 * MB;
  memory.tick();
  expect(ended()).toEqual(["big-5 idle"]);
  // The same shortage, seen again before that one's memory is back, costs nobody else.
  memory.tick();
  expect(ended()).toEqual(["big-5 idle"]);
  back();
  memory.tick();
  expect(ended()).toEqual([]);
});

test("a start makes room by stopping others' idle processes, unless its own workspace holds the most", () => {
  const { run, memory, ended } = made(GB);
  run("busy", 100, { count: 3, idle: false });
  run("other", 60, { count: 3 });
  expect(memory.now("busy", 60 * MB)).toBeNull();
  expect(ended()).toEqual([]);
  expect(memory.now("third", 60 * MB)).toBeFunction();
  expect(ended()).toEqual(["other-4 idle"]);
});

test("a busy workspace keeps nobody else out: a start of another's may take what is held back, down to the last 250 MB", () => {
  const { run, memory, ended } = made(GB);
  // 550 MB with the platform's own, past the ceiling of 524, and nothing is idle.
  run("busy", 450, { idle: false });
  run("small", 60, { idle: false });
  expect(memory.now("busy", 15 * MB)).toBeNull();
  // 774 are the most: 224 more, whoever asks for them, and what is under way counts.
  expect(memory.now("small", 225 * MB)).toBeNull();
  expect(memory.now("small", 200 * MB)).toBeFunction();
  expect(memory.now("new", 25 * MB)).toBeNull();
  expect(memory.now("new", 15 * MB)).toBeFunction();
  expect(ended()).toEqual([]);
});

test("starts under way count until their processes are read", () => {
  const { memory } = made(GB, 324);
  const first = memory.now("one", 150 * MB) as () => void;
  expect(first).toBeFunction();
  expect(memory.now("two", 60 * MB)).toBeNull();
  first();
  expect(memory.now("two", 60 * MB)).toBeFunction();
});

test("a start waits for room, and one given up takes none", async () => {
  const { run, memory, back } = made(GB);
  const [busy] = run("one", 470, { idle: false }) as [Made];
  const gaveUp = new AbortController();
  const waits = [memory.room("one", 60 * MB, gaveUp.signal), memory.room("one", 60 * MB, new AbortController().signal)];
  gaveUp.abort(new Error("nobody waits"));
  await expect(waits[0]).rejects.toThrow("nobody waits");
  memory.tick();
  busy.leaving = true;
  back();
  memory.tick();
  expect(await waits[1]).toBeFunction();
  // 60 of the 484 are taken, once.
  expect(memory.now("one", 420 * MB)).toBeFunction();
});

test("with nothing idle and under 250 MB free the largest is ended, and no second one before its memory is back", () => {
  const { run, memory, ended, back } = made(GB);
  run("one", 100, { count: 3, idle: false });
  const [first, second] = run("two", 230, { count: 2, idle: false }) as [Made, Made];
  first.own += MB;
  memory.tick();
  memory.tick();
  expect(ended()).toEqual([`${first.name} server_memory`]);
  back();
  memory.tick();
  expect(ended()).toEqual([]);
  expect(second.leaving).toBe(false);
});

test("the one that is filling memory is ended, not an app that holds more and stays as it is", () => {
  const { run, memory, ended } = made(GB);
  run("steady", 300, { count: 2, idle: false });
  const [filling] = run("filling", 160, { idle: false }) as [Made];
  filling.gained = 160 * MB;
  memory.tick();
  expect(ended()).toEqual([`${filling.name} server_memory`]);
});

test("between two readings it is seen that memory fills, only where little of it is free", () => {
  const { run, memory } = made(GB);
  const [app] = run("one", 200, { idle: false }) as [Made];
  memory.tick();
  app.own += 100 * MB;
  expect(memory.filling()).toBe(false);
  app.own = 740 * MB;
  memory.tick();
  expect(memory.filling()).toBe(false);
  app.own += 20 * MB;
  expect(memory.filling()).toBe(true);
});

test("what a build was promised is no shortage, and what the apps hold past the rest of it is", async () => {
  const { run, memory, ended, builds } = made(GB);
  const [steady] = run("one", 70, { idle: false }) as [Made];
  const waiting = memory.build(new AbortController().signal);
  memory.tick();
  const build = (await waiting) as BuildRoom;
  build.holds(7);
  builds.set(7, 850);
  // 64 MB are free of the container, and the app did nothing wrong.
  memory.tick();
  expect(ended()).toEqual([]);
  const [grower] = run("two", 90, { idle: false }) as [Made];
  memory.tick();
  expect(ended()).toEqual([`${grower.name} server_memory`]);
  expect(steady.leaving).toBe(false);
});

test("while a build's process ends nobody pays for the memory it still holds, whether the build is over or not", async () => {
  for (const over of [false, true]) {
    const { run, memory, ended, builds, buildEnds, buildGone } = made(GB);
    const waiting = memory.build(new AbortController().signal);
    memory.tick();
    const build = await waiting;
    build.holds(7);
    builds.set(7, 850);
    // The largest app in use, and an idle one: the last line and the ceiling would each have somebody to end.
    run("one", 50, { idle: false });
    const [idle] = run("two", 20) as [Made];
    buildEnds(7, 800);
    if (over) build.done();
    memory.tick();
    expect(memory.now("three", 15 * MB)).toBeNull();
    idle.idle = false;
    memory.tick();
    expect(ended()).toEqual([]);

    buildGone(7);
    build.done();
    memory.tick();
    expect(ended()).toEqual([]);
    expect(memory.now("three", 300 * MB)).toBeFunction();
  }
});

test("a build waits until 900 MB can be freed, idle processes make way for it, and starts leave it alone", async () => {
  const { run, memory, ended, back } = made(GB);
  const [busy] = run("one", 100, { idle: false }) as [Made];
  run("two", 60, { count: 3 });
  let build: BuildRoom | undefined;
  void memory.build(new AbortController().signal).then((room) => (build = room));
  const settled = async () => {
    memory.tick();
    await Bun.sleep(0);
  };
  // 140 MB stay whatever is stopped, and 124 may: nobody's process goes for nothing.
  await settled();
  expect(ended()).toEqual([]);
  busy.own = 60 * MB;
  await settled();
  expect(ended()).toHaveLength(3);
  expect(build).toBeUndefined();
  back();
  await settled();
  expect(build).toBeDefined();
  expect(memory.now("two", 60 * MB)).toBeNull();
  build?.done();
  expect(memory.now("two", 60 * MB)).toBeFunction();
});

test("two builds run at once where both have their 900 MB, and a third waits for one of them", async () => {
  const { memory } = made(4 * GB);
  const rooms: BuildRoom[] = [];
  for (let i = 0; i < 3; i++) void memory.build(new AbortController().signal).then((room) => rooms.push(room));
  for (let i = 0; i < 5; i++) {
    memory.tick();
    await Bun.sleep(0);
  }
  expect(rooms).toHaveLength(2);
  rooms[0]?.done();
  memory.tick();
  await Bun.sleep(0);
  expect(rooms).toHaveLength(3);
});
