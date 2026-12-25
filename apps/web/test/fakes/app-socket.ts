import { act } from "@testing-library/react";
import { type renderApp, settle } from "../render";

/** The person's connection, over which the server says that something of an app's page may have changed. */
export function appSocket(sockets: Awaited<ReturnType<typeof renderApp>>["sockets"]) {
  const its = () => sockets.sockets.find(({ url }) => url.includes("/api/ws"));
  const connect = () => act(async () => void its()?.open());
  /**
   * The server says so of what `watch` holds: the page's own state is 0, its Watches are above. What was said of it so
   * far is read once the connection's half second is over.
   */
  const stale = async (which: "page" | "watches") => {
    await act(async () => void (await Bun.sleep(550)));
    const socket = its();
    const held = socket?.sent.filter(
      (f): f is { type: string; page: string; watches: [number, string][] } =>
        typeof f === "object" && (f as { type?: string } | null)?.type === "app.watch",
    );
    const last = held?.findLast(({ watches: [first] }) => (first?.[0] === 0) === (which === "page"));
    const watches = last?.watches.map(([id]) => id);
    await act(async () => socket?.push({ type: "app.stale", page: last?.page, watches }));
    await settle(6);
  };
  return { connect, stale };
}
