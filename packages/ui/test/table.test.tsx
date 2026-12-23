import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "../testing/dom";

setupDom();

import { act, cleanup, fireEvent, render, within } from "@testing-library/react";
import { useState } from "react";
import { Button, Table, type TableColumn, type TableProps, type TableSort } from "../src";

afterEach(cleanup);

const body = () => within(document.body);
const click = (el: Element) => act(async () => void fireEvent.click(el));

type Client = { id: string; name: string; city: string; visits: number };
type By = "name" | "visits";
const ANA: Client = { id: "ana", name: "Ana Souza", city: "Recife", visits: 12 };
const JO: Client = { id: "jo", name: "Jo", city: "Lyon", visits: 3 };

const COLUMNS: TableColumn<Client, By>[] = [
  { id: "name", title: "Client", sorts: "asc", width: "wide", cell: (c) => c.name },
  { id: "city", title: "City", cell: (c) => c.city },
  { id: "visits", title: "Visits", sorts: "desc", width: "narrow", align: "end", cell: (c) => c.visits },
];
const table = (over: Partial<TableProps<Client, By>> = {}) => (
  <Table label="Clients" columns={COLUMNS} rows={[ANA, JO]} rowId={(c) => c.id} {...over} />
);
const rowOf = (name: string) => body().getByText(name).closest("tr") as HTMLElement;

describe("Table: rows and sorting", () => {
  test("a named table: its headings, and each row's cells under them", () => {
    render(table());
    const named = body().getByRole("table", { name: "Clients" });
    expect(
      within(named)
        .getAllByRole("columnheader")
        .map((h) => h.textContent),
    ).toEqual(["Client", "City", "Visits"]);
    expect(within(rowOf("Jo")).getByText("Lyon")).toBeTruthy();
  });

  test("a heading asks for its own first order, then the other way; only a column that sorts is a button", async () => {
    const asked: TableSort<By>[] = [];
    const shown = (sort: TableSort<By>) => table({ sort, onSort: (s) => asked.push(s) });
    const view = render(shown({ by: "name", desc: false }));
    const head = (name: string) => body().getByRole("columnheader", { name });
    expect(head("Client").getAttribute("aria-sort")).toBe("ascending");
    expect(within(head("City")).queryByRole("button")).toBeNull();
    // Numbers start with the largest: the column says so.
    await click(within(head("Visits")).getByRole("button"));
    expect(asked.at(-1)).toEqual({ by: "visits", desc: true });
    view.rerender(shown({ by: "visits", desc: true }));
    expect(head("Visits").getAttribute("aria-sort")).toBe("descending");
    await click(within(head("Visits")).getByRole("button"));
    expect(asked.at(-1)).toEqual({ by: "visits", desc: false });
  });
});

describe("Table: a row that opens", () => {
  test("its first cell is a button that opens it, and so does a press anywhere on the row", async () => {
    const opened: string[] = [];
    render(table({ onOpen: (c) => opened.push(c.id) }));
    // Found by its name, as the keys and a screen reader reach it. One press opens once.
    await click(body().getByRole("button", { name: "Ana Souza" }));
    expect(opened).toEqual(["ana"]);
    await click(body().getByText("Lyon"));
    expect(opened).toEqual(["ana", "jo"]);
  });

  test("a control in a cell does its own thing, and words being picked to copy open nothing", async () => {
    const opened: string[] = [];
    let called = 0;
    const call: TableColumn<Client, By> = {
      id: "call",
      title: "Phone",
      cell: (c) => (
        <button type="button" onClick={() => called++}>
          Call {c.name}
        </button>
      ),
    };
    render(table({ columns: [...COLUMNS, call], onOpen: (c) => opened.push(c.id) }));
    await click(body().getByRole("button", { name: "Call Jo" }));
    expect(called).toBe(1);
    const city = body().getByText("Lyon");
    document.getSelection()?.selectAllChildren(city);
    await click(city);
    expect(opened).toEqual([]);
    document.getSelection()?.removeAllRanges();
  });

  test("a table whose rows don't open has no button in them", () => {
    render(table());
    expect(body().queryAllByRole("button")).toEqual([]);
  });
});

describe("Table: a row as a card, on a narrow screen", () => {
  const MANY: TableColumn<Client, By>[] = [
    { id: "name", title: "Client", sorts: "asc", cell: (c) => c.name },
    { id: "city", title: "City", cell: (c) => c.city },
    { id: "plan", title: "Plan", cell: () => "Monthly" },
    { id: "phone", title: "Phone", cell: () => "555 0100" },
    { id: "since", title: "Since", cell: () => "2024" },
    { id: "visits", title: "Visits", sorts: "desc", cell: (c) => `${c.visits} visits` },
  ];
  /** The names of the columns a card shows, and the line that says how many it leaves for the row's own page. */
  const card = (name: string) => {
    const cells = [...rowOf(name).querySelectorAll("td")];
    return {
      shown: cells.filter((c) => !c.hasAttribute("data-inside")).flatMap((c) => c.getAttribute("data-column") ?? []),
      more: rowOf(name).querySelector(".ac-table__inside")?.textContent,
    };
  };

  test("the title, three more, then how many are inside", () => {
    render(table({ columns: MANY, onOpen: () => {} }));
    expect(card("Jo")).toEqual({ shown: ["name", "city", "plan", "phone"], more: "2 more inside" });
  });

  test("the column the rows are sorted by is never one of those left inside", () => {
    render(table({ columns: MANY, onOpen: () => {}, sort: { by: "visits", desc: true }, onSort: () => {} }));
    expect(card("Jo")).toEqual({ shown: ["name", "city", "plan", "visits"], more: "2 more inside" });
  });

  test("a row that doesn't open has no inside: its card shows every column", () => {
    render(table({ columns: MANY }));
    expect(card("Jo")).toEqual({ shown: MANY.map((c) => c.id), more: undefined });
  });

  test("with no headings to press, a menu picks the column, in its own first order, and the order", async () => {
    const asked: TableSort<By>[] = [];
    render(table({ columns: MANY, sort: { by: "name", desc: false }, onSort: (s) => asked.push(s) }));
    const choose = async (name: string) => {
      const trigger = body().getByRole("button", { name: "Sort by: Client" });
      await act(async () => void fireEvent.keyDown(trigger, { key: "Enter" }));
      await click(body().getByRole("menuitemradio", { name }));
    };
    await choose("Visits");
    expect(asked.at(-1)).toEqual({ by: "visits", desc: true });
    await choose("Descending");
    expect(asked.at(-1)).toEqual({ by: "name", desc: true });
  });

  test("rows in no column's order yet can still be put in one", async () => {
    const asked: TableSort<By>[] = [];
    render(table({ columns: MANY, onSort: (s) => asked.push(s) }));
    await act(async () => void fireEvent.keyDown(body().getByRole("button", { name: "Sort by" }), { key: "Enter" }));
    expect(body().queryByRole("menuitemradio", { name: "Descending" })).toBeNull();
    await click(body().getByRole("menuitemradio", { name: "Visits" }));
    expect(asked).toEqual([{ by: "visits", desc: true }]);
  });
});

describe("Table: many rows, and none", () => {
  const clients = (n: number, from = 0) =>
    Array.from({ length: n }, (_, i) => ({ ...JO, id: `c${from + i}`, name: `Client ${from + i + 1}` }));
  const drawn = () => document.querySelectorAll("tbody tr").length;
  const showMore = () => body().queryByRole("button", { name: "Show more" });

  test("a hundred rows are drawn, and Show more draws the next ones it already has before it asks for others", async () => {
    let asked = 0;
    const shown = (rows: Client[], more: boolean) => table({ rows, more, onMore: () => asked++ });
    const view = render(shown(clients(230), true));
    expect(drawn()).toBe(100);
    await click(showMore() as HTMLElement);
    expect([drawn(), asked]).toEqual([200, 0]);
    // The next hundred isn't all here: what is here shows, and the page is asked for the rest.
    await click(showMore() as HTMLElement);
    expect([drawn(), asked]).toEqual([230, 1]);
    // A hundred for that press: thirty that were here and seventy of the new ones. The last rows ask for nothing.
    view.rerender(shown(clients(330), false));
    expect(drawn()).toBe(300);
    await click(showMore() as HTMLElement);
    expect([drawn(), asked]).toEqual([330, 1]);
    expect(showMore()).toBeNull();
  });

  test("another order starts again at its first hundred rows", async () => {
    render(table({ rows: clients(230), sort: { by: "name", desc: false }, onSort: () => {} }));
    await click(showMore() as HTMLElement);
    expect(drawn()).toBe(200);
    await click(within(body().getByRole("columnheader", { name: "Visits" })).getByRole("button"));
    expect(drawn()).toBe(100);
  });

  test("the keys go on from the first new row when the last Show more goes away under them", async () => {
    render(table({ rows: clients(130), onOpen: () => {} }));
    (showMore() as HTMLElement).focus();
    await click(showMore() as HTMLElement);
    expect(showMore()).toBeNull();
    expect(document.activeElement?.textContent).toBe("Client 101");
  });

  test("while the next rows are on their way Show more can't be pressed again", () => {
    render(table({ rows: clients(100), more: true, onMore: () => {}, moreLoading: true }));
    expect((showMore() as HTMLButtonElement).disabled).toBe(true);
  });

  test("with no rows it says so in the caller's words alone: no headings, and no order to pick", () => {
    const none = table({ rows: [], empty: <p>No clients yet</p>, sort: { by: "name", desc: false }, onSort: () => {} });
    const view = render(none);
    expect(body().getByText("No clients yet")).toBeTruthy();
    expect(body().queryByRole("columnheader")).toBeNull();
    expect(body().queryByRole("button", { name: /^Sort by/ })).toBeNull();
    view.rerender(table({ empty: <p>No clients yet</p> }));
    expect(body().queryByText("No clients yet")).toBeNull();
    expect(body().getByRole("columnheader", { name: "City" })).toBeTruthy();
  });
});

describe("Table: picking rows", () => {
  const archived: string[][] = [];
  function Picking({ rows, onOpen }: { rows: Client[]; onOpen?: () => void }) {
    const [picked, onPick] = useState<ReadonlySet<string>>(new Set());
    return table({
      rows,
      onOpen,
      selection: {
        picked,
        onPick,
        nameOf: (c) => c.name,
        actions: (on) => (
          <Button size="sm" onClick={() => archived.push(on.map((c) => c.name))}>
            Archive
          </Button>
        ),
      },
    });
  }
  const bar = () => body().queryByRole("toolbar", { name: "Clients" });
  const box = (name: string) => body().getByRole("checkbox", { name });

  test("a picked row brings the bar with its count and what can be done; Clear puts it away", async () => {
    let opened = 0;
    render(<Picking rows={[ANA, JO]} onOpen={() => opened++} />);
    expect(bar()).toBeNull();
    await click(box("Select Jo"));
    expect(within(bar() as HTMLElement).getByText("1 selected")).toBeTruthy();
    expect(within(bar() as HTMLElement).getByRole("button", { name: "Archive" })).toBeTruthy();
    expect(opened).toBe(0);
    await click(within(bar() as HTMLElement).getByRole("button", { name: "Clear selection" }));
    expect(bar()).toBeNull();
    expect(box("Select Jo").getAttribute("aria-checked")).toBe("false");
  });

  test("select all: in between with some picked, then every row on screen, then none", async () => {
    render(<Picking rows={[ANA, JO]} />);
    const all = () => within(body().getAllByRole("columnheader")[0] as HTMLElement).getByRole("checkbox");
    await click(box("Select Jo"));
    expect(all().getAttribute("aria-checked")).toBe("mixed");
    await click(all());
    expect(within(bar() as HTMLElement).getByText("2 selected")).toBeTruthy();
    await click(all());
    expect(bar()).toBeNull();
  });

  test("a picked row that is gone (closed, filtered out) no longer counts, nor comes back with the next pick", async () => {
    const view = render(<Picking rows={[ANA, JO]} />);
    await click(box("Select Ana Souza"));
    view.rerender(<Picking rows={[JO]} />);
    expect(bar()).toBeNull();
    // Picked before the filter took it away: what is done is done to the row the bar counts alone.
    view.rerender(<Picking rows={[ANA, JO]} />);
    await click(box("Select Jo"));
    view.rerender(<Picking rows={[JO]} />);
    await click(within(bar() as HTMLElement).getByRole("button", { name: "Archive" }));
    expect(archived).toEqual([["Jo"]]);
    await click(box("Select Jo"));
    await click(box("Select Jo"));
    view.rerender(<Picking rows={[ANA, JO]} />);
    expect(within(bar() as HTMLElement).getByText("1 selected")).toBeTruthy();
  });
});
