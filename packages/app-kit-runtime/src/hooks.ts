import type * as Kit from "@agenteschat/app-kit";
import type { CallState, Moment, OpenKind, Refusal, WatchResult } from "@agenteschat/app-kit";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { hostOnScreen, useLive, usePage } from "./page";
import { isKitsOwn, refusalOf } from "./refusal";

/** Nothing is read: what `useWatch(null)` holds. */
const NOTHING: WatchResult<never> = { status: "loading", data: null, error: null, retry: () => {} };
const nothingToHear = () => () => {};

function useWatchTool(tool: string | null, input?: unknown): WatchResult<unknown> {
  const { watches } = usePage();
  // The input as text: a page writes a new object at each render, and asks again only when it says something else.
  const key = tool === null ? null : watches.keyOf(tool, input);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` stands for the tool and the input
  const [subscribe, read] = useMemo(
    () =>
      tool === null
        ? [nothingToHear, () => NOTHING]
        : [(hear: () => void) => watches.subscribe(tool, input, hear), () => watches.read(tool, input)],
    [watches, key],
  );
  return useSyncExternalStore(subscribe, read);
}

interface AnyCall extends CallState {
  run: (input?: unknown) => Promise<unknown>;
  reset: () => void;
}
interface AnyOptions {
  update?: (input: unknown, lay: (tool: string, change: (data: unknown, input: unknown) => unknown) => void) => void;
}

function useCallTool(tool: string, options?: AnyOptions): AnyCall {
  const page = usePage();
  const { state } = useLive("standing");
  const [running, setRunning] = useState(0);
  const [error, setError] = useState<Refusal | null>(null);
  const update = useRef(options?.update);
  update.current = options?.update;
  const run = useCallback(
    (input?: unknown) => {
      setRunning((n) => n + 1);
      setError(null);
      const ask = async () => {
        const answer = await page.host.call(tool, input);
        if (answer.ok) return answer.value;
        throw refusalOf(answer.error);
      };
      const { current } = update;
      // Inside a promise from the start, so that an `update` that throws ends the call instead of leaving it pending.
      const start = async () => (current ? page.watches.ahead((put) => current(input, put), ask) : ask());
      const done = start().finally(() => setRunning((n) => n - 1));
      // Heard here, so a page that only fires the call (`onPress={() => save.run()}`) leaves no rejection unheard.
      done.catch((refusal: Refusal) => {
        if (isKitsOwn(refusal.code)) page.tellRefusal(refusal);
        else setError(refusal);
      });
      return done;
    },
    [page, tool],
  );
  const reset = useCallback(() => setError(null), []);
  // A tool that only reads answers while the app is Paused too.
  const locked = state === "paused" && !page.host.start.reads.includes(tool);
  return { run, pending: running > 0, error, reset, refused: locked ? page.say("paused") : null };
}

// The app's tools are only known to its build: here they are names, and the types of the two hooks are the package's.
export const useWatch = useWatchTool as typeof Kit.useWatch;
export const useCall = useCallTool as unknown as typeof Kit.useCall;

export const useRoute: typeof Kit.useRoute = () => {
  const { host } = usePage();
  const route = useLive("route");
  return useMemo(() => ({ route, go: (to) => host.go(to), back: (fallback) => host.back(fallback) }), [host, route]);
};

export const useViewer: typeof Kit.useViewer = () => usePage().host.start.viewer;

const MINUTE = 60_000;
const STEPS: readonly [Intl.RelativeTimeFormatUnit, number][] = [
  ["year", 365 * 24 * 60 * MINUTE],
  ["month", 30 * 24 * 60 * MINUTE],
  ["week", 7 * 24 * 60 * MINUTE],
  ["day", 24 * 60 * MINUTE],
  ["hour", 60 * MINUTE],
  ["minute", MINUTE],
];

/** A day alone ("2026-11-10") is that day here, never the evening before west of Greenwich. */
const dateOf = (at: Moment) =>
  typeof at === "string" && /^\d{4}-\d{2}-\d{2}$/.test(at) ? new Date(`${at}T00:00:00`) : new Date(at);

/** Writes with `write`, and nothing for a moment that isn't one: a page's empty field never breaks it. */
const written = (at: Moment, write: (date: Date) => string) => {
  const date = dateOf(at);
  return Number.isNaN(date.getTime()) ? "" : write(date);
};

export function localeOf(language: string, dir: "ltr" | "rtl"): ReturnType<typeof Kit.useLocale> {
  const short = new Intl.DateTimeFormat(language, { day: "numeric", month: "short", year: "numeric" });
  const long = new Intl.DateTimeFormat(language, { dateStyle: "full" });
  const clock = new Intl.DateTimeFormat(language, { hour: "2-digit", minute: "2-digit" });
  const near = new Intl.RelativeTimeFormat(language, { numeric: "auto" });
  return {
    language,
    dir,
    date: (at, length = "short") => written(at, (d) => (length === "long" ? long : short).format(d)),
    time: (at) => written(at, (d) => clock.format(d)),
    when: (at) =>
      written(at, (d) => {
        const away = d.getTime() - Date.now();
        const [unit, ms] = STEPS.find(([, size]) => Math.abs(away) >= size) ?? ["second", MINUTE];
        return near.format(unit === "second" ? 0 : Math.trunc(away / ms), unit);
      }),
    number: (value, { digits, unit, currency } = {}) =>
      new Intl.NumberFormat(language, {
        ...(currency ? { style: "currency", currency } : unit === "percent" ? { style: "percent" } : {}),
        ...(digits === undefined ? {} : { minimumFractionDigits: digits, maximumFractionDigits: digits }),
      }).format(value),
  };
}

export const useLocale: typeof Kit.useLocale = () => {
  const page = usePage();
  const { language } = page.host.start;
  return useMemo(() => localeOf(language, page.dir), [language, page.dir]);
};

export const open = (kind: OpenKind, id: string) => hostOnScreen().open(kind, id);
export const copy = (text: string) => hostOnScreen().copy(text);
export const connect = (account: string) => hostOnScreen().connect(account);

/**
 * Whether what a page opens over itself shows, and what closes it. The rest of the window dims while it does. It closes
 * itself, on the person's word or the host's, before the page hears of it: a page that never lets go of `open` can't
 * hold the window (ADR 0410 §8).
 */
export function useOver(open: boolean, onClose: () => void): [shown: boolean, close: () => void] {
  const page = usePage();
  const [closed, setClosed] = useState(false);
  if (closed && !open) setClosed(false);
  const heard = useRef(onClose);
  heard.current = onClose;
  const close = useCallback(() => {
    setClosed(true);
    heard.current();
  }, []);
  const shown = open && !closed;
  useEffect(() => {
    if (shown) return page.opened(close);
  }, [page, shown, close]);
  return [shown, close];
}
