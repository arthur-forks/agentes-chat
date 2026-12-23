import { afterEach, describe, expect, test } from "bun:test";
import { RealtimeConnection } from "../src/index";
import { fakeSockets } from "./fake-socket";

const open: RealtimeConnection[] = [];
afterEach(() => open.splice(0).forEach((connection) => void connection.stop()));

/** A connection of an open app's page, whose waits end when `wait` is called. */
function connected() {
  const { factory, last } = fakeSockets();
  const waits: (() => void)[] = [];
  const connection = new RealtimeConnection({
    url: "ws://x/api/ws?orgId=o",
    createSocket: factory,
    pingMs: 0,
    timers: {
      setTimeout: (fn) => waits.push(fn),
      clearTimeout: () => {},
      setInterval: () => 0,
      clearInterval: () => {},
    },
  });
  open.push(connection);
  connection.start();
  last().open();
  /** The apps' frames sent since the last look. */
  const said = () =>
    last()
      .sent.splice(0)
      .filter((frame) => String((frame as { type: string }).type).startsWith("app."));
  return { connection, last, said, wait: () => waits.splice(0).forEach((fn) => void fn()) };
}
const ears = () => {
  const heard: unknown[] = [];
  return { heard, stale: (ids: number[]) => void heard.push(ids) };
};

describe("an open app page on the person's connection", () => {
  test("what it reads is said together, and one let go before that not at all", () => {
    const { connection, said, wait } = connected();
    const line = connection.appPages.open("app-1", () => {});
    line.hold(1, "a");
    line.hold(2, "b");
    line.hold(3, "c");
    line.drop(2);
    expect(said()).toEqual([]);
    wait();
    expect(said()).toMatchObject([
      {
        type: "app.watch",
        app: "app-1",
        watches: [
          [1, "a"],
          [3, "c"],
        ],
      },
    ]);
    line.drop(1);
    line.hold(4, "d");
    wait();
    expect(said()).toMatchObject([
      { type: "app.unwatch", watches: [1] },
      { type: "app.watch", watches: [[4, "d"]] },
    ]);
  });

  test("it hears only of what it still holds, once", () => {
    const { connection, last, said, wait } = connected();
    const [mine, other] = [ears(), ears()];
    const line = connection.appPages.open("app-1", mine.stale);
    connection.appPages.open("app-1", other.stale).hold(1, "x");
    line.hold(1, "a");
    line.hold(2, "b");
    wait();
    const page = (said() as { page: string; watches: [number, string][] }[]).find(
      ({ watches }) => watches.length === 2,
    )?.page;
    line.drop(2);
    last().push({ type: "app.stale", page, watches: [1, 2, 9] });
    last().push({ type: "app.stale", page, watches: [1] });
    expect(mine.heard).toEqual([[1]]);
    expect(other.heard).toEqual([]);
  });

  test("a new socket is told of all that is held at once", () => {
    const { connection, last, said, wait } = connected();
    const line = connection.appPages.open("app-1", () => {});
    connection.appPages.open("app-2", () => {}).close();
    line.hold(1, "a");
    wait();
    said();
    last().drop();
    line.drop(1);
    line.hold(2, "b");
    wait();
    last().open();
    expect(said()).toMatchObject([{ type: "app.watch", app: "app-1", watches: [[2, "b"]] }]);
    line.close();
    expect(said()).toMatchObject([{ type: "app.unwatch" }]);
  });
});
