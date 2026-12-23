import { act, fireEvent, render, within } from "@testing-library/react";
import { type ComponentType, StrictMode } from "react";
import { KitPage } from "../src/page";
import { type FakeStart, fakeHost } from "../testing";

/** Draws a page with a fake host around it, as a frame does. */
export async function show(Page: ComponentType, start: FakeStart = {}) {
  const host = fakeHost(start);
  let view!: ReturnType<typeof render>;
  await act(async () => {
    view = render(
      <StrictMode>
        <KitPage host={host}>
          <Page />
        </KitPage>
      </StrictMode>,
    );
  });
  return { host, view };
}

export const body = () => within(document.body);
export const press = (el: Element) => act(async () => void fireEvent.click(el));
export const type = (el: Element, value: string) => act(async () => void fireEvent.change(el, { target: { value } }));
/** Lets what is on its way arrive. */
export const settle = (ms = 0) => act(() => new Promise((done) => setTimeout(done, ms)));
/** What the page asked for of one kind, without its name. */
export const askedFor = (host: { asked: [string, ...unknown[]][] }, what: string) =>
  host.asked.filter(([w]) => w === what).map(([, ...args]) => args);
