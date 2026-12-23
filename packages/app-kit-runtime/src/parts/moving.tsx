import type * as Kit from "@agenteschat/app-kit";
import type { ExecutionChipProps } from "@agenteschat/app-kit";
import { Chip, type ChipTone, cx, Icon, type IconName, PixelOrbit, useCentreCurrent } from "@agenteschat/ui";
import { useRef } from "react";
import { useLocale } from "../hooks";
import { useLive, usePage, useSay } from "../page";
import { isPageOf, placeOf } from "../route";
import type { KitWord } from "../text";

export const NavTabs: typeof Kit.NavTabs = ({ label, items, className }) => {
  const { host } = usePage();
  const { number } = useLocale();
  const here = placeOf(useLive("route"), items);
  const strip = useRef<HTMLElement>(null);
  useCentreCurrent(strip, here?.to ?? "");
  return (
    <nav ref={strip} className={cx("ac-tabs app-nav", className)} aria-label={label}>
      {items.map((i) => (
        // biome-ignore lint/a11y/useSemanticElements: an <a> would leave the frame on a middle click
        <button
          key={i.to}
          type="button"
          role="link"
          className="ac-tab"
          data-state={i === here ? "active" : "inactive"}
          aria-current={i === here ? "page" : undefined}
          onClick={() => host.go(i.to)}
        >
          {i.title}
          {i.count !== undefined && (
            <>
              {" "}
              <span className="ac-tab__count">{number(i.count)}</span>
            </>
          )}
        </button>
      ))}
    </nav>
  );
};

export const BackRow: typeof Kit.BackRow = ({ to, title, className }) => {
  const { host, say } = usePage();
  return (
    <button
      type="button"
      className={cx("app-back", className)}
      aria-label={say("backTo", { where: title })}
      onClick={() => host.back(to)}
    >
      <Icon name="chevronLeft" size={16} className="app-turns" />
      <span>{title}</span>
    </button>
  );
};

/** Both are in the page, and the page's own width says which show (`kit.css`): it follows a pane, not the window. */
export const ListAndPage: typeof Kit.ListAndPage = ({ to, title, list, children, empty, className }) => {
  const route = useLive("route");
  const inside = isPageOf(route, to);
  return (
    <div className={cx("app-pair", className)}>
      <div className="app-pair__sides" data-open={inside || undefined}>
        <section className="app-pair__list" aria-label={title}>
          {list}
        </section>
        <div className="app-pair__page">
          {inside ? (
            <>
              <BackRow to={to} title={title} className="app-pair__back" />
              {children}
            </>
          ) : (
            empty
          )}
        </div>
      </div>
    </div>
  );
};

const STATES: Record<ExecutionChipProps["state"], { tone: ChipTone; icon?: IconName; word: KitWord }> = {
  running: { tone: "neutral", word: "running" },
  sleeping: { tone: "neutral", icon: "clock", word: "sleeping" },
  waiting: { tone: "neutral", icon: "waiting", word: "waiting" },
  halted: { tone: "waiting", icon: "stop", word: "halted" },
  done: { tone: "done", icon: "check", word: "done" },
  cancelled: { tone: "neutral", icon: "close", word: "cancelled" },
};

export const ExecutionChip: typeof Kit.ExecutionChip = ({ state, size, className }) => {
  const say = useSay();
  // A state a newer app names and this kit doesn't know reads as one that waits for nobody.
  const { tone, icon, word } = STATES[state] ?? STATES.sleeping;
  return (
    <Chip
      tone={tone}
      icon={icon}
      lead={icon ? undefined : <PixelOrbit size={14} />}
      size={size === "sm" ? "sm" : undefined}
      className={className}
    >
      {say(word)}
    </Chip>
  );
};
