import type * as Kit from "@agenteschat/app-kit";
import {
  Card as BoxCard,
  CardHead,
  cx,
  Icon,
  InfoHint,
  PageHeader,
  Row as RowBox,
  ScrollArea as ScrollBox,
  Stack as StackBox,
} from "@agenteschat/ui";
import { type ReactNode, useId } from "react";
import { useSay } from "../page";

/** A place's buttons at the end of its line, the kit's group of them. */
export const Acts = ({ children }: { children: ReactNode }) => <span className="ac-acts">{children}</span>;

export const Page: typeof Kit.Page = ({ title, meta, actions, lead, width = "regular", className, children }) => (
  <main className={cx("app-page", `app-page--${width}`, className)}>
    {lead}
    <PageHeader title={title} meta={meta} actions={actions} />
    {children}
  </main>
);

export const Section: typeof Kit.Section = ({ title, hint, actions, className, children }) => {
  const id = useId();
  const say = useSay();
  return (
    <section className={cx("ac-section", className)} aria-labelledby={title ? id : undefined}>
      {(title || actions) && (
        <div className="ac-section__head ac-actline">
          {title && (
            <span className="ac-hintline">
              <h2 id={id} className="ac-section__title">
                {title}
              </h2>
              {hint && <InfoHint name={say("about", { label: title })}>{hint}</InfoHint>}
            </span>
          )}
          {actions && <Acts>{actions}</Acts>}
        </div>
      )}
      {children}
    </section>
  );
};

export const Card: typeof Kit.Card = ({ title, meta, icon, actions, className, children }) => {
  const id = useId();
  return (
    <BoxCard className={cx("app-card", className)} aria-labelledby={title ? id : undefined}>
      {(title || meta || icon || actions) && (
        <CardHead
          id={id}
          lead={icon && <Icon name={icon} size={16} />}
          title={title}
          subtitle={meta}
          action={actions ? <Acts>{actions}</Acts> : undefined}
        />
      )}
      {children}
    </BoxCard>
  );
};

export const Stack: typeof Kit.Stack = ({ gap = 4, align, className, children }) => (
  <StackBox gap={gap} align={align} className={className}>
    {children}
  </StackBox>
);

export const Row: typeof Kit.Row = ({ gap = 2, align, justify, wrap = true, className, children }) => (
  <RowBox gap={gap} align={align} justify={justify} wrap={wrap} className={cx("app-row", className)}>
    {children}
  </RowBox>
);

export const Grid: typeof Kit.Grid = ({ cells = "regular", gap = 3, className, children }) => (
  <div className={cx("app-grid", `app-grid--${cells}`, `ac-lay--gap-${gap}`, className)}>{children}</div>
);

export const Divider: typeof Kit.Divider = ({ className }) => <hr className={cx("app-divider", className)} />;

export const ScrollArea: typeof Kit.ScrollArea = ({ label, size, className, children }) => (
  // It may hold nothing the keys can reach: the box itself takes the focus and scrolls.
  <ScrollBox
    role="region"
    aria-label={label}
    tabIndex={0}
    className={cx("app-scroll", size && `app-scroll--${size}`, className)}
  >
    {children}
  </ScrollBox>
);
