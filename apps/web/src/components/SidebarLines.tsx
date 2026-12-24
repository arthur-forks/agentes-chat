import { Icon } from "@agenteschat/ui";
import type { ComponentPropsWithRef, ReactNode } from "react";

/**
 * The detailed list's words (the phone's home): the name, its tag and the time on top; under them `line` alone (the
 * last message, or what an agent is on): the count is on the face. Cut short, the name says itself whole in the row's
 * tip (`data-tip-whole`), as the lines the sidebar puts under it do.
 */
export function ListLines({ name, tag, time, line }: { name: string; tag?: string; time?: string; line: ReactNode }) {
  return (
    <span className="sidebar__lines">
      <span className="sidebar__lines-top ac-captop">
        {tag ? <RowName name={name} tag={tag} /> : <RowLabel>{name}</RowLabel>}
        {time && <span className="sidebar__time">{time}</span>}
      </span>
      {line && <span className="sidebar__lines-sub">{line}</span>}
    </span>
  );
}

/**
 * A name and its tag (an agent's role) on one line, the tag right after the name. The tag shows whole or not at all:
 * short of room it wraps onto a line the box hides, so neither is ever cut by the other: the row's tip then says both.
 */
export function RowName({ name, tag }: { name: string; tag: string }) {
  return (
    <span className="sidebar__who" data-tip-whole={`${name} · ${tag}`}>
      <RowLabel>{name}</RowLabel>
      <span className="sidebar__kind">{tag}</span>
    </span>
  );
}

/**
 * A row's name: one line, its end an ellipsis short of room. The row's tip says it whole then, and on the icon rail,
 * where it is only for screen readers (`whole`: what to say instead of its words, "#general" for "general"). It is cut
 * at its own end, an Arabic one's too.
 */
export function RowLabel({ children, whole }: { children: ReactNode; whole?: string }) {
  return (
    <span className="sidebar__item-label" dir="auto" data-tip-whole={whole ?? ""}>
      {children}
    </span>
  );
}

/** A row that makes something new where a list has none yet: a plus and what it does. A menu's trigger too. */
export function CreateRow({ label, ...button }: { label: string } & ComponentPropsWithRef<"button">) {
  return (
    <button type="button" {...button} className="sidebar__item sidebar__new-channel">
      <Icon name="plus" className="sidebar__channel-icon" />
      <RowLabel>{label}</RowLabel>
    </button>
  );
}

/** What isn't in sight, in a panel beside the sidebar this row opens (`Popover`'s trigger). */
export function MoreRow({ label, ...button }: { label: string } & ComponentPropsWithRef<"button">) {
  return (
    <button type="button" {...button} className="sidebar__item sidebar__more">
      <Icon name="more" />
      <RowLabel>{label}</RowLabel>
      <Icon name="chevronRight" size={16} className="sidebar__more-chevron" />
    </button>
  );
}
