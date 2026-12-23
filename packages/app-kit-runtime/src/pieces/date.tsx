import type * as Kit from "@agenteschat/app-kit/date";
import { cx } from "@agenteschat/ui";
import { DatePicker } from "@agenteschat/ui/date-picker";
import { useLocale } from "../hooks";
import { useSay } from "../page";

export const DateInput: typeof Kit.DateInput = ({
  value,
  onChange,
  label,
  min,
  max,
  clears,
  placeholder,
  size,
  disabled,
  className,
}) => {
  const say = useSay();
  const { language, date } = useLocale();
  return (
    <DatePicker
      value={value}
      onChange={onChange}
      locale={language}
      labels={{
        previousMonth: say("previousMonth"),
        nextMonth: say("nextMonth"),
        choose: say("chooseDate"),
        clear: say("clearDate"),
      }}
      onClear={clears ? () => onChange(null) : undefined}
      min={min}
      max={max}
      placeholder={placeholder ?? say("choose")}
      size={size}
      disabled={disabled}
      // The trigger is a button: its label would be read in place of the day it shows.
      aria-label={label && value ? `${label}: ${date(value)}` : label}
      className={cx("app-date", className)}
    />
  );
};
