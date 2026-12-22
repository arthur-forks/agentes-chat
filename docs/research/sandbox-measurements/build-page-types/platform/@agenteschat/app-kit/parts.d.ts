// The parts of the App kit as ADR 0410 §6 and §7 name them, cut to what the pages of this measurement draw.
import type { ReactNode } from "react";
type Box = { className?: string; children?: ReactNode };
/** What `useCall` returned, as a part takes it. */
export type AnyCall = { pending: boolean; refused: string | null };
export type IconName = "plus" | "archive" | "check" | "alert" | "search" | "clock" | "file" | "refresh";
export type Tone = "neutral" | "done" | "waiting" | "warn" | "danger";
export declare function Page(props: Box & { title: string; meta?: ReactNode; count?: ReactNode; back?: ReactNode; actions?: ReactNode }): ReactNode;
export declare function Section(props: Box & { title: string; actions?: ReactNode }): ReactNode;
export declare function Card(props: Box): ReactNode;
export declare function Stack(props: Box & { gap?: 1 | 2 | 3 | 4 | 6 }): ReactNode;
export declare function Row(props: Box & { gap?: 1 | 2 | 3 | 4 | 6; justify?: "start" | "between" | "end" }): ReactNode;
export declare function Grid(props: Box & { min?: number }): ReactNode;
export type ButtonProps = Box & {
  variant?: "main" | "quiet" | "danger";
  size?: "sm" | "md";
  loading?: boolean;
  disabled?: boolean;
  icon?: IconName;
  label?: string;
  call?: AnyCall;
  onPress?: () => void;
  /** @deprecated Use `variant` instead. */
  kind?: "main" | "quiet" | "danger";
  /** @deprecated Use `size="sm"` instead. */
  small?: boolean;
  /** @deprecated Use `loading` instead. */
  busy?: boolean;
};
export declare function Button(props: ButtonProps): ReactNode;
export declare function Link(props: Box & { to: string }): ReactNode;
export declare function Form(props: Box & { onSubmit?: () => void }): ReactNode;
export declare function Field(props: Box & { label: string; hint?: string; error?: string | null }): ReactNode;
export declare function TextInput(props: { value: string; onChange: (value: string) => void; placeholder?: string; label?: string; disabled?: boolean; className?: string }): ReactNode;
export declare function NumberInput(props: { value: number | null; onChange: (value: number | null) => void; label?: string; className?: string }): ReactNode;
export declare function Select(props: { value: string; onChange: (value: string) => void; options: { value: string; label: string }[]; label?: string; className?: string }): ReactNode;
export declare function Checkbox(props: { checked: boolean; onChange: (checked: boolean) => void; label: string }): ReactNode;
export declare function List(props: Box): ReactNode;
export declare function ListRow(props: { title: string; meta?: ReactNode; lead?: ReactNode; trailing?: ReactNode; current?: boolean; onPress?: () => void; className?: string }): ReactNode;
export declare function Chip(props: Box & { tone?: Tone; icon?: IconName }): ReactNode;
export declare function Empty(props: Box & { title: string; icon?: IconName; actions?: ReactNode }): ReactNode;
export declare function Alert(props: Box & { title?: string; tone?: Tone; actions?: ReactNode }): ReactNode;
export declare function Skeleton(props: { rows?: number; className?: string }): ReactNode;
export declare function Dialog(props: { open: boolean; onClose: () => void; title: string; actions?: ReactNode; children?: ReactNode }): ReactNode;
export declare function Confirm(props: { open: boolean; onClose: () => void; title: string; line?: string; yes: string; danger?: boolean; call?: AnyCall; onYes: () => void }): ReactNode;
export declare function Person(props: { id: string; className?: string }): ReactNode;
export declare function ExecutionChip(props: { state: "running" | "sleeping" | "waiting" | "halted" | "done" | "cancelled"; className?: string }): ReactNode;
export declare function WatchView<T>(props: { watch: WatchResult<T>; empty?: { title: string; line?: string }; isEmpty?: (data: T) => boolean; rows?: number; children: (data: T) => ReactNode }): ReactNode;

export type KitError = Error & { code: string; retryable: boolean; what?: string; reason?: string; appCode?: string };
export type WatchResult<T> = { status: "loading" | "slow" | "ok" | "error"; data: T | undefined; error: KitError | null; retry: () => void };
export type CallResult<I extends unknown[], O> = { run: (...input: I) => Promise<O>; pending: boolean; error: KitError | null; reset: () => void; refused: string | null };
export declare function useRoute(): { route: string; go: (path: string) => void; back: (fallback: string) => void };
/** @deprecated Use `useRoute` instead: `const { route, go } = useRoute()`. */
export declare function usePath(): [string, (path: string) => void];
export declare function useViewer(): { id: string; name: string; level: "use" | "edit" | "own" };
export declare function useLocale(): { language: string; dir: "ltr" | "rtl"; date: (at: string | number | Date, form?: "short" | "long") => string; time: (at: string | number | Date) => string; when: (at: string | number | Date) => string; number: (n: number, options?: Intl.NumberFormatOptions) => string };
export declare function open(kind: "channel" | "file" | "wiki" | "task" | "person" | "message", id: string): void;
export declare function copy(text: string): void;
export declare function connect(account: string): void;
