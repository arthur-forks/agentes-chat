import { afterEach, describe, expect, setSystemTime, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import type { Refusal, ToolOutput } from "@agenteschat/app-kit";
import { act, cleanup } from "@testing-library/react";
import { useCall, useLocale, useRoute, useViewer, useWatch } from "../src";
import { localeOf } from "../src/hooks";
import { SLOW_MS, Watches } from "../src/watches";
import { fakeHost, never, refuse } from "../testing";
import { askedFor, body, press, settle, show } from "./around";

afterEach(cleanup);

const ANA = { id: "12", client: "Ana Souza" };
const JO = { id: "13", client: "Jo Lind" };
const PAUSED = "This app is paused. Nothing can be changed until it is resumed.";

/** Shows a Watch as words, and keeps what it held. */
function reader() {
  const seen: ReturnType<typeof useWatch<"list_orders">>[] = [];
  const Page = () => {
    const orders = useWatch("list_orders", {});
    seen.push(orders);
    return <p>{`${orders.status}: ${orders.data?.map((o) => o.client).join(", ") ?? "nothing"}`}</p>;
  };
  return { Page, last: () => seen.at(-1) as (typeof seen)[number] };
}

describe("useWatch", () => {
  test("holds the answer, and the next one the host sends", async () => {
    const { Page } = reader();
    const { host } = await show(Page, { tools: { list_orders: [ANA] } });
    expect(body().getByText("ok: Ana Souza")).toBeTruthy();
    host.set("list_orders", [ANA, JO]);
    await act(() => host.refresh("list_orders"));
    expect(body().getByText("ok: Ana Souza, Jo Lind")).toBeTruthy();
  });

  test("says it is slow after two seconds, and keeps the last answer through an error until a retry", async () => {
    const { Page, last } = reader();
    const { host } = await show(Page, { tools: { list_orders: never } });
    expect(last().status).toBe("loading");
    await settle(SLOW_MS + 50);
    expect(last().status).toBe("slow");

    host.set("list_orders", [ANA]);
    await act(async () => last().retry());
    await settle();
    host.set("list_orders", refuse("failed", "The app's code failed."));
    await act(() => host.refresh());
    expect(body().getByText("error: Ana Souza")).toBeTruthy();
    expect(last().error?.message).toBe("The app's code failed.");

    host.set("list_orders", [JO]);
    await act(async () => last().retry());
    await settle();
    expect(body().getByText("ok: Jo Lind")).toBeTruthy();
  });

  test("one Watch for one tool and input, whatever draws it, and it ends with the last of them", async () => {
    const Two = () => {
      const one = useWatch("list_orders", { late: true });
      const same = useWatch("list_orders", { late: true });
      return <p>{one.data === same.data && one.status}</p>;
    };
    const { host, view } = await show(Two, { tools: { list_orders: [] } });
    expect(askedFor(host, "watch")).toEqual([["list_orders", { late: true }]]);
    view.unmount();
    await settle(5);
    let heard = 0;
    host.set("list_orders", () => {
      heard += 1;
      return [];
    });
    await host.refresh();
    expect(heard).toBe(0);
  });

  test("two that leave together end the Watch once, and one that comes in between keeps its own", async () => {
    const host = fakeHost({ tools: { list_orders: [ANA] } });
    const watches = new Watches(host);
    const leave = [1, 2].map(() => watches.subscribe("list_orders", {}, () => {}));
    for (const end of leave) end();
    // After the first of the two has ended it, before the second looks.
    const late = Promise.withResolvers<() => void>();
    const { setTimeout: soon } = globalThis;
    const ended = watches.read("list_orders", {});
    soon(() => late.resolve(watches.subscribe("list_orders", {}, () => {})));
    await late.promise;
    await settle(5);
    expect(watches.read("list_orders", {})).not.toBe(ended);
    expect(watches.read("list_orders", {}).status).toBe("ok");
    await host.refresh();
    expect(watches.read("list_orders", {}).data).toEqual([ANA]);
  });

  test("an app that is updating is only slow to the page, and is asked again by the kit", async () => {
    const { Page, last } = reader();
    const { host } = await show(Page, { tools: { list_orders: refuse("updating", "The app is being updated.") } });
    expect([last().status, last().error]).toEqual(["slow", null]);
    host.set("list_orders", [ANA]);
    await settle(1100);
    expect(body().getByText("ok: Ana Souza")).toBeTruthy();
  });

  test("null reads nothing", async () => {
    const Page = () => <p>{useWatch(null).status}</p>;
    const { host } = await show(Page);
    expect(askedFor(host, "watch")).toEqual([]);
  });
});

describe("useCall", () => {
  const without = (id: string) => (orders: ToolOutput<"list_orders">) => orders.filter((o) => o.id !== id);
  const caller = (update = false) => {
    const heard: unknown[] = [];
    const Page = () => {
      const orders = useWatch("list_orders", {});
      const cancel = useCall(
        "cancel_order",
        update ? { update: ({ id }, lay) => lay("list_orders", without(id)) } : undefined,
      );
      return (
        <>
          <p>{`${orders.data?.map((o) => o.client).join(", ")} | ${cancel.pending ? "running" : "still"} | ${cancel.error?.message ?? "fine"} | ${cancel.refused ?? "open"}`}</p>
          {["12", "13"].map((id) => (
            <button
              key={id}
              type="button"
              onClick={() =>
                cancel.run({ id }).then(
                  (v) => heard.push(v),
                  (e: Refusal) => heard.push(e.code),
                )
              }
            >
              {`Cancel ${id}`}
            </button>
          ))}
          <button type="button" onClick={() => void cancel.run({ id: "12" })}>
            Fire
          </button>
          <button type="button" onClick={cancel.reset}>
            Reset
          </button>
        </>
      );
    };
    return { Page, heard };
  };
  const button = (name: string) => body().getByRole("button", { name });
  const says = () => document.querySelector("p")?.textContent;

  test("resolves with the answer, rejects with the refusal and holds it until a reset", async () => {
    const { Page, heard } = caller();
    const { host } = await show(Page, { tools: { list_orders: [ANA], cancel_order: null } });
    await press(button("Cancel 12"));
    host.set("cancel_order", refuse("app_error", "Order 12 already left.", { appCode: "shipped" }));
    await press(button("Cancel 12"));
    expect(heard).toEqual([null, "app_error"]);
    expect(says()).toBe("Ana Souza | still | Order 12 already left. | open");
    await press(button("Reset"));
    expect(says()).toContain("| fine |");
  });

  test("a change shows before it lands, one call at a time, and a refused one is taken back", async () => {
    const { Page } = caller(true);
    const landed: string[] = [];
    let answer = (_: unknown) => {};
    const { host } = await show(Page, {
      tools: {
        list_orders: [ANA, JO],
        cancel_order: ({ id }: { id: string }) => {
          landed.push(id);
          return new Promise((done) => {
            answer = done;
          });
        },
      },
    });
    await press(button("Cancel 12"));
    await press(button("Cancel 13"));
    expect(says()).toStartWith(" | running");
    // The second waits for the first.
    expect(landed).toEqual(["12"]);

    await act(async () => answer(refuse("app_error", "Order 12 already left.")));
    await settle();
    expect(says()).toStartWith("Ana Souza | running");
    expect(landed).toEqual(["12", "13"]);

    // The host sends the fresh rows before it answers, so the row never blinks back.
    host.set("list_orders", [ANA]);
    await act(() => host.refresh());
    await act(async () => answer(null));
    await settle();
    expect(says()).toStartWith("Ana Souza | still");
  });

  test("while the app is Paused it says why, and a refusal the kit handles is said by the kit, not by the page", async () => {
    const { Page } = caller();
    const { host } = await show(Page, {
      tools: {
        list_orders: [ANA],
        cancel_order: refuse("not_lent", "You don't share files with this app.", { what: "files" }),
      },
    });
    await press(button("Fire"));
    await settle();
    expect(says()).toContain("| fine |");
    expect(body().getByText("You don't share files with this app.")).toBeTruthy();
    await press(button("Review"));
    expect(askedFor(host, "review")).toEqual([["files"]]);
    expect(body().queryByText("You don't share files with this app.")).toBeNull();

    await act(async () => host.say({ type: "standing", standing: { state: "paused", reason: "by_person" } }));
    expect(says()).toEndWith(PAUSED);
  });

  test("a tool that only reads runs while the app is Paused", async () => {
    const Page = () => <p>{`${useCall("list_orders").refused} ${useCall("cancel_order").refused}`}</p>;
    await show(Page, { reads: ["list_orders"], standing: { state: "paused" } });
    expect(body().getByText(`null ${PAUSED}`)).toBeTruthy();
  });

  test("an update that throws ends the call and is told to the host", async () => {
    const Page = () => {
      const cancel = useCall("cancel_order", {
        update: (_, lay) =>
          lay("list_orders", () => {
            throw new Error("no such row");
          }),
      });
      const { data } = useWatch("list_orders", {});
      return (
        <button type="button" onClick={() => void cancel.run({ id: "12" })}>
          {`${data?.length} ${cancel.pending}`}
        </button>
      );
    };
    const { host } = await show(Page, { tools: { list_orders: [ANA], cancel_order: null } });
    await press(body().getByRole("button"));
    await settle();
    expect(body().getByRole("button").textContent).toBe("1 false");
    expect(askedFor(host, "report").flat()).toContainEqual(expect.objectContaining({ message: "no such row" }));
  });
});

describe("where the page is, and who looks", () => {
  test("useRoute moves through the host and hears the new route", async () => {
    const Page = () => {
      const { route, go, back } = useRoute();
      const { name, level } = useViewer();
      return (
        <>
          <p>{`${name} (${level}) at ${route}`}</p>
          <button type="button" onClick={() => go("/orders/12")}>
            Open
          </button>
          <button type="button" onClick={() => back("/orders")}>
            Back
          </button>
        </>
      );
    };
    await show(Page, { route: "/orders/12" });
    // Opened straight on a record: there is nothing to step back to.
    await press(body().getByRole("button", { name: "Back" }));
    expect(body().getByText("Ana Souza (use) at /orders")).toBeTruthy();
    await press(body().getByRole("button", { name: "Open" }));
    await press(body().getByRole("button", { name: "Back" }));
    expect(body().getByText("Ana Souza (use) at /orders")).toBeTruthy();
  });

  test("useLocale writes in the viewer's language, and the page reads in the app's direction", async () => {
    const Page = () => {
      const { language, dir, number } = useLocale();
      return <p>{`${language} ${dir} ${number(1234.5, { digits: 2 })}`}</p>;
    };
    const { view } = await show(Page, { language: "pt-BR", appLanguage: "ar" });
    expect(body().getByText("pt-BR rtl 1.234,50")).toBeTruthy();
    expect([document.documentElement.dir, document.documentElement.lang]).toEqual(["rtl", "ar"]);
    view.unmount();
  });

  test("a day alone is that day everywhere, a moment that isn't one is empty, and time away is in words", () => {
    const { date, time, when, number } = localeOf("en", "ltr");
    expect(date("2026-11-10")).toBe("Nov 10, 2026");
    expect([date("soon"), time(Number.NaN), when("")]).toEqual(["", "", ""]);
    setSystemTime(new Date("2026-11-10T12:00:00Z"));
    try {
      expect(when("2026-11-10T08:30:00Z")).toBe("3 hours ago");
      expect(when("2026-11-12T12:00:00Z")).toBe("in 2 days");
      expect(when("2026-11-10T12:00:20Z")).toBe("now");
    } finally {
      setSystemTime();
    }
    expect([number(0.256, { unit: "percent" }), number(12, { currency: "BRL" })]).toEqual(["26%", "R$12.00"]);
  });
});
