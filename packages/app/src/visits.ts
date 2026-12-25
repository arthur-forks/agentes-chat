/**
 * `ctx.needs.<browser>` (ADR 0411 §3): a browser on a connected computer, driven a command at a time. The server hears each
 * by the Visit's id and passes it on. What a page holds comes back as text alone.
 */
import { milliseconds } from "./durable";
import { answered } from "./files";
import { PLATFORM_URL } from "./sql";
import type { BrowserHandle, FileRef, Target, Visit } from "./types";

const ask = async <T>(what: string, body: unknown): Promise<T> =>
  (
    await answered(await fetch(`${PLATFORM_URL}/visits/${what}`, { method: "POST", body: JSON.stringify(body) }))
  ).json() as Promise<T>;

/** A verb that a later version of the server has. */
const notServed = (what: string): never => {
  throw new Error(`${what} is not served by this server yet`);
};
const LATER = ["handTo"] as const;

/** `nthOf`: counts the files a Step has made, so that on its next try each is the one it was. */
type Counted = (what: string) => number;

/** An open one. Its commands run in the order they are asked. */
function visitOf(visit: string, nthOf: Counted): Visit {
  const send = <T>(command: object) => ask<T>("do", { visit, command });
  const act = async (command: object) => void (await send(command));
  const make = (verb: "screenshot" | "pdf" | "download", path: string | undefined, more?: object) => {
    const nth = nthOf(JSON.stringify(["visits", verb, path ?? null]));
    return ask<FileRef>("file", { visit, verb, path, nth, ...more });
  };
  const later = Object.fromEntries(LATER.map((verb) => [verb, () => notServed(`a Visit's ${verb}`)]));
  return Object.freeze({
    ...later,
    goto: (url: string) => act({ verb: "goto", url: String(url) }),
    click: (target: Target) => act({ verb: "click", target }),
    fill: (target: Target, text: string) => act({ verb: "fill", target, text }),
    fillSecret: async (target: Target, field: string) => void (await ask("secret", { visit, target, field })),
    select: (target: Target, value: string) => act({ verb: "select", target, value }),
    press: (key: string) => act({ verb: "press", key }),
    waitFor: (target: Target, { timeout }: Parameters<Visit["waitFor"]>[1] = {}) =>
      act({ verb: "waitFor", target, timeoutMs: timeout === undefined ? undefined : milliseconds(timeout) }),
    text: (target: Target) => send<string>({ verb: "text", target }),
    attr: (target: Target, name: string) => send<string | null>({ verb: "attr", target, name }),
    all: (target: Target, { attributes = [] }: Parameters<Visit["all"]>[1] = {}) =>
      send({ verb: "all", target, attributes }),
    html: (target: Target) => send<string>({ verb: "html", target }),
    screenshot: ({ path }: { path?: string } = {}) => make("screenshot", path),
    pdf: ({ path }: { path?: string } = {}) => make("pdf", path),
    download: (from: Parameters<Visit["download"]>[0], { path, timeout }: Parameters<Visit["download"]>[1] = {}) =>
      make("download", path, { from, timeoutMs: timeout === undefined ? undefined : milliseconds(timeout) }),
    upload: async (target: Target, path: string) => void (await ask("upload", { visit, target, path: String(path) })),
    async keep() {
      await ask("keep", { visit });
      return visit;
    },
    close: async () => void (await ask("close", { visit })),
  }) as unknown as Visit;
}

/** `nthOf`: set where a Step asks, which alone opens one: it ends with it. */
export const browserOf = (need: string, nthOf: Counted | undefined): BrowserHandle => {
  const inStep = (): Counted => {
    if (nthOf) return nthOf;
    throw new TypeError("a browser is opened in a Step of a Durable function: it closes as the Step ends");
  };
  return {
    async open({ profile, account, person } = {}) {
      const counted = inStep();
      return visitOf((await ask<{ visit: string }>("open", { need, profile, account, person })).visit, counted);
    },
    async resume(handle) {
      const counted = inStep();
      return visitOf((await ask<{ visit: string }>("resume", { need, handle: String(handle) })).visit, counted);
    },
    deleteProfile: async (key) => void (await ask("forget", { key })),
  };
};
