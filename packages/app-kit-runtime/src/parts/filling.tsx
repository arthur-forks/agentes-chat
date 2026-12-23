import type * as Kit from "@agenteschat/app-kit";
import type { Option } from "@agenteschat/app-kit";
import {
  Checkbox as Box,
  ChipField,
  Select as Choice,
  cx,
  FormActions,
  FormStack,
  Icon,
  Field as InField,
  Input,
  Locked,
  Button as PlainButton,
  Radio,
  RadioGroup as Radios,
  SearchSelect as SearchChoice,
  SearchField,
  Segmented as Segments,
  type SelectOption,
  Textarea,
  TimeSelect,
  Switch as Toggle,
  useFieldControl,
} from "@agenteschat/ui";
import { isValidElement, type ReactNode, useId, useMemo, useState } from "react";
import { useLocale } from "../hooks";
import { useSay } from "../page";
import { press } from "../refusal";
import { Button } from "./acting";
import { Alert } from "./states";

export const Form: typeof Kit.Form = ({ submit, onSubmit, call, disabled, actions, className, children }) => (
  <form
    className={className}
    noValidate
    onSubmit={(e) => {
      e.preventDefault();
      if (!disabled && !call?.pending && !call?.refused) press(onSubmit);
    }}
  >
    <FormStack>
      <Locked when={call?.pending ?? false}>
        <FormStack>{children}</FormStack>
      </Locked>
      {call?.error && <Alert tone="danger">{call.error.message}</Alert>}
      <FormActions>
        {actions}
        {call?.refused ? (
          <Button variant="main" call={call}>
            {submit}
          </Button>
        ) : (
          <PlainButton type="submit" variant="primary" wrap disabled={disabled} loading={call?.pending}>
            {submit}
          </PlainButton>
        )}
      </FormActions>
    </FormStack>
  </form>
);

/** The controls a `<label>` can't name: the field's name goes on them another way. */
const isGroup = (child: ReactNode) =>
  isValidElement(child) && [Segmented, RadioGroup].some((group) => child.type === group);

export const Field: typeof Kit.Field = ({ label, hint, example, error, className, children }) => {
  const say = useSay();
  return (
    <InField
      label={label}
      hint={hint ? { name: say("about", { label }), text: hint } : undefined}
      example={example}
      error={error || undefined}
      group={isGroup(children)}
      className={className}
    >
      {children}
    </InField>
  );
};

/** What each kind asks of the phone's keyboard and of the browser's own help. */
const KINDS = {
  text: { type: "text" },
  email: { type: "email", autoComplete: "email" },
  phone: { type: "tel", autoComplete: "tel" },
  url: { type: "url", autoComplete: "url" },
} as const;

export const TextInput: typeof Kit.TextInput = ({
  value,
  onChange,
  kind = "text",
  label,
  placeholder,
  maxLength,
  disabled,
  className,
}) => (
  <Input
    {...(KINDS[kind] ?? KINDS.text)}
    value={value}
    onChange={(e) => onChange(e.target.value)}
    aria-label={label}
    placeholder={placeholder}
    maxLength={maxLength}
    disabled={disabled}
    className={className}
  />
);

export const LongText: typeof Kit.LongText = ({
  value,
  onChange,
  label,
  placeholder,
  rows = 4,
  maxLength,
  disabled,
  className,
}) => (
  <Textarea
    autoGrow
    value={value}
    onChange={(e) => onChange(e.target.value)}
    aria-label={label}
    placeholder={placeholder}
    rows={rows}
    maxLength={maxLength}
    disabled={disabled}
    className={className}
  />
);

export const SearchInput: typeof Kit.SearchInput = ({
  value,
  onChange,
  label,
  placeholder,
  size,
  disabled,
  className,
}) => {
  const say = useSay();
  return (
    <SearchField
      size={size}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onClear={() => onChange("")}
      clearLabel={say("clearSearch")}
      aria-label={label}
      placeholder={placeholder}
      disabled={disabled}
      className={className}
    />
  );
};

/** The sign a language writes before a fraction, and its digits where they aren't ours. */
function signsOf(language: string) {
  const decimal = new Intl.NumberFormat(language).formatToParts(0.5).find((p) => p.type === "decimal")?.value ?? ".";
  const digits = [...new Intl.NumberFormat(language, { useGrouping: false }).format(9876543210)].reverse();
  return { decimal, digits };
}

/**
 * What was typed, as a number in that language: "1.234,5" in Portuguese is 1234.5. A lone sign of the other kind that
 * can't be a group's ("1.5" there, a price copied from elsewhere) is taken for the fraction's.
 */
export function numberFrom(text: string, language: string): number | null {
  const { decimal, digits } = signsOf(language);
  const own = [...text].map((c) => (digits.includes(c) ? String(digits.indexOf(c)) : c)).join("");
  const signs = own.match(/[.,]/g) ?? [];
  const foreign = !own.includes(decimal) && signs.length === 1 && !/[.,]\d{3}$/.test(own.trim());
  const fraction = foreign ? signs[0] : decimal;
  const plain = [...own].map((c) => (c === fraction ? "." : /\d/.test(c) ? c : "")).join("");
  if (!/\d/.test(plain)) return null;
  const value = Number(plain);
  return Number.isFinite(value) ? (/^\s*[-−]/.test(own) ? -value : value) : null;
}

export const NumberInput: typeof Kit.NumberInput = ({
  value,
  onChange,
  min = Number.NEGATIVE_INFINITY,
  max = Number.POSITIVE_INFINITY,
  digits = 0,
  unit,
  label,
  placeholder,
  disabled,
  className,
}) => {
  const { language } = useLocale();
  const write = useMemo(() => new Intl.NumberFormat(language, { maximumFractionDigits: digits }), [language, digits]);
  const shown = value === null ? "" : write.format(value);
  // What is being typed, until the field is left: then it reads as the language writes the number it holds.
  const [draft, setDraft] = useState<string | null>(null);
  const scale = 10 ** digits;
  const take = (text: string) => {
    const read = numberFrom(text, language);
    return read === null ? null : Math.min(max, Math.max(min, Math.round(read * scale) / scale));
  };
  const input = (
    <Input
      type="text"
      inputMode={digits > 0 ? "decimal" : min < 0 ? "text" : "numeric"}
      autoComplete="off"
      value={draft ?? shown}
      onChange={(e) => {
        setDraft(e.target.value);
        // Under its least while it is being typed ("1" on the way to "12"): handed over once the field is left.
        const read = numberFrom(e.target.value, language);
        const next = take(e.target.value);
        if (next !== value && (read === null || (read >= min && read <= max))) onChange(next);
      }}
      onBlur={() => {
        if (draft === null) return;
        const next = take(draft);
        if (next !== value) onChange(next);
        setDraft(null);
      }}
      aria-label={label}
      placeholder={placeholder}
      disabled={disabled}
      className={cx("app-number", !unit && className)}
    />
  );
  return unit ? (
    <span className={cx("app-unit", className)}>
      {input}
      <span className="app-unit__name">{unit}</span>
    </span>
  ) : (
    input
  );
};

const choices = <V extends string>(options: readonly Option<V>[]): SelectOption<V>[] =>
  options.map(({ value, title, meta, icon, group, disabled }) => ({
    value,
    label: title,
    description: meta,
    leading: icon && <Icon name={icon} size={16} />,
    group,
    disabled,
  }));

export const Select: typeof Kit.Select = ({
  value,
  onChange,
  options,
  label,
  placeholder,
  size,
  disabled,
  className,
}) => {
  const say = useSay();
  return (
    <Choice
      value={value ?? undefined}
      onValueChange={onChange}
      options={choices(options)}
      aria-label={label}
      placeholder={placeholder ?? say("choose")}
      size={size}
      wrap
      disabled={disabled}
      className={className}
    />
  );
};

export const SearchSelect: typeof Kit.SearchSelect = ({
  value,
  onChange,
  options,
  label,
  placeholder,
  size,
  disabled,
  className,
}) => {
  const say = useSay();
  const all = useMemo(() => choices(options), [options]);
  return (
    <SearchChoice
      value={value ?? undefined}
      onValueChange={onChange}
      options={all}
      labels={{
        search: say("search"),
        searchPlaceholder: say("search"),
        noResults: say("noMatch"),
        list: label ?? placeholder ?? say("choose"),
      }}
      aria-label={label}
      placeholder={placeholder ?? say("choose")}
      size={size}
      disabled={disabled}
      className={className}
    />
  );
};

/** A box or a switch with its words beside it: a press on the words is one on the control. */
function Worded({
  id,
  disabled,
  className,
  children,
}: {
  id: string;
  disabled?: boolean;
  className?: string;
  children: [ReactNode, ReactNode];
}) {
  const [control, words] = children;
  if (!words) return control;
  return (
    <span className={cx("app-worded", className)} data-disabled={disabled ? "" : undefined}>
      {control}
      <label htmlFor={id} className="app-worded__words">
        {words}
      </label>
    </span>
  );
}

export const Checkbox: typeof Kit.Checkbox = ({ value, onChange, label, disabled, className, children }) => {
  const own = useId();
  const { id = own, "aria-describedby": describedBy } = useFieldControl({});
  return (
    <Worded id={id} disabled={disabled} className={className}>
      <Box
        id={id}
        checked={value === "some" ? "indeterminate" : value}
        onCheckedChange={onChange}
        aria-label={label}
        aria-describedby={describedBy}
        disabled={disabled}
        className={children ? undefined : className}
      />
      {children}
    </Worded>
  );
};

export const Switch: typeof Kit.Switch = ({ value, onChange, label, disabled, className, children }) => {
  const own = useId();
  const { id = own, "aria-describedby": describedBy } = useFieldControl({});
  return (
    <Worded id={id} disabled={disabled} className={className}>
      <Toggle
        id={id}
        checked={value}
        onCheckedChange={onChange}
        aria-label={label}
        aria-describedby={describedBy}
        disabled={disabled}
        className={children ? undefined : className}
      />
      {children}
    </Worded>
  );
};

export const RadioGroup: typeof Kit.RadioGroup = ({ value, onChange, options, label, disabled, className }) => {
  const base = useId();
  const { labelledBy } = useFieldControl({});
  return (
    <Radios<string>
      value={value ?? ""}
      onValueChange={(next) => onChange(next as Parameters<typeof onChange>[0])}
      aria-label={labelledBy ? undefined : label}
      aria-labelledby={labelledBy}
      className={cx("app-radios", className)}
    >
      {options.map((o, i) => (
        <span key={o.value} className="app-worded" data-disabled={disabled || o.disabled ? "" : undefined}>
          <Radio value={o.value} id={`${base}-${i}`} disabled={disabled || o.disabled} />
          <label htmlFor={`${base}-${i}`} className="app-worded__words">
            {o.title}
            {o.meta && <span className="app-worded__meta">{o.meta}</span>}
          </label>
        </span>
      ))}
    </Radios>
  );
};

export const Segmented: typeof Kit.Segmented = ({ value, onChange, options, label, size, disabled, className }) => {
  const { number } = useLocale();
  return (
    <Segments
      value={value}
      onValueChange={onChange}
      options={options.map(({ value: own, title, count, disabled: off }) => ({
        value: own,
        label: title,
        hint: count === undefined ? undefined : number(count),
        disabled: off,
      }))}
      label={label ?? ""}
      size={size}
      disabled={disabled}
      className={className}
    />
  );
};

export const TimeInput: typeof Kit.TimeInput = ({
  value,
  onChange,
  step = 15,
  label,
  placeholder,
  disabled,
  className,
}) => {
  const say = useSay();
  return (
    <TimeSelect
      value={value ?? ""}
      onChange={onChange}
      step={step}
      placeholder={placeholder ?? say("choose")}
      aria-label={label}
      disabled={disabled}
      className={className}
    />
  );
};

/** Typed words as separate values: a comma, a semicolon or a line apart. */
const valuesIn = (text: string) =>
  text
    .split(/[,;\n]/)
    .map((v) => v.trim())
    .filter(Boolean);

export const ChipsInput: typeof Kit.ChipsInput = ({
  value,
  onChange,
  options,
  label,
  placeholder = "",
  disabled,
  className,
}) => {
  const say = useSay();
  const titleOf = (v: string) => options?.find((o) => o.value === v)?.title ?? v;
  const add = (more: string[]) => {
    const next = [...new Set([...value, ...more])];
    if (next.length > value.length) onChange(next);
  };
  const remove = (gone: string) => onChange(value.filter((v) => v !== gone));
  return (
    <ChipField
      tokens={value.map((v) => ({ key: v, label: titleOf(v), removeLabel: say("remove", { name: titleOf(v) }) }))}
      onRemove={remove}
      placeholder={placeholder}
      aria-label={label}
      disabled={disabled}
      className={className}
      listLabel={label ?? placeholder}
      {...(options
        ? {
            options: choices(options).map((o) => ({ ...o, picked: value.includes(o.value) })),
            onPick: (o: { value: string }) => (value.includes(o.value) ? remove(o.value) : add([o.value])),
            empty: () => say("noMatch"),
          }
        : { onCommit: (text: string) => add(valuesIn(text)) })}
    />
  );
};
