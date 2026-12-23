import type { ReactNode } from "react";
import { cx } from "../cx";
import { InfoHint } from "./InfoHint";

export interface CardHeadProps {
  /** On a key before the title: an icon, a logo. */
  lead?: ReactNode;
  /** A card may lead with its line or its action alone. */
  title?: ReactNode;
  subtitle?: ReactNode;
  action?: ReactNode;
  id?: string;
  /** What the card is for (plain sentences), behind an ⓘ after the title. */
  hint?: { name: string; text: ReactNode };
}

/**
 * A card's head: what leads it on a key, the title (an `h2`, with `id` for `aria-labelledby`), an ⓘ hint after it, a
 * quiet line and an action. Apart from `CardHeader`, which knows the providers' logos, so that what draws a card alone
 * (the App kit, ADR 0410) carries none of them.
 */
export function CardHead({ lead, title, subtitle, action, id, hint }: CardHeadProps) {
  const heading = <h2 id={id}>{title}</h2>;
  return (
    <div className="ac-card__head ac-actline">
      <div className={cx("ac-card__lead", !!lead && "ac-iconline")}>
        {lead && (
          <span className="ac-card__key" aria-hidden="true">
            {lead}
          </span>
        )}
        <div className="ac-card__heading">
          {/* Beside the h2, never in it: the heading's name stays the title alone. */}
          {hint ? (
            <span className="ac-hintline">
              {heading}
              <InfoHint name={hint.name}>{hint.text}</InfoHint>
            </span>
          ) : (
            title && heading
          )}
          {subtitle && <p className="ac-card__sub">{subtitle}</p>}
        </div>
      </div>
      {action && <span className="ac-card__action">{action}</span>}
    </div>
  );
}
