// PROTOTYPE, throwaway. The App kit's core as the platform would write it into every app's page: React, the parts an
// app may use (each with narrower props of its own, drawn inside by the product's own kit) and the five hooks over the
// bridge. Every name and prop here is this prototype's choice: no earlier decision fixes one.
import {
  Avatar,
  Card as UiCard,
  Checkbox as UiCheckbox,
  Chip as UiChip,
  type ChipTone,
  CountBadge,
  DialogBody,
  DialogFooter,
  EmptyState,
  Field as UiField,
  FormStack,
  Icon,
  type IconName,
  Input,
  installTitleTips,
  KitWords,
  List as UiList,
  ListRow as UiListRow,
  Menu as UiMenu,
  MenuItem as UiMenuItem,
  MoreMenu as UiMoreMenu,
  Notice,
  PageHeader,
  Row as UiRow,
  SearchField,
  SearchSelect,
  Segmented as UiSegmented,
  Select as UiSelect,
  Skeleton as UiSkeleton,
  Spinner,
  Stack as UiStack,
  StepTrack as UiStepTrack,
  Switch as UiSwitch,
  TabPanel,
  Tabs as UiTabs,
  Textarea,
  Button as UiButton,
  Dialog as UiDialog,
} from "@agenteschat/ui";
// The product's kit keeps Radix to itself: the prototype reaches it by path, the real kit would import it.
import { Direction } from "../../../../packages/ui/node_modules/radix-ui";
import * as React from "react";
import { createRoot } from "react-dom/client";
import * as jsx from "react/jsx-runtime";

const { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } = React;

type KitError = Error & { code?: string; what?: string };
type Standing = { state: "live" | "paused"; by?: string; line?: string };
type Words = Record<string, string>;
type Found = { kind: string; id: string; name?: string; handle?: string; hidden?: boolean };
declare const app: {
  caller: { id: string; name: string; level: "use" | "edit" };
  route: string;
  locale: string;
  words: Words;
  standing: Standing;
  call(tool: string, input?: unknown): Promise<unknown>;
  watch(tool: string, input: unknown, fn: (s: Watched<unknown>) => void): () => void;
  go(path: string): void;
  back(fallback: string): void;
  open(kind: string, id: string): void;
  lookup(things: { kind: string; id: string }[]): Promise<Found[]>;
  people(query: string): Promise<Found[]>;
  dim(on: boolean): void;
  review(what: string): void;
  on(name: string, fn: (value: never) => void): () => void;
};
/** What the host said of this page before it started, beyond the bridge's own (prototype switches included). */
const BOOT = (window as unknown as { __app: { reads?: string[]; appName?: string; proto?: Record<string, string> } }).__app;
const proto = BOOT.proto ?? {};
const w = (key: string, vars: Record<string, string | number> = {}) =>
  (app.words[key] ?? key).replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ""));

// ---------------------------------------------------------------------------------------------------------------
// The five hooks
// ---------------------------------------------------------------------------------------------------------------
export type Watched<T> = { status: "loading" | "slow" | "ok" | "error"; data?: T; error?: KitError; retry?: () => void };

const keyOf = (tool: string, input: unknown) => `${tool}\u0000${JSON.stringify(input ?? {})}`;
type Patch = { key: string; apply: (data: never) => unknown };
/** The updates of writes still on their way, oldest first, laid over the watched answers. */
let laid: { id: number; patches: Patch[] }[] = [];
let laidRev = 0;
const laidSubs = new Set<() => void>();
const laidChanged = () => {
  laidRev++;
  for (const f of laidSubs) f();
};
const onLaid = (f: () => void) => {
  laidSubs.add(f);
  return () => void laidSubs.delete(f);
};

/** A read kept fresh. `tool` null: no read (a page that waits for an id). */
export function useWatch<T>(tool: string | null, input?: unknown): Watched<T> {
  const key = tool ? keyOf(tool, input) : null;
  const [state, setState] = useState<Watched<T>>({ status: "loading" });
  // biome-ignore lint/correctness/useExhaustiveDependencies: the key is the tool and its input
  useEffect(() => {
    if (!tool) return;
    // The last good answer stays on screen while a newer one is on its way.
    return app.watch(tool, input, (s) => setState((was) => (s.status === "ok" ? (s as Watched<T>) : { ...was, ...s, data: was.data } as Watched<T>)));
  }, [key]);
  const rev = useSyncExternalStore(onLaid, () => laidRev);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `rev` says the laid updates changed
  return useMemo(() => {
    if (state.data === undefined || !key) return state;
    let data: unknown = state.data;
    for (const l of laid) for (const p of l.patches) if (p.key === key) data = p.apply(data as never);
    return data === state.data ? state : { ...state, data: data as T };
  }, [state, key, rev]);
}

/** Lays a change over one watched answer until the write lands or fails. */
export type Lay = <T>(tool: string, input: unknown, change: (data: T) => T) => void;
export type Call<I, O> = {
  run: (input: I) => Promise<O>;
  pending: boolean;
  error: KitError | null;
  reset: () => void;
  /** Why the platform would refuse this call now (the app is paused and the tool changes things), else null. */
  refused: string | null;
};
let writes: Promise<unknown> = Promise.resolve();
let laidSeq = 0;

/** One tool of the app, once. With `update`, the change shows at once and is dropped if the write fails. */
export function useCall<I = unknown, O = unknown>(tool: string, options: { update?: (input: I, lay: Lay) => void } = {}): Call<I, O> {
  const [running, setRunning] = useState(0);
  const [error, setError] = useState<KitError | null>(null);
  const standing = useStanding();
  const update = useRef(options.update);
  update.current = options.update;
  const run = useCallback(
    (input: I) => {
      setError(null);
      setRunning((x) => x + 1);
      const settle = <T,>(p: Promise<T>) =>
        p.then(
          (v) => {
            setRunning((x) => x - 1);
            return v;
          },
          (e: KitError) => {
            setRunning((x) => x - 1);
            setError(e);
            throw e;
          },
        );
      if (!update.current) return settle(app.call(tool, input) as Promise<O>);
      const id = ++laidSeq;
      const patches: Patch[] = [];
      update.current(input, (t, i, change) => patches.push({ key: keyOf(t, i), apply: change as never }));
      laid = [...laid, { id, patches }];
      laidChanged();
      const drop = () => {
        laid = laid.filter((l) => l.id !== id);
        laidChanged();
      };
      // Writes that carry an update run one at a time. The host sends this page's fresh answers before a write's
      // reply, so by the time the update is dropped the watches already hold what it stood for.
      const mine = writes.then(() => app.call(tool, input) as Promise<O>);
      writes = mine.then(drop, drop);
      return settle(mine);
    },
    [tool],
  );
  const changes = !(BOOT.reads ?? []).includes(tool);
  const refused = standing.state === "paused" && changes && proto.held !== "0" ? w("pausedRefusal", { by: standing.by ?? "" }) : null;
  return { run, pending: running > 0, error, reset: () => setError(null), refused };
}

/** The rest of the address inside the app, and the way to ask for another. */
export function useRoute() {
  const route = useSyncExternalStore(
    (f) => app.on("route", f as never),
    () => app.route,
  );
  return { route, go: app.go };
}

export const useViewer = () => app.caller;

/** The person's language, and dates, times and numbers written in it. */
export function useLocale() {
  return useMemo(() => {
    const language = app.locale;
    const d = (v: number | Date) => (v instanceof Date ? v : new Date(v));
    return {
      language,
      dir: document.documentElement.dir as "ltr" | "rtl",
      date: (v: number | Date, style: "short" | "long" = "short") =>
        d(v).toLocaleDateString(language, style === "long" ? { dateStyle: "long" } : { day: "numeric", month: "short" }),
      time: (v: number | Date) => d(v).toLocaleTimeString(language, { hour: "2-digit", minute: "2-digit" }),
      /** A time today, a date before that. */
      when: (v: number | Date) =>
        d(v).toDateString() === new Date().toDateString()
          ? d(v).toLocaleTimeString(language, { hour: "2-digit", minute: "2-digit" })
          : d(v).toLocaleDateString(language, { day: "numeric", month: "short" }),
      number: (n: number, options?: Intl.NumberFormatOptions) => n.toLocaleString(language, options),
    };
  }, []);
}

function useStanding(): Standing {
  return useSyncExternalStore(
    (f) => app.on("standing", f as never),
    () => app.standing,
  );
}

/** Opens a workspace thing in the product. The product applies the person's own access there. */
export const open = (kind: "channel" | "file" | "page" | "task" | "person", id: string) => app.open(kind, id);

// ---------------------------------------------------------------------------------------------------------------
// Laying out
// ---------------------------------------------------------------------------------------------------------------
type Box = { className?: string; children?: React.ReactNode };
const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(" ");

/** A whole page: its title, its buttons, an optional row of tabs, then what it holds. Pads for the phone's bottom inset. */
export function Page({ title, meta, count, back, actions, tabs, fill, className, children }: Box & { title: string; meta?: React.ReactNode; count?: React.ReactNode; back?: React.ReactNode; actions?: React.ReactNode; tabs?: React.ReactNode; /** The page fills the frame and scrolls inside its own parts (a list beside a page). */ fill?: boolean }) {
  return (
    <div className={cx("ak-page", fill && "ak-page--fill", className)}>
      <div className="ak-page__head">
        {back}
        <PageHeader title={title} meta={meta} count={count} actions={actions} />
        {tabs}
      </div>
      <div className="ak-page__body">{children}</div>
    </div>
  );
}
export function Section({ title, action, className, children }: Box & { title: string; action?: React.ReactNode }) {
  return (
    <section className={cx("ak-section", className)}>
      <div className="ak-section__head">
        <h2 className="ak-section__title">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}
export const Card = ({ className, children }: Box) => (
  <UiCard padded className={className}>
    {children}
  </UiCard>
);
type Gap = 1 | 2 | 3 | 4 | 6 | 8;
export const Stack = ({ gap = 3, className, children }: Box & { gap?: Gap }) => (
  <UiStack gap={gap} className={className}>
    {children}
  </UiStack>
);
export const Row = ({ gap = 3, wrap = true, justify, align = "center", className, children }: Box & { gap?: Gap; wrap?: boolean; justify?: "start" | "between" | "end"; align?: "center" | "start" | "baseline" | "end" }) => (
  <UiRow gap={gap} wrap={wrap} justify={justify} align={align} className={className}>
    {children}
  </UiRow>
);
/** Equal columns at least `min` wide, as many as fit. */
export const Grid = ({ min = 240, className, children }: Box & { min?: number }) => (
  <div className={cx("ak-grid", className)} style={{ "--ak-min": `${min}px` } as React.CSSProperties}>
    {children}
  </div>
);
export const Divider = ({ className }: { className?: string }) => <hr className={cx("ak-divider", className)} />;

// ---------------------------------------------------------------------------------------------------------------
// Acting
// ---------------------------------------------------------------------------------------------------------------
const KIND = { main: "primary", quiet: "ghost", danger: "danger", plain: "default" } as const;
type ButtonProps = {
  kind?: keyof typeof KIND;
  icon?: IconName;
  /** The action runs: a spinner, same width, not pressable. */
  busy?: boolean;
  small?: boolean;
  disabled?: boolean;
  /** A reason the platform would refuse it now (`useCall().refused`): shown held, with the reason on hover and focus. */
  refused?: string | null;
  type?: "button" | "submit";
  label?: string;
  onPress?: () => void;
  className?: string;
  children?: React.ReactNode;
};
// A part that stands as a menu's trigger is handed a ref and props of the menu's own (what opens it, what it says to a
// screen reader). A part with narrower props that dropped them made a menu that never opened: the kit's own parts pass
// them on, out of the page's sight.
export const Button: (props: ButtonProps) => React.ReactNode = React.forwardRef<HTMLButtonElement, ButtonProps>(function Button({ kind = "plain", icon, busy, small, disabled, refused, type = "button", label, onPress, className, children, ...fromTheKit }, ref) {
  if (refused)
    return (
      <UiButton ref={ref} type="button" variant="default" size={small ? "sm" : "md"} icon="lock" aria-disabled="true" aria-label={label} title={refused} className={cx("ak-held", className)} iconOnly={!children}>
        {children}
      </UiButton>
    );
  return (
    <UiButton {...fromTheKit} ref={ref} type={type} variant={KIND[kind]} size={small ? "sm" : "md"} icon={icon} loading={busy} disabled={disabled} aria-label={label} iconOnly={!children} onClick={onPress ? () => onPress() : (fromTheKit as { onClick?: () => void }).onClick} className={className}>
      {children}
    </UiButton>
  );
});
/** A link inside the app: it asks the host to move, so the address and the back button follow. */
export const Link = ({ to, className, children }: Box & { to: string }) => (
  <UiButton variant="link" className={className} onClick={() => app.go(to)}>
    {children}
  </UiButton>
);
export const Menu = ({ trigger, label, children }: { trigger: React.ReactNode; label?: string; children: React.ReactNode }) => (
  <UiMenu trigger={trigger} label={label}>
    {children}
  </UiMenu>
);
export const MoreMenu = ({ label, children }: { label?: string; children: React.ReactNode }) => <UiMoreMenu label={label}>{children}</UiMoreMenu>;
export const MenuItem = ({ icon, danger, disabled, onPress, children }: { icon?: IconName; danger?: boolean; disabled?: boolean; onPress?: () => void; children: React.ReactNode }) => (
  <UiMenuItem icon={icon} danger={danger} disabled={disabled} onSelect={onPress}>
    {children}
  </UiMenuItem>
);

// ---------------------------------------------------------------------------------------------------------------
// Filling in
// ---------------------------------------------------------------------------------------------------------------
export const Form = ({ className, children, onSubmit }: Box & { onSubmit?: () => void }) => (
  <form
    className={className}
    onSubmit={(e) => {
      e.preventDefault();
      onSubmit?.();
    }}
  >
    <FormStack>{children}</FormStack>
  </form>
);
export const Field = ({ label, hint, error, className, children }: Box & { label: string; hint?: string; error?: string | null }) => (
  <UiField label={label} example={hint} error={error || undefined} className={className}>
    {children}
  </UiField>
);
type Text = { value: string; onChange: (value: string) => void; placeholder?: string; label?: string; disabled?: boolean; className?: string };
export const TextInput = ({ value, onChange, placeholder, label, disabled, className }: Text) => <Input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={label} disabled={disabled} className={className} />;
export const LongText = ({ value, onChange, placeholder, label, disabled, rows = 3, onEnter, className }: Text & { rows?: number; /** Enter alone (Shift+Enter still breaks the line). */ onEnter?: () => void }) => (
  <Textarea
    value={value}
    onChange={(e) => onChange(e.target.value)}
    placeholder={placeholder}
    aria-label={label}
    disabled={disabled}
    rows={rows}
    autoGrow
    className={className}
    onKeyDown={(e) => {
      if (onEnter && e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
        e.preventDefault();
        onEnter();
      }
    }}
  />
);
export const SearchInput = ({ value, onChange, placeholder, label, className }: Text) => <SearchField value={value} onChange={(e) => onChange(e.target.value)} onClear={() => onChange("")} placeholder={placeholder} aria-label={label ?? placeholder} className={className} />;
type Option = { value: string; label: string; description?: string };
export const Select = ({ value, onChange, options, placeholder, label, small, className }: { value: string; onChange: (value: string) => void; options: Option[]; placeholder?: string; label?: string; small?: boolean; className?: string }) => <UiSelect value={value} onValueChange={onChange} options={options} placeholder={placeholder} aria-label={label} size={small ? "sm" : "md"} className={className} />;
export const Checkbox = ({ checked, onChange, label }: { checked: boolean | "indeterminate"; onChange: (checked: boolean) => void; label: string }) => <UiCheckbox checked={checked} onCheckedChange={onChange} aria-label={label} />;
export const Switch = ({ checked, onChange, label }: { checked: boolean; onChange: (checked: boolean) => void; label: string }) => <UiSwitch checked={checked} onCheckedChange={onChange} aria-label={label} />;
export const Segmented = ({ value, onChange, options, label, small }: { value: string; onChange: (value: string) => void; options: { value: string; label: string; count?: number }[]; label: string; small?: boolean }) => <UiSegmented value={value} onValueChange={onChange} options={options} label={label} size={small ? "sm" : "md"} />;

// ---------------------------------------------------------------------------------------------------------------
// Showing
// ---------------------------------------------------------------------------------------------------------------
export const List = ({ className, children }: Box) => <UiList className={className}>{children}</UiList>;
export const ListRow = ({ title, meta, lead, trailing, current, onPress, className }: { title: string; meta?: React.ReactNode; lead?: React.ReactNode; trailing?: React.ReactNode; current?: boolean; onPress?: () => void; className?: string }) => <UiListRow title={title} meta={meta} lead={lead} trailing={trailing ? <span className="ak-row__end">{trailing}</span> : undefined} aria-current={current || undefined} onClick={onPress} className={className} />;
export const Chip = ({ tone = "neutral", icon, className, children }: Box & { tone?: ChipTone; icon?: IconName }) => (
  <UiChip tone={tone} icon={icon} className={className}>
    {children}
  </UiChip>
);
export const Count = ({ children }: { children: React.ReactNode }) => <CountBadge>{children}</CountBadge>;
export { Icon };
export const Tabs = ({ value, onChange, items, label, children }: { value: string; onChange: (value: string) => void; items: { value: string; label: string; count?: number }[]; label: string; children: React.ReactNode }) => (
  <UiTabs value={value} onValueChange={onChange} items={items} label={label}>
    <TabPanel value={value}>{children}</TabPanel>
  </UiTabs>
);
export const StepTrack = ({ steps, label }: { steps: { key: string; label: string; icon?: IconName; state?: "done" | "now" | "after" | "failed" }[]; label: string }) => <UiStepTrack aria-label={label} steps={steps.map((s) => ({ ...s, icon: s.icon ?? (s.state === "failed" ? "alert" : s.state === "done" ? "check" : "dash") }))} />;

// ---------------------------------------------------------------------------------------------------------------
// States
// ---------------------------------------------------------------------------------------------------------------
export const Skeleton = ({ rows = 4, className }: { rows?: number; className?: string }) => (
  <div className={cx("ak-skel", className)} aria-busy="true" aria-label={w("loading")}>
    {Array.from({ length: rows }, (_, i) => (
      // biome-ignore lint/suspicious/noArrayIndexKey: placeholders with no identity
      <div key={i} className="ak-skel__row">
        <UiSkeleton width={`${46 - ((i * 7) % 22)}%`} />
        <UiSkeleton width={`${78 - ((i * 11) % 30)}%`} />
      </div>
    ))}
  </div>
);
export { Spinner };
export const Empty = ({ icon, title, action, panel = true, className, children }: Box & { icon?: IconName; title: string; action?: React.ReactNode; panel?: boolean }) => (
  <EmptyState icon={icon} title={title} actions={action} size={panel ? "panel" : "page"} className={className}>
    {children}
  </EmptyState>
);
export const Alert = ({ tone = "neutral", title, action, className, children }: Box & { tone?: "neutral" | "warn" | "danger"; title?: string; action?: React.ReactNode }) => (
  <Notice tone={tone} icon={tone === "neutral" ? "info" : "alert"} title={title} action={action} className={className}>
    {children}
  </Notice>
);

/**
 * What the person did not let this app read, where its answer would be. Drawn by the kit from a read the platform
 * refused with `not_lent`, or by a page that knows it some other way.
 */
export function NotLent({ what, className }: { what?: string; className?: string }) {
  return (
    <EmptyState
      icon="lock"
      title={w("notLentTitle")}
      size="panel"
      className={className}
      actions={
        proto.review === "ask" ? (
          <UiButton size="sm" className="ak-review" onClick={() => app.review(what ?? "")}>
            {w("review")}
          </UiButton>
        ) : undefined
      }
    >
      {w("notLentLine", { app: BOOT.appName ?? "", what: what ? w(`lent.${what}`) : w("lent.this") })}
      {proto.review === "ask" ? "" : ` ${w("notLentPoint")}`}
    </EmptyState>
  );
}

/** One part for a watch's states: placeholders, "still loading" after 2 seconds, an error with a retry, nothing there. */
export function Watch<T>({ watch, empty, isEmpty, rows = 4, children }: { watch: Watched<T>; /** What to say when there is nothing. */ empty?: { icon?: IconName; title: string; line?: string; action?: React.ReactNode }; isEmpty?: (data: T) => boolean; rows?: number; children: (data: T) => React.ReactNode }) {
  if (watch.status === "error" && watch.error?.code === "not_lent") return <NotLent what={watch.error.what} />;
  if (watch.status === "error" && watch.data === undefined)
    return (
      <EmptyState
        icon="alert"
        title={w("couldNotLoad")}
        size="panel"
        actions={
          <UiButton size="sm" icon="refresh" onClick={watch.retry}>
            {w("tryAgain")}
          </UiButton>
        }
      >
        {watch.error?.message}
      </EmptyState>
    );
  if (watch.data === undefined)
    return (
      <>
        <Skeleton rows={rows} />
        {watch.status === "slow" && (
          <p className="ak-slow" role="status">
            <Spinner size={14} /> {w("stillLoading")}
          </p>
        )}
      </>
    );
  const none = isEmpty ? isEmpty(watch.data) : Array.isArray(watch.data) && watch.data.length === 0;
  if (none && empty)
    return (
      <EmptyState icon={empty.icon ?? "inbox"} title={empty.title} size="panel" actions={empty.action}>
        {empty.line}
      </EmptyState>
    );
  return (
    <>
      {watch.status === "error" && (
        <Notice tone="warn" icon="alert" action={<UiButton size="sm" onClick={watch.retry}>{w("tryAgain")}</UiButton>}>
          {w("stale")}
        </Notice>
      )}
      {children(watch.data)}
    </>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Over the page
// ---------------------------------------------------------------------------------------------------------------
/**
 * A dialog. The kit tells the host, which dims the rest of the window to match. Escape, a press on the dimmed part or
 * leaving the app always closes it, whatever the page does with `onClose`: a page cannot hold the window.
 */
export function Dialog({ open: asked, onClose, title, description, size = "sm", actions, children }: { open: boolean; onClose?: () => void; title: string; description?: string; size?: "sm" | "md" | "lg"; /** The dialog's buttons, the main one last. */ actions?: React.ReactNode; children?: React.ReactNode }) {
  const [cleared, setCleared] = useState(false);
  useEffect(() => {
    if (!asked) setCleared(false);
  }, [asked]);
  const shown = asked && !cleared;
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!shown) return;
    app.dim(true);
    const off = app.on("undim", () => {
      setCleared(true);
      close.current?.();
    });
    return () => {
      off();
      app.dim(false);
    };
  }, [shown]);
  return (
    <UiDialog
      open={shown}
      onOpenChange={(next) => {
        if (next) return;
        setCleared(true);
        onClose?.();
      }}
      title={title}
      description={description}
      size={size}
      closeLabel={w("close")}
    >
      {children !== undefined && <DialogBody>{children}</DialogBody>}
      {actions && <DialogFooter>{actions}</DialogFooter>}
    </UiDialog>
  );
}
/** A question with two answers before something that cannot be undone. */
export function Confirm({ open, onClose, title, line, yes, danger, busy, onYes }: { open: boolean; onClose: () => void; title: string; line?: string; yes: string; danger?: boolean; busy?: boolean; onYes: () => void }) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      description={line}
      actions={
        <>
          <UiButton onClick={onClose}>{w("cancel")}</UiButton>
          <UiButton variant={danger ? "danger" : "primary"} loading={busy} onClick={onYes}>
            {yes}
          </UiButton>
        </>
      }
    />
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Navigation, driven by the route: the product draws none inside an app
// ---------------------------------------------------------------------------------------------------------------
const under = (route: string, path: string) => path === "/" ? route === "/" : route === path || route.startsWith(`${path}/`);

/** Tabs across the top of a page. Each is a route of the app: a press asks the host to move. */
export function NavTabs({ items, label, children }: { items: { to: string; label: string; count?: number }[]; label: string; children: React.ReactNode }) {
  const { route, go } = useRoute();
  const current = [...items].sort((a, b) => b.to.length - a.to.length).find((i) => under(route, i.to)) ?? items[0];
  if (!current) return null;
  return (
    <UiTabs value={current.to} onValueChange={go} label={label} items={items.map((i) => ({ value: i.to, label: i.label, count: i.count }))}>
      <TabPanel value={current.to}>{children}</TabPanel>
    </UiTabs>
  );
}
/** The way back up, for a page reached from a list. */
export function BackRow({ to, label }: { to: string; label: string }) {
  return (
    <div className="ak-back">
      <UiButton variant="ghost" size="sm" icon="chevronLeft" onClick={() => (proto.back === "message" ? app.back(to) : app.go(to))}>
        {label}
      </UiButton>
    </div>
  );
}
/**
 * A list beside the page. On a narrow screen it is the list alone until something is open, then the page alone with a
 * back row over it.
 */
export function ListAndPage({ list, open, back, children }: { list: React.ReactNode; /** Something of the list is open. */ open: boolean; back: { to: string; label: string }; children: React.ReactNode }) {
  return (
    <div className="ak-lap" data-open={open || undefined}>
      <div className="ak-lap__list">{list}</div>
      <div className="ak-lap__page">
        <div className="ak-lap__back">
          <BackRow to={back.to} label={back.label} />
        </div>
        {children}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Workspace things by id. A page's code can read anything drawn in its frame, so the kit draws only what the app
// could read anyway: the host answers a lookup with a name only where the app's reach covers it.
// ---------------------------------------------------------------------------------------------------------------
const found = new Map<string, Found>();
let asking: { kind: string; id: string }[] = [];
let foundRev = 0;
const foundSubs = new Set<() => void>();
function useThing(kind: string, id: string): Found | undefined {
  const key = `${kind}:${id}`;
  const rev = useSyncExternalStore(
    (f) => {
      foundSubs.add(f);
      return () => void foundSubs.delete(f);
    },
    () => foundRev,
  );
  useEffect(() => {
    if (found.has(key) || asking.some((a) => a.kind === kind && a.id === id)) return;
    if (!asking.length)
      queueMicrotask(() => {
        const batch = asking;
        asking = [];
        app.lookup(batch).then(
          (all) => {
            for (const f of all) found.set(`${f.kind}:${f.id}`, f);
            foundRev++;
            for (const f of foundSubs) f();
          },
          () => {},
        );
      });
    asking.push({ kind, id });
  }, [key, kind, id]);
  void rev;
  return found.get(key);
}
/** A person of the app's audience, by id: face and name. Anyone else reads "Someone". */
export function Person({ id, handle, className }: { id: string; /** Their handle after the name. */ handle?: boolean; className?: string }) {
  const p = useThing("person", id);
  const name = p ? (p.hidden ? w("someone") : (p.name ?? w("someone"))) : "";
  return (
    <span className={cx("ak-person", className)} data-unknown={p?.hidden || undefined}>
      {p ? <Avatar name={name} size="sm" /> : <UiSkeleton shape="circle" width={24} height={24} />}
      <span className="ak-person__text">
        <span className="ak-person__name">{p ? name : <UiSkeleton width={96} />}</span>
        {handle && p?.handle && <span className="ak-person__handle"> @{p.handle}</span>}
      </span>
    </span>
  );
}
/** Picks one person among the app's audience. */
export function PersonPicker({ value, onChange, label, placeholder }: { value: string | undefined; onChange: (id: string) => void; label: string; placeholder?: string }) {
  const [people, setPeople] = useState<Found[]>([]);
  useEffect(() => {
    app.people("").then(setPeople, () => {});
  }, []);
  return (
    <SearchSelect
      value={value}
      onValueChange={onChange}
      aria-label={label}
      placeholder={placeholder ?? w("pickPerson")}
      labels={{ search: w("searchPeople"), searchPlaceholder: w("searchPeople"), noResults: w("noOne"), list: label }}
      options={people.map((p) => ({ value: p.id, label: p.name ?? "", description: p.handle ? `@${p.handle}` : undefined, leading: <Avatar name={p.name ?? ""} size="xs" /> }))}
    />
  );
}
const THING_ICON: Record<string, IconName> = { channel: "channel", file: "document", page: "book", task: "issue" };
/** A channel, file, wiki page or task by id. It shows the name only where the app's reach covers it. A press opens it in the product. */
export function Thing({ kind, id, className }: { kind: "channel" | "file" | "page" | "task"; id: string; className?: string }) {
  const t = useThing(kind, id);
  const named = t && !t.hidden && t.name;
  return (
    <button type="button" className={cx("ak-thing", className)} data-unnamed={t && !named ? "" : undefined} onClick={() => app.open(kind, id)}>
      <Icon name={THING_ICON[kind] ?? "document"} size={14} />
      <span className="ak-thing__name">{t ? named || w(`a.${kind}`) : "…"}</span>
    </button>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Executions: they only draw. A page reads its executions through its app's own tools.
// ---------------------------------------------------------------------------------------------------------------
export type ExecutionState = "running" | "sleeping" | "waiting" | "halted" | "done" | "failed" | "cancelled";
const EXEC: Record<ExecutionState, { icon: IconName; tone: ChipTone }> = {
  running: { icon: "spinner", tone: "info" },
  sleeping: { icon: "clock", tone: "neutral" },
  waiting: { icon: "waiting", tone: "neutral" },
  halted: { icon: "alert", tone: "waiting" },
  done: { icon: "check", tone: "done" },
  failed: { icon: "close", tone: "neutral" },
  cancelled: { icon: "stop", tone: "neutral" },
};
export const ExecutionChip = ({ state, className }: { state: ExecutionState; className?: string }) => (
  <UiChip tone={EXEC[state].tone} icon={EXEC[state].icon} className={className}>
    {w(`exec.${state}`)}
  </UiChip>
);

// ---------------------------------------------------------------------------------------------------------------
// The kit mounts the page: a page gets nothing of react-dom
// ---------------------------------------------------------------------------------------------------------------
class Crash extends React.Component<{ children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? (
      <EmptyState icon="alert" title={w("crashed")} size="page">
        {w("crashedLine")}
      </EmptyState>
    ) : (
      this.props.children
    );
  }
}
function mount(PageOfApp: React.ComponentType) {
  const el = document.createElement("div");
  el.id = "ak-root";
  document.body.appendChild(el);
  installTitleTips();
  const words = { close: w("close"), more: w("more"), discardChanges: w("discardChanges"), discard: w("discard"), keepEditing: w("keepEditing") };
  createRoot(el).render(
    <KitWords value={words}>
      {/* Radix writes `dir="ltr"` on its own roots (tabs, menus) unless it is told the page's direction. */}
      <Direction.Provider dir={document.documentElement.dir === "rtl" ? "rtl" : "ltr"}>
        <Crash>
          <PageOfApp />
        </Crash>
      </Direction.Provider>
    </KitWords>,
  );
  // PROTOTYPE only: tells the host when the page first drew, for its read-out.
  requestAnimationFrame(() => requestAnimationFrame(() => parent.postMessage({ agentes: 1, type: "painted" }, "*")));
}

const kit = {
  useWatch, useCall, useRoute, useViewer, useLocale, open,
  Page, Section, Card, Stack, Row, Grid, Divider,
  Button, Link, Menu, MoreMenu, MenuItem,
  Form, Field, TextInput, LongText, SearchInput, Select, Checkbox, Switch, Segmented,
  List, ListRow, Chip, Count, Icon, Tabs, StepTrack,
  Skeleton, Spinner, Empty, Alert, NotLent, Watch,
  Dialog, Confirm,
  NavTabs, BackRow, ListAndPage,
  Person, PersonPicker, Thing,
  ExecutionChip,
};
/** What the opt-in pieces (the table) are built on: the platform's own code, never a page's. */
const inner = { UiButton, UiCheckbox, Icon, EmptyState, cx, w };
(window as unknown as { __kit: unknown }).__kit = { React, jsx, kit, inner, mount, opt: {} };
export type Inner = typeof inner;
