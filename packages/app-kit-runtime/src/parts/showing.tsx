import type * as Kit from "@agenteschat/app-kit";
import {
  Meter as Bar,
  Chip as BoxChip,
  CountChip,
  cx,
  Disclosure as Fold,
  Icon as Glyph,
  InfoHint,
  Kbd,
  List as Rows,
  TabPanel,
  Tabs as TabStrip,
  StepTrack as Track,
} from "@agenteschat/ui";
import { useState } from "react";
import { useLocale } from "../hooks";
import { useLive, usePage, useSay } from "../page";
import { press } from "../refusal";
import { isUnder } from "../route";
import { Acts } from "./layout";

export const List: typeof Kit.List = ({ label, className, children }) => (
  <Rows role={label ? "group" : undefined} aria-label={label} className={cx("app-list", className)}>
    {children}
  </Rows>
);

/** A row whose title is its button: the press covers the row, and the row's own buttons stay over it. */
export const ListRow: typeof Kit.ListRow = ({ title, meta, lead, trailing, actions, to, onPress, className }) => {
  const { host } = usePage();
  const route = useLive("route");
  const here = to !== undefined && isUnder(route, to);
  const act = to === undefined ? onPress : () => host.go(to);
  return (
    <div className={cx("ac-list__row app-item", className)} data-here={here || undefined}>
      <span className="app-item__main">
        {lead && <span className="app-item__lead">{lead}</span>}
        <span className="app-item__text">
          {act ? (
            <button
              type="button"
              className="app-item__press"
              aria-current={here ? "page" : undefined}
              onClick={() => press(act)}
            >
              {title}
            </button>
          ) : (
            <span className="app-item__title">{title}</span>
          )}
          {meta && <span className="app-item__meta">{meta}</span>}
        </span>
      </span>
      {trailing && <span className="app-item__trailing">{trailing}</span>}
      {actions && (
        <span className="app-item__actions">
          <Acts>{actions}</Acts>
        </span>
      )}
    </div>
  );
};

export const Chip: typeof Kit.Chip = ({ icon, tone, size, className, children }) => (
  <BoxChip icon={icon} tone={tone} size={size === "sm" ? "sm" : undefined} className={className}>
    {children}
  </BoxChip>
);

export const Count: typeof Kit.Count = ({ value, label, className }) => {
  const { number } = useLocale();
  return (
    <CountChip className={className} role={label ? "img" : undefined} aria-label={label}>
      {number(value)}
    </CountChip>
  );
};

export const Tabs: typeof Kit.Tabs = ({ label, value, onChange, items, className, children }) => {
  const { number } = useLocale();
  return (
    <div className={cx("app-tabs", className)}>
      <TabStrip
        label={label}
        value={value}
        onValueChange={onChange}
        items={items.map(({ value: own, title, count }) => ({
          value: own,
          label: title,
          count: count === undefined ? undefined : number(count),
        }))}
      >
        <TabPanel value={value}>{children}</TabPanel>
      </TabStrip>
    </div>
  );
};

export const Disclosure: typeof Kit.Disclosure = ({ title, open, onOpen, onClose, className, children }) => (
  <Fold
    summary={title}
    open={open}
    onOpenChange={(now) => {
      // The element says it opened also when its owner just did.
      if (now === open) return;
      (now ? onOpen : onClose)?.();
    }}
    className={className}
  >
    {children}
  </Fold>
);

export const Hint: typeof Kit.Hint = ({ label, className, children }) => {
  const say = useSay();
  return (
    <InfoHint name={say("about", { label })} className={cx("app-hint", className)}>
      {children}
    </InfoHint>
  );
};

export const Key: typeof Kit.Key = ({ className, children }) => <Kbd className={className}>{children}</Kbd>;

const ICON_SIZES = { sm: 14, md: 16, lg: 20 } as const;

export const Icon: typeof Kit.Icon = ({ name, size = "md", tone, label, className }) => (
  <Glyph name={name} size={ICON_SIZES[size] ?? 16} tone={tone} label={label} className={className} />
);

export const Meter: typeof Kit.Meter = ({ label, value, max, size, className }) => (
  <div className={cx("app-meter", className)}>
    <Bar label={label} value={value} max={max} size={size} />
  </div>
);

const STEP_ICONS = { done: "check", now: "clock", halted: "stop", after: "more" } as const;

export const StepTrack: typeof Kit.StepTrack = ({ label, steps, className }) => {
  const say = useSay();
  const [whole, setWhole] = useState(false);
  return (
    <Track
      aria-label={label}
      className={className}
      steps={steps.map(({ id, title, icon, meta, state }) => ({
        key: id,
        label: title,
        icon: icon ?? STEP_ICONS[state],
        time: meta,
        state: state === "halted" ? "failed" : state,
      }))}
      max={whole ? steps.length : undefined}
      more={(count) => say("moreSteps", { count })}
      onMore={() => setWhole(true)}
    />
  );
};
