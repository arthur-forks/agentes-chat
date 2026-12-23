import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import type { ChartSpec } from "@agenteschat/app-kit/chart";
import type { TableSort } from "@agenteschat/app-kit/table";
import type { WidgetSpec } from "@agenteschat/ui/widgets/spec";
import { cleanup } from "@testing-library/react";
import { useState } from "react";
import { Button, Empty } from "../src";
import { Chart } from "../src/pieces/chart";
import { DateInput } from "../src/pieces/date";
import { Table } from "../src/pieces/table";
import { askedFor, body, press, show } from "./around";

afterEach(cleanup);

/** Whatever a page may draw is a spec the dashboards' painter takes: the compiler holds it. */
export const drawn = (spec: ChartSpec): WidgetSpec => spec;

describe("Chart", () => {
  test("one that breaks the painter's rules draws nothing, and the app's log says why", async () => {
    const spec: ChartSpec = { kind: "bars", labels: ["Mon", "Tue"], values: [1] };
    const { host } = await show(() => <Chart label="Week" spec={spec} empty={<Empty title="Nothing yet" />} />);
    expect(body().getByRole("figure", { name: "Week" }).textContent).toBe("Nothing yet");
    const [[report]] = askedFor(host, "report") as [[{ message: string }]];
    expect(report.message).toStartWith('Chart "Week": ');
  });

  test("one with no points yet is no mistake", async () => {
    const spec: ChartSpec = { kind: "line", labels: [], values: [] };
    const { host } = await show(() => <Chart label="Week" spec={spec} empty={<Empty title="Nothing yet" />} />);
    expect(body().getByText("Nothing yet")).toBeTruthy();
    expect(askedFor(host, "report")).toEqual([]);
  });
});

test("Table asks for an order in the kit's words, and hands over the picked rows", async () => {
  const rows = [
    { id: "a", name: "Ana" },
    { id: "b", name: "Bruno" },
  ];
  const asked: TableSort[] = [];
  const handed: { name: string }[] = [];
  function Orders() {
    const [picked, setPicked] = useState<string[]>([]);
    return (
      <Table
        label="Orders"
        rows={rows}
        rowId={(o) => o.id}
        columns={[{ id: "name", title: "Client", sorts: "desc", hint: "Who asked", cell: (o) => o.name }]}
        sort={{ by: "name", order: "desc" }}
        onSort={(sort) => asked.push(sort)}
        selection={{
          value: picked,
          onChange: setPicked,
          nameOf: (o) => o.name,
          actions: (some) => <Button onPress={() => void handed.push(...some)}>Hand over</Button>,
        }}
      />
    );
  }
  await show(Orders);
  await press(body().getByRole("button", { name: "Client" }));
  expect(asked).toEqual([{ by: "name", order: "asc" }]);
  expect(body().getByRole("button", { name: "About Client" })).toBeTruthy();
  await press(body().getByRole("checkbox", { name: "Select Bruno" }));
  await press(body().getByRole("button", { name: "Hand over" }));
  expect(handed.map((o) => o.name)).toEqual(["Bruno"]);
});

test("DateInput writes the day in the viewer's language, and can be cleared where the page lets it", async () => {
  const picked: (string | null)[] = [];
  await show(() => <DateInput label="Pickup" value="2026-11-10" clears onChange={(day) => picked.push(day)} />, {
    language: "pt-BR",
  });
  const trigger = body().getByRole("button", { name: /^Pickup: 10 de nov/ });
  expect(trigger.textContent).toMatch(/nov/);
  await press(trigger);
  await press(await body().findByRole("button", { name: /12 de novembro/ }));
  expect(picked).toEqual(["2026-11-12"]);
  await press(trigger);
  await press(body().getByRole("button", { name: "Remove the date" }));
  expect(picked).toEqual(["2026-11-12", null]);
});
