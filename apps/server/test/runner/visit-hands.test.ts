/** A Visit's browser in somebody else's hands (ADR 0411 §10), in a real Chrome. */
import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { APP_HAND_OFF_MS, APP_VISIT_IDLE_MS, APP_VISIT_MS } from "@agenteschat/adapters/app-guards";
import type { BrowserInputEvent } from "@agenteschat/adapters/machine-protocol";
import type { VisitCommand, VisitHolder, VisitLook, VisitSeen } from "@agenteschat/adapters/visits";
import { firstToGo } from "../../runner/visits";
import { errorCode } from "./helpers";
import { visitComputers } from "./visit-computer";
import { canVisit, html, serveSites } from "./visit-sites";

setDefaultTimeout(60_000);

const HOME = "https://shop.example.com";
/** Each thing stands where a test presses it: 40 pixels a row. */
const row = (n: number, inner: string) =>
  `<div style="position:absolute;top:${n * 40}px;left:10px;height:30px;white-space:nowrap">${inner}</div>`;
const at = (n: number, x = 60) => ({ x, y: n * 40 + 15 });
const IN = 'style="width:300px;height:26px;font:16px monospace;caret-color:transparent;outline:0"';
const sites = canVisit
  ? serveSites({
      "/": () =>
        html(
          [
            `<input id="pass" type="password" ${IN}><button id="show" onclick="pass.type='text'">Show</button>`,
            `<input id="other" ${IN}>`,
            `<p id="said" style="margin:0;font:16px monospace"></p>`,
            `<input id="pin" type="number" ${IN}>`,
            `<select id="list" ${IN}><option>one<option>two<option>three</select>`,
            `<button onclick="count.textContent = Number(count.textContent) + 1">Count</button> <b id="count">0</b>`,
            `<a href="/next">next</a>`,
            `<a href="https://elsewhere.example.org/">elsewhere</a>`,
            `<a target="_blank" href="/next">tab</a>`,
            `<input id="echo" ${IN}>`,
          ]
            .map((inner, n) => row(n, inner))
            .join("") +
            `<script>pass.oninput = () => { said.textContent = pass.value; }; pin.oninput = () => { echo.value = pin.value; };</script>`,
        ),
      "/next": () => html(row(0, "<p id='n'>the next page</p>")),
    })
  : null;
const computer = visitComputers(sites);
afterAll(() => sites?.stop());

const mouse = (type: "mousePressed" | "mouseReleased" | "mouseMoved", p: { x: number; y: number }, more = {}) =>
  ({ kind: "mouse", type, ...p, button: type === "mouseMoved" ? "none" : "left", ...more }) as BrowserInputEvent;
const press = (p: { x: number; y: number }, more = {}) => [
  mouse("mouseMoved", p),
  mouse("mousePressed", p, more),
  mouse("mouseReleased", p, more),
];
const drag = (from: { x: number; y: number }, to: { x: number; y: number }) => [
  mouse("mouseMoved", from),
  mouse("mousePressed", from),
  ...[1, 2, 3, 4, 5].map((i) =>
    mouse(
      "mouseMoved",
      { x: from.x + ((to.x - from.x) * i) / 5, y: from.y + ((to.y - from.y) * i) / 5 },
      { button: "left" },
    ),
  ),
  mouse("mouseReleased", to),
];
const key = (name: string, modifiers = 0): BrowserInputEvent => ({
  kind: "key",
  type: "keyDown",
  key: name,
  modifiers,
});
const CONTROL = 2;
const SHIFT = 8;

const handed = async (over: Parameters<typeof computer>[0] = {}) => {
  const its = computer(over);
  const { visit, run } = await its.open();
  await run({ verb: "goto", url: `${HOME}/` });
  const hold = (by: VisitHolder) => its.ask({ op: "visit.hold", visit, by });
  const look = (not?: string) => its.ask({ op: "visit.look", visit, ...(not ? { not } : {}) }) as Promise<VisitSeen>;
  const does = (events: BrowserInputEvent[], back?: true) =>
    its.ask({ op: "visit.hand", visit, events, ...(back ? { back } : {}) }) as Promise<{ did: true; kept?: true }>;
  /** What an element says, as the code reads it once it has the page again. */
  const says = async (target: string) => {
    await hold("code");
    const answer = (await run({ verb: "text", target })) as { value: string };
    await hold("person");
    return answer.value;
  };
  const picture = async () => ((await look()) as { look: VisitLook }).look;
  return { ...its, visit, run, hold, look, does, says, picture };
};
type Handed = Awaited<ReturnType<typeof handed>>;

describe.skipIf(!canVisit)("a person has the page", () => {
  test("they see it, press and type, and the code waits until it has it again", async () => {
    const { hold, look, does, says, run, picture } = await handed();
    expect(await errorCode(() => does(press(at(5))))).toBe("bad_request");
    expect(await hold("nobody")).toEqual({ held: true });
    expect(await errorCode(() => run({ verb: "click", target: "#show" }))).toBe("bad_request");
    expect(await errorCode(() => does(press(at(5))))).toBe("bad_request");
    await hold("person");
    const first = await picture();
    expect(first).toMatchObject({ host: "shop.example.com", title: "t", width: expect.any(Number) });
    expect(Buffer.from(first.data, "base64").subarray(0, 2).toString("hex")).toBe("ffd8");
    expect(await look(first.mark)).toEqual({ same: true });
    expect(
      await does([...press(at(5, 30)), ...press(at(1)), key("a"), key("B"), { kind: "text", text: "ção" }]),
    ).toEqual({
      did: true,
    });
    expect(await look(first.mark)).toMatchObject({ look: { mark: expect.not.stringContaining(first.mark) } });
    expect(await says("#count")).toBe("1");
    expect(await says("#other")).toBe("aBção");
    // A list opens in no picture: the arrows choose in it.
    await does([...press(at(4)), key("ArrowDown"), key("ArrowDown")]);
    expect(await says("#list")).toBe("three");
  });

  test("they go back, close a tab that opened, and never leave the app's sites", async () => {
    const { does, hold, picture, says } = await handed();
    await hold("person");
    await does(press(at(6, 20)));
    await Bun.sleep(300);
    expect(await says("#n")).toBe("the next page");
    await does([], true);
    await Bun.sleep(300);
    await does(press(at(8, 15)));
    await Bun.sleep(500);
    expect(await says("#n")).toBe("the next page");
    await does([], true);
    await Bun.sleep(300);
    expect(await says("#count")).toBe("0");
    const before = sites?.elsewhere();
    await does(press(at(7, 30)));
    await does(press(at(7, 30), { modifiers: CONTROL }));
    await Bun.sleep(300);
    expect(await picture()).toMatchObject({ host: "shop.example.com" });
    expect(sites?.elsewhere()).toEqual(before as string[]);
  });
});

describe.skipIf(!canVisit)("a password the platform typed, on a page a person has", () => {
  const has = async (secret: string, target = "#pass") => {
    const its = await handed();
    await its.typeSecret(its.visit, target, secret);
    await its.hold("person");
    return its;
  };

  test("shows as dots, also once the page's own button shows it and wherever the page says it again", async () => {
    // Two values of one length: what shows their letters shows two pictures.
    const [one, two] = await Promise.all([has("correct-horse-1"), has("WWWWWWWWWWWWWWW")]);
    for (const { does } of [one, two]) await does([...press(at(0, 335)), ...press({ x: 700, y: 500 })]);
    expect((await one.picture()).mark).toBe((await two.picture()).mark);
    // And what a person types themselves is there to be seen.
    for (const [{ does }, text] of [
      [one, "aaa"],
      [two, "WWW"],
    ] as const)
      await does([...press(at(1)), { kind: "text", text }]);
    expect((await one.picture()).mark).not.toBe((await two.picture()).mark);
  });

  test("is taken nowhere: no copy, cut, drag or paste of it, nor of a piece", async () => {
    const { does, says } = await has("correct-horse-1");
    await does(press(at(0, 335)));
    const other = () => says("#other");
    const pastes = async () => {
      await does([...press(at(1)), key("v", CONTROL), key("Insert", SHIFT), ...press(at(1), { button: "middle" })]);
      await does([{ kind: "key", type: "keyDown", key: "v", code: "KeyV", text: "v", modifiers: CONTROL }]);
    };
    for (const taking of [key("c", CONTROL), key("x", CONTROL), key("Delete", SHIFT), key("Insert", CONTROL)]) {
      await does([...press(at(0)), key("a", CONTROL), taking]);
      await pastes();
      expect(await other()).toBe("");
    }
    // A piece of the field, and of what the page says of it, dragged to where it could be read.
    for (const from of [at(0, 40), at(2, 40)]) {
      await does(drag(from, { x: from.x + 60, y: from.y }));
      await does(drag({ x: from.x + 20, y: from.y }, at(1)));
      await does(press({ x: from.x, y: from.y }, { clickCount: 2 }));
      await does(drag(from, at(1)));
      expect(await other()).toBe("");
    }
    expect(await says("#said")).toBe("•••");
  });

  test("no key and no wheel takes a piece of it away", async () => {
    const { does, says, run, hold } = await has("correct-horse-1");
    await does(press(at(0, 335)));
    for (const keys of [
      [key("Backspace")],
      [key("Home"), key("Delete")],
      [key("x")],
      [{ kind: "text", text: "x" } as const],
      [key("a", CONTROL), key("Backspace")],
      [key("z", CONTROL)],
    ])
      expect([keys, await does([...press(at(0)), ...keys])]).toEqual([
        keys,
        keys.some((one) => one.kind === "key" && one.key === "z") ? { did: true } : { did: true, kept: true },
      ]);
    expect(await says("#said")).toBe("•••");
    await hold("code");
    expect(await run({ verb: "text", target: "#pass" })).toMatchObject({ refused: { code: "field_masked" } });
  });

  test("a number of it isn't turned by its own arrows", async () => {
    const { does, says } = await has("482913", "#pin");
    expect(await says("#echo")).toBe("•••");
    for (const x of [305, 307, 309]) await does([...press({ x, y: 3 * 40 + 8 }), ...press({ x, y: 3 * 40 + 20 })]);
    await does([
      ...press(at(3)),
      { kind: "mouse", type: "mouseWheel", ...at(3), deltaY: 100 },
      key("ArrowUp"),
      key("ArrowDown"),
      key("ArrowDown"),
    ]);
    expect(await says("#echo")).toBe("•••");
  });
});

describe.skipIf(!canVisit)("how long it is held", () => {
  const clock = () => {
    let now = Date.now();
    return { now: () => now, later: (ms: number) => (now += ms) };
  };
  const isThere = async ({ hold }: Handed, by: VisitHolder) => hold(by);

  test("a day while nobody or an agent has it, and the code's own time stands still", async () => {
    const time = clock();
    const its = await handed({ now: time.now });
    for (const by of ["nobody", "agent"] as const) {
      expect(await isThere(its, by)).toEqual({ held: true });
      time.later(APP_HAND_OFF_MS / 3);
      expect(await isThere(its, by)).toEqual({ held: true });
    }
    await its.hold("code");
    expect(await its.run({ verb: "waitFor", target: "#pass" } as VisitCommand)).toEqual({ value: null });
    time.later(APP_VISIT_MS);
    expect(await isThere(its, "nobody")).toMatchObject({ held: false });
    const other = await handed({ now: time.now });
    await other.hold("nobody");
    time.later(APP_HAND_OFF_MS + 2 * 60 * 60_000);
    expect(await isThere(other, "nobody")).toEqual({ held: false, reason: "time" });
  });

  test("a person who does nothing has it as long as an idle Visit, however long they look", async () => {
    const time = clock();
    const its = await handed({ now: time.now });
    await its.hold("person");
    time.later(APP_VISIT_IDLE_MS - 1000);
    await its.does(press(at(5, 30)));
    time.later(APP_VISIT_IDLE_MS - 1000);
    expect(await its.look()).toMatchObject({ look: {} });
    time.later(2000);
    expect(await isThere(its, "person")).toEqual({ held: false, reason: "idle" });
    expect(await its.look()).toEqual({ gone: true });
    expect(await its.does([]).catch(errorOf)).toEqual({ gone: true } as never);
  });

  test("one that was handed over is the last to make way for an agent's browser", () => {
    const one = (lastUsed: number, by?: VisitHolder) => ({
      app: "a",
      asked: 0,
      lastUsed,
      ...(by ? { held: { by } } : {}),
    });
    const [person, waits, code] = [one(1, "person"), one(2, "nobody"), one(3)];
    expect(firstToGo([person, waits, code], () => true)).toBe(code);
    expect(firstToGo([person, waits], () => true)).toBe(waits);
    expect(firstToGo([person], () => true)).toBe(person);
  });
});
const errorOf = (error: unknown) => error;
