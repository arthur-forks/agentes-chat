import { afterEach, describe, expect, jest, setSystemTime, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { cleanup, fireEvent } from "@testing-library/react";
import { act, useState } from "react";
import { Table } from "../src/pieces/table";
import { Person, PersonPicker, Thing } from "../src/pieces/things";
import type { NameAsk } from "../src/wire";
import { askedFor, body, press, settle, show, type } from "./around";

afterEach(cleanup);

const names = {
  "person u_bia": { name: "Bia Lima", handle: "bia", picture: "UklG" },
  "person u_caio": { name: "Caio Reis", handle: "caio" },
  "channel c_1": { name: "orders" },
  "file f_1": { name: "menu.pdf" },
  "wiki w_1": { name: "How we bake" },
  "task t_1": { name: "Buy flour" },
};

describe("Person", () => {
  test("stands by their photo, or their initials, and their name, and opens their conversation", async () => {
    const { host } = await show(
      () => (
        <>
          <Person id="u_bia" />
          <Person id="u_caio" />
        </>
      ),
      { names },
    );
    expect(document.querySelector("img")?.getAttribute("src")).toBe("data:image/webp;base64,UklG");
    expect(body().getByText("CR")).toBeTruthy();
    await press(body().getByRole("button", { name: "Bia Lima" }));
    expect(askedFor(host, "open")).toEqual([["person", "u_bia"]]);
  });

  test("one the page may not know is Someone, with no letters of theirs", async () => {
    await show(() => <Person id="u_dora" />, { names });
    expect(body().getByRole("button").textContent).toBe("Someone");
  });
});

describe("Thing", () => {
  test("is called by its name and opens in the product, each kind", async () => {
    const { host } = await show(
      () => (
        <>
          <Thing kind="channel" id="c_1" />
          <Thing kind="file" id="f_1" />
          <Thing kind="wiki" id="w_1" />
          <Thing kind="task" id="t_1" />
        </>
      ),
      { names },
    );
    expect(
      body()
        .getAllByRole("button")
        .map((one) => one.textContent),
    ).toEqual(["orders", "menu.pdf", "How we bake", "Buy flour"]);
    await press(body().getByRole("button", { name: "Buy flour" }));
    expect(askedFor(host, "open")).toEqual([["task", "t_1"]]);
  });

  test("what the app may not read says only what kind of thing it is, and still opens for whoever may see it", async () => {
    const { host } = await show(() => (
      <>
        <Thing kind="channel" id="c_9" />
        <Thing kind="file" id="f_9" />
        <Thing kind="wiki" id="w_9" />
        <Thing kind="task" id="t_9" />
      </>
    ));
    expect(
      body()
        .getAllByRole("button")
        .map((one) => one.textContent),
    ).toEqual(["A channel", "A file", "A wiki page", "A task"]);
    await press(body().getByRole("button", { name: "A channel" }));
    expect(askedFor(host, "open")).toEqual([["channel", "c_9"]]);
  });

  test("nothing is said of one until the host answered", async () => {
    let answer = (_: unknown) => {};
    await show(() => <Thing kind="channel" id="c_1" />, { lookup: () => new Promise((done) => (answer = done)) });
    expect(body().getByRole("button").textContent).toMatch(/^Loading/);
    expect(
      body()
        .getByRole("button", { name: /Loading/ })
        .getAttribute("aria-busy"),
    ).toBe("true");
    await act(async () => answer([{ name: "orders" }]));
    expect(body().getByRole("button", { name: "orders" })).toBeTruthy();
  });

  test("in a table whose rows open, one in a cell opens itself and not the row, and one that doesn't open is only words", async () => {
    const opened: string[] = [];
    const { host } = await show(
      () => (
        <Table
          label="Orders"
          rows={[{ id: "o1", room: "c_1", task: "t_1" }]}
          rowId={(row) => row.id}
          columns={[
            { id: "room", title: "Room", cell: (row) => <Thing kind="channel" id={row.room} opens={false} /> },
            { id: "task", title: "Task", cell: (row) => <Thing kind="task" id={row.task} /> },
          ]}
          onOpen={(row) => opened.push(row.id)}
        />
      ),
      { names },
    );
    await press(body().getByRole("button", { name: "Buy flour" }));
    expect([opened, askedFor(host, "open")]).toEqual([[], [["task", "t_1"]]]);
    await press(body().getByRole("button", { name: "orders" }));
    expect([opened, askedFor(host, "open")]).toEqual([["o1"], [["task", "t_1"]]]);
  });
});

describe("what is asked of the host", () => {
  test("a list of 120 people is three questions, two at a time, and one shown twice is asked for once", async () => {
    let going = 0;
    let most = 0;
    const lookup = async (ask: NameAsk) => {
      most = Math.max(most, ++going);
      await new Promise((done) => setTimeout(done, 1));
      going--;
      return "things" in ask ? ask.things.map(({ id }) => ({ name: `Person ${id}` })) : null;
    };
    const ids = Array.from({ length: 120 }, (_, i) => `u${i}`);
    const { host } = await show(() => [...ids, "u0"].map((id, i) => <Person key={`${id} ${String(i)}`} id={id} />), {
      lookup,
    });
    await settle(30);
    const asks = askedFor(host, "lookup") as [{ things: unknown[] }][];
    expect(asks.map(([{ things }]) => things.length)).toEqual([50, 50, 20]);
    expect(most).toBe(2);
    expect(body().getByText("Person u119")).toBeTruthy();
    expect(body().getAllByText("Person u0")).toHaveLength(2);
  });

  test("once an app that was paused runs again, what had no name is asked for again", async () => {
    let paused = true;
    const { host } = await show(() => <Thing kind="channel" id="c_1" />, {
      standing: { state: "paused" },
      lookup: () => [paused ? null : { name: "orders" }],
    });
    expect(body().getByText("A channel")).toBeTruthy();
    paused = false;
    await act(async () => host.say({ type: "standing", standing: { state: "live" } }));
    expect(body().getByText("orders")).toBeTruthy();
  });

  test("a host that could not say is asked again after a while, for each of a long list", async () => {
    jest.useFakeTimers();
    const pass = (ms: number) => act(async () => void jest.advanceTimersByTime(ms));
    let able = false;
    const lookup = (ask: NameAsk) => (able && "things" in ask ? ask.things.map(({ id }) => ({ name: id })) : null);
    const ids = Array.from({ length: 220 }, (_, i) => `channel ${String(i)}`);
    try {
      await show(() => ids.map((id) => <Thing key={id} kind="channel" id={id} />), { lookup });
      await pass(0);
      expect(body().getAllByText("A channel")).toHaveLength(220);
      able = true;
      await pass(2_100);
      expect(body().queryAllByText("A channel")).toEqual([]);
    } finally {
      jest.useRealTimers();
    }
  });

  test("what had no name is asked for again once the person comes back to the page", async () => {
    let lent = false;
    const { host } = await show(() => <Thing kind="channel" id="c_1" />, {
      lookup: () => [lent ? { name: "orders" } : null],
    });
    lent = true;
    await act(async () => window.dispatchEvent(new Event("pointerdown")));
    // Right after, nothing can have changed.
    expect(askedFor(host, "lookup")).toHaveLength(1);
    const now = Date.now();
    setSystemTime(now + 6_000);
    await act(async () => window.dispatchEvent(new Event("pointerdown")));
    setSystemTime();
    expect(body().getByText("orders")).toBeTruthy();
  });

  test("a host that could not say is asked again by the next that shows it", async () => {
    let more = () => {};
    let able = false;
    const { host } = await show(
      () => {
        const [two, setTwo] = useState(false);
        more = () => setTwo(true);
        return (
          <>
            <Thing kind="channel" id="c_1" />
            {two && <Thing kind="channel" id="c_1" />}
          </>
        );
      },
      { lookup: () => (able ? [{ name: "orders" }] : null) },
    );
    expect(body().getAllByText("A channel")).toHaveLength(1);
    able = true;
    await act(async () => more());
    expect(body().getAllByText("orders")).toHaveLength(2);
    expect(askedFor(host, "lookup")).toHaveLength(2);
  });
});

describe("PersonPicker", () => {
  const pickIn = (start: Parameters<typeof show>[1], first: string | null = null) =>
    show(() => {
      const [who, setWho] = useState(first);
      return (
        <>
          <PersonPicker label="Who bakes it" value={who} onChange={setWho} />
          <p>picked {who}</p>
        </>
      );
    }, start);
  const open = () => press(body().getByRole("combobox", { name: "Who bakes it" }));
  const listed = () =>
    body()
      .queryAllByRole("option")
      .map((one) => one.textContent);

  test("asks for nobody until it opens, then offers the people the app is open to", async () => {
    const { host } = await pickIn({ names });
    expect(askedFor(host, "lookup")).toEqual([]);
    await open();
    await settle(5);
    expect(listed()).toEqual(["Bia Lima", "CRCaio Reis"]);
    await press(body().getByRole("option", { name: /Caio Reis/ }));
    expect(body().getByText("picked u_caio")).toBeTruthy();
    expect(body().getByRole("combobox", { name: "Who bakes it" }).textContent).toContain("Caio Reis");
  });

  test("where not everyone came, what is typed asks for more, once the person stopped typing", async () => {
    const lookup = (ask: NameAsk) =>
      "things" in ask
        ? []
        : ask.people
          ? { people: [{ id: "u_zoe", name: "Zoé Alves" }], more: false }
          : { people: [{ id: "u_bia", name: "Bia Lima" }], more: true };
    const { host } = await pickIn({ lookup });
    await open();
    await settle(5);
    const field = body().getByRole("combobox", { name: "Search" });
    await type(field, "z");
    await type(field, "zo");
    expect(body().queryByText(/Nothing found/)).toBeNull();
    await settle(230);
    expect(askedFor(host, "lookup")).toEqual([[{ people: "" }], [{ people: "zo" }]]);
    expect(listed()).toEqual(["ZAZoé Alves"]);
    fireEvent.keyDown(field, { key: "Enter" });
    expect(body().getByText("picked u_zoe")).toBeTruthy();
  });

  test("what is typed before everyone came leaves everyone there, and waits for nobody after", async () => {
    let slow = 0;
    const lookup = async (ask: NameAsk) => {
      if ("things" in ask) return [];
      await new Promise((done) => setTimeout(done, slow));
      const all = [
        { id: "u_bia", name: "Bia Lima" },
        { id: "u_zoe", name: "Zoé Alves" },
      ];
      return { people: ask.people ? all.slice(1) : all, more: false };
    };
    slow = 220;
    await pickIn({ lookup });
    await open();
    const field = body().getByRole("combobox", { name: "Search" });
    await type(field, "zo");
    await settle(480);
    await type(field, "");
    expect(listed()).toEqual(["BLBia Lima", "ZAZoé Alves"]);
    // Everyone is here: nobody else comes for this, though the list is read again as it opens.
    await type(field, "nobody");
    await settle(260);
    expect(body().getByText(/Nothing found/)).toBeTruthy();
  });

  test("people are found by their name or handle, and never by the letters of an id", async () => {
    await pickIn({
      names: {
        "person zq7": { name: "Bia Lima", handle: "bia" },
        "person u_2": { name: "Caio Reis", handle: "zqueiroz" },
      },
    });
    await open();
    await settle(5);
    await type(body().getByRole("combobox", { name: "Search" }), "zq");
    expect(listed()).toEqual(["CRCaio Reis"]);
  });

  test("opening the list and pressing Enter keeps who was picked, though others come first by name", async () => {
    await pickIn({ names: { "person u_1": { name: "Ana Reis" }, "person u_2": { name: "Bia Lima" } } }, "u_2");
    await open();
    await settle(5);
    expect(listed()).toHaveLength(2);
    fireEvent.keyDown(body().getByRole("combobox", { name: "Search" }), { key: "Enter" });
    expect(body().getByText("picked u_2")).toBeTruthy();
  });

  test("when the people can't be had it says so, and tries again when asked", async () => {
    let able = false;
    await pickIn({
      lookup: () => (able ? { people: [{ id: "u_1", name: "Ana Reis" }], more: false } : null),
    });
    await open();
    await settle(5);
    expect(body().getByText(/Couldn't load this/)).toBeTruthy();
    able = true;
    await press(body().getByRole("button", { name: "Try again" }));
    await settle(5);
    expect(listed()).toEqual(["ARAna Reis"]);
  });

  test("who was picked is named before the list ever opens, and Someone once the app isn't open to them", async () => {
    await pickIn({ names }, "u_bia");
    expect(body().getByRole("combobox", { name: "Who bakes it" }).textContent).toBe("Bia Lima");
    cleanup();
    await pickIn({ names }, "u_gone");
    expect(body().getByRole("combobox", { name: "Who bakes it" }).textContent).toBe("Someone");
  });

  test("two of the same name are told apart", async () => {
    await pickIn({
      names: { "person u_1": { name: "Ana Reis", handle: "ana" }, "person u_2": { name: "Ana Reis", handle: "ana.r" } },
    });
    await open();
    await settle(5);
    expect(listed()).toEqual(["ARAna Reis @ana", "ARAna Reis @ana.r"]);
  });
});
