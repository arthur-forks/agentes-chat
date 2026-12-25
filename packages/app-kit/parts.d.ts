/** The parts of a page. The table, the chart, the date input and what shows files are apart: `/table`, `/chart`,
 * `/date`, `/files`, `/things`. */
import type { ReactNode } from "react";
import type { CallState, WatchResult } from "./index";
import type { IconName } from "./names";

/** A step of the spacing scale: the token `--space-<gap>`. */
export type Gap = 1 | 2 | 3 | 4 | 6 | 8;

// biome-ignore lint/complexity/noUselessEmptyExport: a type file exports all that is in it unless it says so
export {};

interface Boxed {
  /** For the outer box's size and margin alone. */
  className?: string;
}

// ── Laying out ───────────────────────────────────────────────────────────────

export interface PageProps extends Boxed {
  title: string;
  /** A quiet line under the title: what the page holds now. */
  meta?: ReactNode;
  /** The page's buttons, at the end of the title's line, the main one last. */
  actions?: ReactNode;
  /** Before the title: a `BackRow`'s place on a page inside another. */
  lead?: ReactNode;
  /**
   * How wide the page grows on a large screen: `regular` for reading and forms, `wide` for tables.
   * @default "regular"
   */
  width?: "regular" | "wide";
  children?: ReactNode;
}
/** The page: its title, its buttons and its content. It keeps clear of what covers the phone's foot. */
export declare function Page(props: PageProps): ReactNode;

export interface SectionProps extends Boxed {
  title?: string;
  /** What it is for, in plain sentences, behind an ⓘ after the title. */
  hint?: string;
  actions?: ReactNode;
  children?: ReactNode;
}
/** A part of the page under a title of its own. */
export declare function Section(props: SectionProps): ReactNode;

export interface CardProps extends Boxed {
  title?: string;
  meta?: ReactNode;
  icon?: IconName;
  actions?: ReactNode;
  children?: ReactNode;
}
export declare function Card(props: CardProps): ReactNode;

export interface StackProps extends Boxed {
  /** @default 4 */
  gap?: Gap;
  align?: "stretch" | "start" | "center" | "end";
  children?: ReactNode;
}
/** One under another. */
export declare function Stack(props: StackProps): ReactNode;

export interface RowProps extends Boxed {
  /** @default 2 */
  gap?: Gap;
  align?: "center" | "start" | "baseline" | "end";
  justify?: "start" | "between" | "end";
  /**
   * Whether what doesn't fit goes to a next line.
   * @default true
   */
  wrap?: boolean;
  children?: ReactNode;
}
/** Side by side. */
export declare function Row(props: RowProps): ReactNode;

export interface GridProps extends Boxed {
  /**
   * How wide each cell wants to be: as many go on a line as fit.
   * @default "regular"
   */
  cells?: "narrow" | "regular" | "wide";
  /** @default 3 */
  gap?: Gap;
  children?: ReactNode;
}
export declare function Grid(props: GridProps): ReactNode;

export declare function Divider(props: Boxed): ReactNode;

export interface ScrollAreaProps extends Boxed {
  label: string;
  /** How tall it grows before it scrolls. As tall as its place when left out. */
  size?: "sm" | "md" | "lg";
  children?: ReactNode;
}
/** A box that scrolls by itself, fading where there is more. */
export declare function ScrollArea(props: ScrollAreaProps): ReactNode;

// ── Acting ───────────────────────────────────────────────────────────────────

export interface ButtonProps extends Boxed {
  /**
   * `main` for the one thing the place is for, at most one.
   * @default "quiet"
   */
  variant?: "main" | "quiet" | "danger";
  size?: "sm" | "md";
  icon?: IconName;
  /** Read aloud. A button with an icon and no words needs one. */
  label?: string;
  loading?: boolean;
  disabled?: boolean;
  /** What `useCall` returned: loading while it runs, locked with the reason while the app is Paused. */
  call?: CallState;
  onPress?: () => void;
  children?: ReactNode;
}
export declare function Button(props: ButtonProps): ReactNode;

export interface SplitButtonProps extends Omit<ButtonProps, "label" | "children"> {
  /** The other ways to do it: `MenuItem`s. */
  menu: ReactNode;
  /** The menu's name, read aloud. */
  label: string;
  children: ReactNode;
}
/** A button with the other ways to do the same beside it. */
export declare function SplitButton(props: SplitButtonProps): ReactNode;

export interface MenuProps extends Boxed {
  /** The button's words. */
  title: string;
  icon?: IconName;
  /** @default "quiet" */
  variant?: "main" | "quiet" | "danger";
  size?: "sm" | "md";
  disabled?: boolean;
  /** `MenuItem`s. */
  children: ReactNode;
}
export declare function Menu(props: MenuProps): ReactNode;

export interface MoreMenuProps extends Boxed {
  /** Read aloud: "Actions for order 12". */
  label?: string;
  disabled?: boolean;
  loading?: boolean;
  children: ReactNode;
}
/** The ⋯ at the end of a row or a card. */
export declare function MoreMenu(props: MoreMenuProps): ReactNode;

export interface MenuItemProps extends Boxed {
  icon?: IconName;
  tone?: "neutral" | "danger";
  /** A quiet line under its words. */
  meta?: ReactNode;
  disabled?: boolean;
  call?: CallState;
  onPress?: () => void;
  children: ReactNode;
}
export declare function MenuItem(props: MenuItemProps): ReactNode;

export interface LinkProps extends Boxed {
  /** A route of the app: "/orders/12". */
  to: string;
  children: ReactNode;
}
/** Words that move inside the app. */
export declare function Link(props: LinkProps): ReactNode;

// ── Filling in ───────────────────────────────────────────────────────────────

/** What every part a person fills in takes. */
export interface InputProps<Value> extends Boxed {
  value: Value;
  onChange: (value: Value) => void;
  /** Read aloud. Inside a `Field` the field's own names it. */
  label?: string;
  disabled?: boolean;
}

/** One choice. */
export interface Option<Value extends string = string> {
  value: Value;
  title: string;
  /** A quiet line under it. */
  meta?: string;
  icon?: IconName;
  /** Choices in a row with the same group get its name as a heading. */
  group?: string;
  disabled?: boolean;
}

export interface FormProps extends Boxed {
  /** The main button's words. */
  submit: string;
  onSubmit: () => void;
  /** The call it sends: the form is off while it runs, and shows its error over the buttons. */
  call?: CallState;
  /** Whether the main button is off. The fields stay on. */
  disabled?: boolean;
  /** Other buttons, before the main one. */
  actions?: ReactNode;
  children: ReactNode;
}
/** Fields one under another and a button that sends them. Enter sends too. */
export declare function Form(props: FormProps): ReactNode;

export interface FieldProps extends Boxed {
  /** Shown over the control, and its name read aloud. */
  label: string;
  /** What it is for, in plain sentences, behind an ⓘ after the label. */
  hint?: string;
  /** A format, under the control: "Like 12.345.678/0001-90". */
  example?: string;
  /** What is wrong, in the example's place. */
  error?: string | null;
  children: ReactNode;
}
export declare function Field(props: FieldProps): ReactNode;

export interface TextInputProps extends InputProps<string> {
  /**
   * What it holds, for the phone's keyboard and the browser's own help.
   * @default "text"
   */
  kind?: "text" | "email" | "phone" | "url";
  placeholder?: string;
  maxLength?: number;
}
export declare function TextInput(props: TextInputProps): ReactNode;

export interface LongTextProps extends InputProps<string> {
  placeholder?: string;
  /**
   * Lines it starts with. It grows with its text.
   * @default 4
   */
  rows?: number;
  maxLength?: number;
}
export declare function LongText(props: LongTextProps): ReactNode;

export interface SearchInputProps extends InputProps<string> {
  label: string;
  placeholder?: string;
  size?: "sm" | "md";
}
export declare function SearchInput(props: SearchInputProps): ReactNode;

export interface NumberInputProps extends InputProps<number | null> {
  min?: number;
  max?: number;
  /**
   * Digits it keeps after the point.
   * @default 0
   */
  digits?: number;
  /** After the number: "kg". */
  unit?: string;
  placeholder?: string;
}
/** A number, written in the viewer's language. `null` while it holds none. */
export declare function NumberInput(props: NumberInputProps): ReactNode;

export interface SelectProps<Value extends string> extends Omit<InputProps<Value>, "value"> {
  value: Value | null;
  options: readonly Option<Value>[];
  placeholder?: string;
  size?: "sm" | "md";
}
export declare function Select<Value extends string>(props: SelectProps<Value>): ReactNode;
/** A `Select` with a search over its choices, for a long list. */
export declare function SearchSelect<Value extends string>(props: SelectProps<Value>): ReactNode;

export interface CheckboxProps extends Omit<InputProps<boolean>, "value"> {
  /** `"some"`: a part of what it stands for. */
  value: boolean | "some";
  /** Its words. Without them it needs a `label`. */
  children?: ReactNode;
}
export declare function Checkbox(props: CheckboxProps): ReactNode;

export interface RadioGroupProps<Value extends string> extends Omit<InputProps<Value>, "value"> {
  value: Value | null;
  options: readonly Option<Value>[];
}
export declare function RadioGroup<Value extends string>(props: RadioGroupProps<Value>): ReactNode;

export interface SwitchProps extends InputProps<boolean> {
  /** Its words. Without them it needs a `label`. */
  children?: ReactNode;
}
export declare function Switch(props: SwitchProps): ReactNode;

export interface SegmentedProps<Value extends string> extends InputProps<Value> {
  options: readonly { value: Value; title: string; count?: number; disabled?: boolean }[];
  size?: "sm" | "md";
}
/** One of a few choices, side by side. */
export declare function Segmented<Value extends string>(props: SegmentedProps<Value>): ReactNode;

export interface TimeInputProps extends Omit<InputProps<string>, "value"> {
  /** A time of day, as "09:30". */
  value: string | null;
  /**
   * Minutes between the times it offers.
   * @default 15
   */
  step?: number;
  /** What it says with no time. "Choose" in the viewer's language when left out. */
  placeholder?: string;
}
export declare function TimeInput(props: TimeInputProps): ReactNode;

export interface ChipsInputProps extends Omit<InputProps<readonly string[]>, "onChange"> {
  onChange: (value: string[]) => void;
  /** What can be picked. Without it, whatever is typed is taken at Enter or a comma. */
  options?: readonly Option[];
  placeholder?: string;
}
/** Several short values in one field. */
export declare function ChipsInput(props: ChipsInputProps): ReactNode;

// ── Showing ──────────────────────────────────────────────────────────────────

export interface ListProps extends Boxed {
  label?: string;
  children?: ReactNode;
}
export declare function List(props: ListProps): ReactNode;

export interface ListRowProps extends Boxed {
  title: string;
  meta?: ReactNode;
  /** An icon or a small picture, before the title. */
  lead?: ReactNode;
  /** A chip, a date or a number, at the end of the title's line. */
  trailing?: ReactNode;
  /** Buttons or a `MoreMenu`, at the row's end. */
  actions?: ReactNode;
  /** The route a press on the row moves to. The row of the open route shows as chosen. */
  to?: string;
  onPress?: () => void;
}
export declare function ListRow(props: ListRowProps): ReactNode;

export interface ChipProps extends Boxed {
  icon?: IconName;
  /** `waiting` for what waits on a person alone. */
  tone?: "neutral" | "waiting" | "done" | "info";
  size?: "sm" | "md";
  children: ReactNode;
}
/** A state or a category, in a word. */
export declare function Chip(props: ChipProps): ReactNode;

export interface CountProps extends Boxed {
  value: number;
  /** What it counts, read aloud: "4 late orders". */
  label?: string;
}
export declare function Count(props: CountProps): ReactNode;

export interface TabsProps<Value extends string> extends Boxed {
  label: string;
  value: Value;
  onChange: (value: Value) => void;
  items: readonly { value: Value; title: string; count?: number }[];
  /** What the chosen tab shows. */
  children?: ReactNode;
}
/** Views of one place, which the route knows nothing of. `NavTabs` are routes. */
export declare function Tabs<Value extends string>(props: TabsProps<Value>): ReactNode;

export interface DisclosureProps extends Boxed {
  title: string;
  /** Left out, it keeps itself, closed at first. */
  open?: boolean;
  onOpen?: () => void;
  onClose?: () => void;
  children: ReactNode;
}
/** What most people never need, behind a line that opens it in place. */
export declare function Disclosure(props: DisclosureProps): ReactNode;

export interface TipProps extends Boxed {
  /** What it says: a few plain words. */
  title: string;
  /** What it hangs from. */
  children: ReactNode;
}
/** A few words over something, on hover, focus or a long press. */
export declare function Tip(props: TipProps): ReactNode;

export interface HintProps extends Boxed {
  /** What it is about, read aloud. */
  label: string;
  /** Plain sentences. */
  children: string;
}
/** An ⓘ that opens a sentence or two. */
export declare function Hint(props: HintProps): ReactNode;

export interface KeyProps extends Boxed {
  /** One key: "Enter". */
  children: string;
}
export declare function Key(props: KeyProps): ReactNode;

export interface IconProps extends Boxed {
  name: IconName;
  /**
   * 14, 16 or 20 pixels.
   * @default "md"
   */
  size?: "sm" | "md" | "lg";
  tone?: "muted" | "ok" | "warn" | "danger";
  /** Read aloud. Without it the icon only decorates. */
  label?: string;
}
export declare function Icon(props: IconProps): ReactNode;

export interface MeterProps extends Boxed {
  label: string;
  value: number;
  max: number;
  size?: "sm" | "md";
}
/** How much of something is used. Past `max` it turns red. */
export declare function Meter(props: MeterProps): ReactNode;

export interface StepTrackProps extends Boxed {
  label: string;
  steps: readonly {
    id: string;
    title: string;
    icon?: IconName;
    /** When, or how long: "09:30". */
    meta?: string;
    /** `now` the one under way or waiting, `halted` the one that stopped until a person decides. */
    state: "done" | "now" | "after" | "halted";
  }[];
}
/** The steps of a Durable execution, or of any work, on one line. */
export declare function StepTrack(props: StepTrackProps): ReactNode;

export interface MarkdownProps extends Boxed {
  /** The Markdown. HTML in it shows as text, and a link to a route of the app moves there. */
  text: string;
}
export declare function Markdown(props: MarkdownProps): ReactNode;

// ── States ───────────────────────────────────────────────────────────────────

export interface SkeletonProps extends Boxed {
  /**
   * The shape of what is on its way.
   * @default "lines"
   */
  kind?: "lines" | "list" | "cards";
  /**
   * How many.
   * @default 3
   */
  count?: number;
}
export declare function Skeleton(props: SkeletonProps): ReactNode;

export interface SpinnerProps extends Boxed {
  /** @default "md" */
  size?: "sm" | "md" | "lg";
  label?: string;
}
export declare function Spinner(props: SpinnerProps): ReactNode;

export interface EmptyProps extends Boxed {
  title: string;
  icon?: IconName;
  actions?: ReactNode;
  /**
   * `page` for a whole page, `panel` for a card or a column, `line` inside a list.
   * @default "panel"
   */
  size?: "page" | "panel" | "line";
  /** One line: what will be here, or how to get it. */
  children?: ReactNode;
}
export declare function Empty(props: EmptyProps): ReactNode;

export interface AlertProps extends Boxed {
  /** @default "neutral" */
  tone?: "neutral" | "warn" | "danger";
  title?: string;
  actions?: ReactNode;
  children?: ReactNode;
}
export declare function Alert(props: AlertProps): ReactNode;

export interface NotLentProps extends Boxed {
  /** What was not lent: a refusal's `what`. */
  what?: string;
  /**
   * `line` for a place one line high.
   * @default "panel"
   */
  size?: "panel" | "line";
}
/** "Not shown", with the way to lend the app what it asks to read. `WatchView` draws it by itself. */
export declare function NotLent(props: NotLentProps): ReactNode;

export interface WatchViewProps<Data> extends Boxed {
  /** What `useWatch` returned. */
  watch: WatchResult<Data>;
  /** Draws the answer. A failed or a slow read keeps the last one on screen. */
  children: (data: Data) => ReactNode;
  /** Whether an answer has nothing to show. An empty list has nothing when left out. */
  isEmpty?: (data: Data) => boolean;
  /** In place of an answer with nothing to show: an `Empty`. */
  empty?: ReactNode;
  /** While the first answer is on its way: a `Skeleton` of its shape. */
  skeleton?: ReactNode;
  /**
   * `line` for a place one line high.
   * @default "panel"
   */
  size?: "panel" | "line";
}
/** Draws a Watch: on its way, slow, failed with "Try again", not lent, empty, or its answer. */
export declare function WatchView<Data>(props: WatchViewProps<Data>): ReactNode;

// ── Over the page ────────────────────────────────────────────────────────────

export interface DialogProps extends Boxed {
  open: boolean;
  onClose: () => void;
  title: string;
  /** A sentence under the title. */
  meta?: string;
  size?: "sm" | "md" | "lg";
  /** Its buttons, at its foot, the main one last. A `Form` inside brings its own. */
  actions?: ReactNode;
  children?: ReactNode;
}
/** Over the page's middle, and from its foot on a narrow one. */
export declare function Dialog(props: DialogProps): ReactNode;

export interface ConfirmProps extends Boxed {
  open: boolean;
  onClose: () => void;
  title: string;
  /** The words of the button that does it: "Delete order". */
  action: string;
  /** @default "main" */
  variant?: "main" | "danger";
  call?: CallState;
  onPress: () => void;
  /** What happens then, in a sentence or two. */
  children?: ReactNode;
}
/** Asks before something that is hard to take back. `onPress` says what to run and closes it. */
export declare function Confirm(props: ConfirmProps): ReactNode;

export interface PopoverProps extends Boxed {
  /** The words of the button that opens it. */
  title: string;
  icon?: IconName;
  /** @default "quiet" */
  variant?: "main" | "quiet" | "danger";
  size?: "sm" | "md";
  disabled?: boolean;
  /** Left out, it keeps itself. */
  open?: boolean;
  onOpen?: () => void;
  onClose?: () => void;
  children: ReactNode;
}
/** A small card a button opens. */
export declare function Popover(props: PopoverProps): ReactNode;

export interface HoverCardProps extends Boxed {
  /** The card's name, read aloud. */
  label: string;
  /** What the card shows. */
  card: ReactNode;
  /** What it hangs from: some words or a chip, with no control in it. */
  children: ReactNode;
}
/** More about something, on hover or a press. */
export declare function HoverCard(props: HoverCardProps): ReactNode;

// ── Moving inside the app ────────────────────────────────────────────────────

export interface NavTabsProps extends Boxed {
  label: string;
  /** The tab of the open route is the one whose `to` it starts with, the longest first. */
  items: readonly { to: string; title: string; count?: number }[];
}
/** The app's places, across the top of a page. */
export declare function NavTabs(props: NavTabsProps): ReactNode;

export interface ListAndPageProps extends Boxed {
  /** The list's own route: "/orders". A route under it is a page. */
  to: string;
  /** The list's name, on the way back to it. */
  title: string;
  list: ReactNode;
  /** The open page. */
  children?: ReactNode;
  /** Beside the list while no page is open, on a wide screen. */
  empty?: ReactNode;
}
/** A list beside its page. On a narrow screen, the list, then the page with a way back. */
export declare function ListAndPage(props: ListAndPageProps): ReactNode;

export interface BackRowProps extends Boxed {
  /** Where it goes when there is nothing to step back to. */
  to: string;
  /** Where that is: "Orders". */
  title: string;
}
export declare function BackRow(props: BackRowProps): ReactNode;

// ── Durable executions ───────────────────────────────────────────────────────

export interface ExecutionChipProps extends Boxed {
  state: "running" | "sleeping" | "waiting" | "halted" | "done" | "cancelled";
  size?: "sm" | "md";
}
/** Where a Durable execution stands, in the product's words. A step that failed leaves it halted. */
export declare function ExecutionChip(props: ExecutionChipProps): ReactNode;
