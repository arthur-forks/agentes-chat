import type { ReactNode } from "react";
import { cx } from "../cx";
import { Icon, type IconName } from "../icons/Icon";

export interface EmptyFrameProps {
  icon?: IconName;
  title?: ReactNode;
  children?: ReactNode;
  actions?: ReactNode;
  className?: string;
  /** The room it has (`EmptyState`). Without it, the dashed box. */
  size?: "page" | "panel" | "inline";
  /** What stands over the words in the icon's place: art, a sky, an agent. */
  scene?: ReactNode;
}

/**
 * An empty place's words: an icon, a title, one line and its buttons. `EmptyState` adds its skies and agents: apart, so
 * what never shows one (an app's page) carries neither engine.
 */
export function EmptyFrame({ icon, title, children, actions, className, size, scene }: EmptyFrameProps) {
  return (
    <div className={cx("ac-empty", size && `ac-empty--${size}`, className)}>
      {scene}
      {icon && !scene && (
        <span className="ac-empty__icon">
          <Icon name={icon} />
        </span>
      )}
      {title && <p className="ac-empty__title">{title}</p>}
      {children && <p className="ac-empty__text">{children}</p>}
      {actions && <div className="ac-empty__actions">{actions}</div>}
    </div>
  );
}
