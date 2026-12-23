/**
 * The App kit: what a Workspace app's page is written with.
 *
 * Every part takes `className` for its outer box, for its size and margin alone. None takes `style`, `ref`, a DOM event,
 * `aria-*` or `data-*`. `label` is a name read aloud, `title` a visible text.
 */
import type { ErrorCode } from "./names";

export type * from "./names";
export * from "./parts";

/**
 * The app's own tools. The build fills it in from the app's code, so a tool's name, input and answer are checked:
 *
 *     declare module "@agenteschat/app-kit" {
 *       interface Tools {
 *         list_orders: { reads: true; input: { status?: string }; output: Order[] };
 *         cancel_order: { reads: false; input: { id: string }; output: null };
 *       }
 *     }
 */
// biome-ignore lint/suspicious/noEmptyInterface: each app's build adds its own tools
export interface Tools {}

/** The name of one of the app's tools. */
export type ToolName = keyof Tools & string;
/** A tool that only reads, which is what a Watch takes. */
export type ReadToolName = { [N in ToolName]: Tools[N] extends { reads: true } ? N : never }[ToolName];
export type ToolInput<N extends ToolName> = Tools[N] extends { input: infer I } ? I : never;
export type ToolOutput<N extends ToolName> = Tools[N] extends { output: infer O } ? O : never;
/** A tool's input as an argument: left out where nothing in it is required. */
export type ToolArgs<N extends ToolName> =
  Record<never, never> extends ToolInput<N> ? [input?: ToolInput<N>] : [input: ToolInput<N>];

/** A refusal, or an error of the app's own code. */
export interface Refusal extends Error {
  /** Always one of the platform's. The app's own code is in `appCode`. */
  code: ErrorCode;
  /** For people: the platform's in the viewer's language, the app's as it was written. */
  message: string;
  /** Whether the same call may work in a moment. */
  retryable: boolean;
  /** What it is about, for the codes that name it: what was not lent, which limit was reached. */
  what?: string;
  /** Why the app is Paused, with `paused`. */
  reason?: string;
  /** The app's own code, with `app_error`. */
  appCode?: string;
}

/** What a Watch holds: `useWatch`'s answer, which `WatchView` draws. */
export type WatchResult<Data> =
  | { status: "ok"; data: Data; error: null; retry: () => void }
  /** `slow` after 2 seconds. `data` is the last good answer, null before the first. */
  | { status: "loading" | "slow"; data: Data | null; error: null; retry: () => void }
  | { status: "error"; data: Data | null; error: Refusal; retry: () => void };

/** Reads one of the app's tools and keeps the answer fresh. `null` in place of the tool reads nothing. */
export declare function useWatch<N extends ReadToolName | null>(
  tool: N,
  ...input: null extends N ? [input?: ToolInput<NonNullable<N>>] : ToolArgs<NonNullable<N>>
): WatchResult<ToolOutput<NonNullable<N>>>;

/** Lays a change over the answers of a tool the page watches, until the call lands. `input` is each Watch's own. */
export type Lay = <N extends ReadToolName>(
  tool: N,
  change: (data: ToolOutput<N>, input: ToolInput<N> | undefined) => ToolOutput<N>,
) => void;

/** What a part drawn from a call reads of it. */
export interface CallState {
  pending: boolean;
  error: Refusal | null;
  /** While the app is Paused, why it can't run now, as a sentence. Null for a tool that only reads, which can. */
  refused: string | null;
}

export interface CallResult<N extends ToolName> extends CallState {
  /** Runs the tool. Resolves with its answer, rejects with a `Refusal`. */
  run: (...input: ToolArgs<N>) => Promise<ToolOutput<N>>;
  /** Clears `error`. */
  reset: () => void;
}

/** Runs one of the app's tools when asked. Give it to a `Button`, a `MenuItem`, a `Form` or a `Confirm` as `call`. */
export declare function useCall<N extends ToolName>(
  tool: N,
  options?: {
    /** Shows the change before it lands. Calls that carry one run one at a time, and one that fails is taken back. */
    update?: (input: ToolInput<N>, lay: Lay) => void;
  },
): CallResult<N>;

/** Where the page is, inside the app: `/orders/12`. */
export declare function useRoute(): {
  route: string;
  /** Moves to a route of the app. */
  go: (route: string) => void;
  /** One step back, or to `fallback` when the page was opened straight on this route. */
  back: (fallback: string) => void;
};

/** The person looking. */
export declare function useViewer(): {
  id: string;
  name: string;
  /** What they may do with the app itself: use it, or edit it too. */
  level: "use" | "edit";
};

/** A moment: a `Date`, its milliseconds, or its ISO text. */
export type Moment = Date | number | string;

/** The viewer's language, and what writes in it. */
export declare function useLocale(): {
  /** The viewer's language ("pt-BR"). The page's own words are in the app's. */
  language: string;
  /** The page's direction, which is the app's language's. */
  dir: "ltr" | "rtl";
  /** A day: "10 Nov 2026", or "Tuesday, 10 November 2026" when `long`. */
  date: (at: Moment, length?: "short" | "long") => string;
  /** A time of day: "09:30". */
  time: (at: Moment) => string;
  /** How far from now, in words: "3 hours ago", "in 2 days". */
  when: (at: Moment) => string;
  /** A number, with its digits after the point, as a share of one ("percent") or in a currency ("BRL"). */
  number: (value: number, format?: { digits?: number; unit?: "percent"; currency?: string }) => string;
};

/** What `open` opens in the product. */
export type OpenKind = "channel" | "message" | "file" | "wiki" | "task" | "person";

/** Opens a workspace thing in the product, with the viewer's own access. */
export declare function open(kind: OpenKind, id: string): void;
/** Copies a text. */
export declare function copy(text: string): void;
/** Starts connecting one of the app's accounts, by the name the app gave it. */
export declare function connect(account: string): void;
