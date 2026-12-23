import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { act, cleanup, fireEvent } from "@testing-library/react";
import { type ComponentType, useState } from "react";
import {
  Button,
  Card,
  Checkbox,
  ChipsInput,
  Confirm,
  Dialog,
  Disclosure,
  Empty,
  Field,
  Form,
  ListAndPage,
  ListRow,
  Markdown,
  Menu,
  MenuItem,
  NavTabs,
  NumberInput,
  Page,
  Popover,
  Segmented,
  StepTrack,
  TextInput,
  useCall,
  useWatch,
  WatchView,
} from "../src";
import { numberFrom } from "../src/parts/filling";
import { never, refuse } from "../testing";
import { askedFor, body, press, settle, show, type } from "./around";

afterEach(cleanup);

const PAUSED = { type: "standing", standing: { state: "paused" } } as const;
const PAUSED_WORDS = "This app is paused. Nothing can be changed until it is resumed.";
const button = (name: string) => body().getByRole("button", { name });

describe("what a part lets through", () => {
  test("no style, DOM event, data or aria of the page's own reaches the element", async () => {
    const Loose = Button as ComponentType<Record<string, unknown>>;
    const LooseRow = ListRow as ComponentType<{ title: string; onPress: () => void }>;
    let pressed = 0;
    const extra = { style: { color: "red" }, onClick: () => pressed++, "data-x": "1", "aria-hidden": true, id: "x" };
    await show(() => (
      <>
        <Loose {...extra}>Save</Loose>
        <LooseRow {...extra} title="Order 12" onPress={() => {}} />
      </>
    ));
    for (const el of [button("Save"), button("Order 12").closest(".app-item") as Element]) {
      await press(el);
      expect(["style", "data-x", "aria-hidden", "id"].filter((a) => el.hasAttribute(a))).toEqual([]);
    }
    expect(pressed).toBe(0);
  });

  test("handlers hand values, never an event", async () => {
    const got: unknown[] = [];
    await show(() => (
      <>
        <Button onPress={(...args: unknown[]) => got.push(args)}>Save</Button>
        <TextInput label="Name" value="" onChange={(v) => got.push(v)} />
        <Checkbox value={false} onChange={(v) => got.push(v)}>
          Late
        </Checkbox>
        <Checkbox label="All" value="some" onChange={(v) => got.push(v)} />
      </>
    ));
    await press(button("Save"));
    await type(body().getByRole("textbox", { name: "Name" }), "Ana");
    await press(body().getByRole("checkbox", { name: "Late" }));
    await press(body().getByRole("checkbox", { name: "All" }));
    expect(got).toEqual([[], "Ana", true, true]);
  });
});

describe("a part built on a call", () => {
  const ran: string[] = [];
  const Calls = () => {
    const cancel = useCall("cancel_order");
    const [asking, setAsking] = useState(false);
    return (
      <Page title="Order 12">
        <Button call={cancel} onPress={() => void cancel.run({ id: "button" })}>
          Cancel
        </Button>
        <Menu title="More">
          <MenuItem call={cancel} onPress={() => void cancel.run({ id: "menu" })}>
            Cancel from here
          </MenuItem>
        </Menu>
        <Form submit="Send" call={cancel} onSubmit={() => void cancel.run({ id: "form" })}>
          <Field label="Why">
            <TextInput value="" onChange={() => {}} />
          </Field>
        </Form>
        <Button onPress={() => setAsking(true)}>Ask</Button>
        <Confirm
          open={asking}
          onClose={() => setAsking(false)}
          title="Cancel order 12?"
          action="Cancel it"
          variant="danger"
          call={cancel}
          onPress={() => cancel.run({ id: "confirm" }).then(() => setAsking(false))}
        />
      </Page>
    );
  };
  const start = {
    tools: {
      cancel_order: ({ id }: { id: string }) => {
        ran.push(id);
        return null;
      },
    },
  };
  afterEach(() => void ran.splice(0));

  test("runs it, and shows it running", async () => {
    let end = (_: unknown) => {};
    await show(Calls, { tools: { cancel_order: () => new Promise((done) => (end = done)) } });
    await press(button("Cancel"));
    expect(button("Cancel").getAttribute("aria-busy")).toBe("true");
    await act(async () => end(null));
    await settle();
    expect(button("Cancel").getAttribute("aria-busy")).not.toBe("true");
  });

  test("while the app is Paused each is locked with the reason, and runs nothing", async () => {
    const { host } = await show(Calls, start);
    await act(async () => host.say(PAUSED));
    await press(button("Cancel"));
    await act(async () => void fireEvent.submit(document.querySelector("form") as Element));
    const locked = [...document.querySelectorAll(`button[aria-description="${PAUSED_WORDS}"]`)];
    expect(locked.map((b) => b.textContent)).toEqual(["Cancel", "Send"]);

    await act(async () => void fireEvent.pointerDown(button("More"), { button: 0, pointerType: "mouse" }));
    await settle();
    const item = body().getByRole("menuitem", { name: /Cancel from here/ });
    expect(item.getAttribute("aria-disabled")).toBe("true");
    expect(item.textContent).toContain(PAUSED_WORDS);
    expect(ran).toEqual([]);
  });

  test("a form sends on Enter, and keeps what the app refused over its buttons", async () => {
    const { host } = await show(Calls, start);
    await act(async () => void fireEvent.submit(document.querySelector("form") as Element));
    expect(ran).toEqual(["form"]);
    host.set("cancel_order", refuse("app_error", "Order 12 already left."));
    await act(async () => void fireEvent.submit(document.querySelector("form") as Element));
    await settle();
    expect(body().getAllByText("Order 12 already left.").length).toBeGreaterThan(0);
  });

  test("a confirm stays open over a refusal, and closes once the page says so", async () => {
    const { host } = await show(Calls, { tools: { cancel_order: refuse("app_error", "Order 12 already left.") } });
    await press(button("Ask"));
    await press(button("Cancel it"));
    await settle();
    expect(body().getByRole("dialog", { name: "Cancel order 12?" }).textContent).toContain("Order 12 already left.");
    host.set("cancel_order", null);
    await press(button("Cancel it"));
    await settle(400);
    expect(body().queryByRole("dialog")).toBeNull();
  });
});

describe("WatchView", () => {
  const Orders = () => {
    const orders = useWatch("list_orders", {});
    return (
      <WatchView watch={orders} empty={<Empty title="No orders yet" />}>
        {(list) => <p>{list.map((o) => o.client).join(", ")}</p>}
      </WatchView>
    );
  };
  const ANA = [{ id: "12", client: "Ana Souza" }];

  test("on its way, slow, then the answer", async () => {
    const { host } = await show(Orders, { tools: { list_orders: never } });
    expect(body().getByLabelText("Loading…")).toBeTruthy();
    await settle(2050);
    expect(body().getByText("Still loading")).toBeTruthy();
    host.set("list_orders", ANA);
    await act(() => host.refresh());
    expect(body().getByText("Ana Souza")).toBeTruthy();
    expect(body().queryByText("Still loading")).toBeNull();
  });

  test("a failed read keeps the last answer, and tries again", async () => {
    const { host } = await show(Orders, { tools: { list_orders: ANA } });
    host.set("list_orders", refuse("timed_out", "This took too long.", { retryable: true }));
    await act(() => host.refresh());
    expect([!!body().getByText("Ana Souza"), !!body().getByText("This took too long.")]).toEqual([true, true]);
    host.set("list_orders", []);
    await press(button("Try again"));
    await settle();
    expect(body().getByText("No orders yet")).toBeTruthy();
  });

  test("what wasn't lent reads Not shown, with the way to lend it", async () => {
    const { host } = await show(Orders, {
      tools: { list_orders: refuse("not_lent", "You don't share files with this app.", { what: "files" }) },
    });
    expect(body().getByText("Not shown")).toBeTruthy();
    await press(button("Review"));
    expect(askedFor(host, "review")).toEqual([["files"]]);
  });
});

describe("over the page", () => {
  const Over = () => {
    const [open, setOpen] = useState(false);
    const [second, setSecond] = useState(false);
    return (
      <>
        <Button onPress={() => setOpen(true)}>Edit</Button>
        <Dialog open={open} onClose={() => setOpen(false)} title="Edit order 12">
          <Button onPress={() => setSecond(true)}>Remove</Button>
        </Dialog>
        <Confirm
          open={second}
          onClose={() => setSecond(false)}
          title="Remove it?"
          action="Remove it"
          onPress={() => {}}
        />
      </>
    );
  };

  test("the window dims with the first dialog and clears with the last, and the host's word closes them all", async () => {
    const { host } = await show(Over);
    await press(button("Edit"));
    await press(button("Remove"));
    expect(askedFor(host, "dim")).toEqual([[true]]);
    await press(button("Cancel"));
    await settle(400);
    expect(askedFor(host, "dim")).toEqual([[true]]);

    await press(button("Remove"));
    await act(async () => host.say({ type: "undim" }));
    await settle(400);
    expect(body().queryByRole("dialog")).toBeNull();
    expect(askedFor(host, "dim")).toEqual([[true], [false]]);
  });

  test("a dialog the page never lets go of closes all the same, and opens again once the page does", async () => {
    let asked = 0;
    const Stuck = () => {
      const [open, setOpen] = useState(false);
      return (
        <>
          <Dialog open={open} onClose={() => asked++} title="Edit order 12" />
          <ListRow title="Let go" onPress={() => setOpen(false)} />
          <ListRow title="Open" onPress={() => setOpen(true)} />
        </>
      );
    };
    const { host } = await show(Stuck);
    await press(button("Open"));
    expect(body().getByRole("dialog")).toBeTruthy();
    await act(async () => void fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" }));
    await settle(400);
    expect(body().queryByRole("dialog")).toBeNull();
    expect(asked).toBe(1);
    expect(askedFor(host, "dim")).toEqual([[true], [false]]);
    await press(button("Let go"));
    await press(button("Open"));
    expect(body().getByRole("dialog")).toBeTruthy();
    expect(askedFor(host, "dim")).toEqual([[true], [false], [true]]);
    await act(async () => host.say({ type: "undim" }));
    await settle(400);
  });

  test("a popover keeps itself, or follows the page", async () => {
    const heard: string[] = [];
    await show(() => (
      <>
        <Popover title="Filter" onOpen={() => heard.push("open")} onClose={() => heard.push("close")}>
          <p>Late alone</p>
        </Popover>
        <Popover title="Held shut" open={false}>
          <p>Never</p>
        </Popover>
      </>
    ));
    await press(button("Filter"));
    await settle();
    expect(body().getByText("Late alone")).toBeTruthy();
    await press(button("Filter"));
    await press(button("Held shut"));
    expect(body().queryByText("Never")).toBeNull();
    expect(heard).toEqual(["open", "close"]);
  });
});

describe("moving inside the app", () => {
  test("the tab of the open route is current, a page under it included", async () => {
    const { host } = await show(
      () => (
        <NavTabs
          label="Orders app"
          items={[
            { to: "/", title: "Today" },
            { to: "/orders", title: "Orders", count: 1200 },
          ]}
        />
      ),
      { route: "/orders/12?from=mail" },
    );
    const current = () => document.querySelector("[aria-current=page]")?.textContent;
    expect(current()).toBe("Orders 1,200");
    await press(body().getByRole("link", { name: "Today" }));
    expect(askedFor(host, "go")).toEqual([["/"]]);
    expect(current()).toBe("Today");
  });

  test("a list alone at its own route, its page with a way back under it", async () => {
    const { host } = await show(
      () => (
        <ListAndPage to="/orders" title="Orders" list={<ListRow title="Order 12" to="/orders/12" />} empty="Pick one">
          <p>The order</p>
        </ListAndPage>
      ),
      { route: "/orders" },
    );
    expect(body().queryByText("The order")).toBeNull();
    expect(body().getByText("Pick one")).toBeTruthy();
    await press(button("Order 12"));
    expect(body().getByText("The order")).toBeTruthy();
    expect(button("Order 12").getAttribute("aria-current")).toBe("page");
    await press(button("Back to Orders"));
    expect(askedFor(host, "back")).toEqual([["/orders"]]);
    expect(body().queryByText("The order")).toBeNull();
  });

  test("a list that is the app's first place has every other route as its page", async () => {
    const { host } = await show(
      () => (
        <ListAndPage to="/" title="Orders" list="The list" empty="Pick one">
          <p>The order</p>
        </ListAndPage>
      ),
      { route: "/" },
    );
    expect(body().queryByText("The order")).toBeNull();
    await act(async () => host.go("/orders/12"));
    expect(body().getByText("The order")).toBeTruthy();
    expect(body().queryByText("Pick one")).toBeNull();
  });
});

describe("filling in", () => {
  test("a number typed in the reader's language", () => {
    const read = (text: string, language: string) => numberFrom(text, language);
    expect([read("1.234,5", "pt-BR"), read("1,234.5", "en"), read("-3", "en")]).toEqual([1234.5, 1234.5, -3]);
    // A price copied from elsewhere: a sign that can't part thousands parts the cents.
    expect([read("12.5", "pt-BR"), read("12,50", "en"), read("1.500", "pt-BR")]).toEqual([12.5, 12.5, 1500]);
    expect([read("", "en"), read("-", "en"), read("abc", "en")]).toEqual([null, null, null]);
    expect(read("١٢", "ar-EG")).toBe(12);
  });

  test("a number field holds to its limits once it is left, and to its digits", async () => {
    const got: (number | null)[] = [];
    const Weight = () => {
      const [value, setValue] = useState<number | null>(20);
      return (
        <NumberInput
          label="Weight"
          value={value}
          onChange={(v) => {
            got.push(v);
            setValue(v);
          }}
          min={10}
          max={1000}
          digits={1}
          unit="kg"
        />
      );
    };
    await show(Weight);
    const field = body().getByRole("textbox", { name: "Weight" }) as HTMLInputElement;
    await type(field, "1");
    expect(got).toEqual([]);
    await act(async () => void fireEvent.blur(field));
    expect([got, field.value]).toEqual([[10], "10"]);
    await type(field, "12.34");
    await act(async () => void fireEvent.blur(field));
    expect([got.at(-1), field.value]).toEqual([12.3, "12.3"]);
    await type(field, "");
    expect(got.at(-1)).toBeNull();
  });

  test("a field names its control, a group of choices too, and says what is wrong", async () => {
    await show(() => (
      <>
        <Field label="Tax number" error="Too short">
          <TextInput value="12" onChange={() => {}} />
        </Field>
        <Field label="Kind">
          <Segmented
            value="a"
            onChange={() => {}}
            options={[
              { value: "a", title: "New" },
              { value: "b", title: "Old" },
            ]}
          />
        </Field>
      </>
    ));
    const field = body().getByRole("textbox", { name: "Tax number" });
    const about = field.getAttribute("aria-describedby")?.split(" ") ?? [];
    expect(about.map((id) => document.getElementById(id)?.textContent).join("")).toContain("Too short");
    expect(body().getByRole("radiogroup", { name: "Kind" })).toBeTruthy();
  });

  test("typed values become chips, once each", async () => {
    const got: string[][] = [];
    await show(() => <ChipsInput label="Tags" value={["late"]} onChange={(v) => got.push(v)} />);
    const field = body().getByLabelText("Tags");
    await type(field, "late, paid");
    await act(async () => void fireEvent.keyDown(field, { key: "Enter" }));
    expect(got).toEqual([["late", "paid"]]);
  });
});

describe("showing", () => {
  test("a card keeps its actions with no title over them", async () => {
    await show(() => <Card actions={<Button>Edit</Button>}>Order 12</Card>);
    expect(button("Edit")).toBeTruthy();
    expect(body().queryByRole("heading")).toBeNull();
  });

  test("Markdown: a route moves, an outside link is words and an address, and HTML is text", async () => {
    const { host } = await show(() => (
      <Markdown
        text={
          "## Order 12\n\nSee [the client](/clients/7) or [the site](https://example.com/x) <img src=x onerror=alert(1)>"
        }
      />
    ));
    await press(body().getByRole("link", { name: "the client" }));
    expect(askedFor(host, "go")).toEqual([["/clients/7"]]);
    expect([document.querySelector("a"), document.querySelector("img")]).toEqual([null, null]);
    expect(body().getByText("https://example.com/x")).toBeTruthy();
    expect(document.body.textContent).toContain("<img src=x onerror=alert(1)>");
  });

  test("a disclosure keeps itself, and says when a person opens it", async () => {
    let opened = 0;
    await show(() => (
      <Disclosure title="Details" onOpen={() => opened++}>
        <p>Inside</p>
      </Disclosure>
    ));
    const details = document.querySelector("details") as HTMLDetailsElement;
    await act(async () => {
      details.open = true;
    });
    expect(opened).toBe(1);
  });

  test("a long track folds what is far, and shows it all at a press", async () => {
    const steps = Array.from({ length: 12 }, (_, i) => ({
      id: `${i}`,
      title: `Step ${i + 1}`,
      state: "done" as const,
    }));
    await show(() => <StepTrack label="Order 12" steps={steps} />);
    expect(body().queryByRole("button", { name: "Step 5" })).toBeNull();
    await press(button("5 steps"));
    expect(button("Step 5")).toBeTruthy();
  });
});

test("a page whose code threw is told to the host, and can be drawn again", async () => {
  let broken = true;
  const { host } = await show(() => {
    if (broken) throw new Error("orders is undefined");
    return <p>Fine</p>;
  });
  expect(askedFor(host, "report").flat()[0]).toEqual(expect.objectContaining({ message: "orders is undefined" }));
  expect(body().getByText("The app's code failed.")).toBeTruthy();
  broken = false;
  await press(button("Try again"));
  expect(body().getByText("Fine")).toBeTruthy();
});
