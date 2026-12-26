import type { AppMessageRef } from "@agenteschat/client";
import type { PlaceBox, PlacesSaid } from "@agenteschat/client/lib/workspace-app-bridge";
import { type AppPin, pinOpens } from "@agenteschat/client/lib/workspace-app-conversation";
import { Button, CloseButton, Icon } from "@agenteschat/ui";
import { useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { PersonAvatar } from "@/components/AgentAvatar";
import { PinButton, usePinAuthor } from "@/components/live/media/MediaPins";
import { useOrg } from "@/components/org-context";
import "./conversation.css";

/** A pin's height, and the most of its width with "+99": it never stands past the frame's top or its end edge. */
const PIN_H = 28;
const PIN_W = 88;

/** Where a pin stands on what shows of its element: the top end corner, and lower where another pin is there already. */
function spotOf([left, top, width]: PlaceBox, room: number, taken: { x: number; y: number }[]) {
  const x = Math.min(left + width, room);
  let y = Math.max(top, PIN_H);
  while (taken.some((one) => Math.abs(one.x - x) < PIN_W / 2 && Math.abs(one.y - y) < PIN_H)) y += PIN_H;
  taken.push({ x, y });
  return { style: { left: x, top: y }, flip: x > room - PIN_W };
}
const boxStyle = ([left, top, width, height]: PlaceBox) => ({ left, top, width, height });

/**
 * The comments on the app's page (ADR 0412 §12), drawn by us over its frame at the places the page says: a pin for each
 * element with the face and the number of its comment, and how many more there are. One whose element is out of sight has
 * none. `draft`: the element of the comment being written.
 */
export function AppPins({
  pins,
  places: { places, over },
  focus,
  draft,
  onOpen,
}: {
  pins: readonly AppPin[];
  places: PlacesSaid;
  /** The message whose comment is open. */
  focus: string | null;
  draft: AppMessageRef["mark"];
  onOpen: (messageId: string) => void;
}) {
  const { t } = useTranslation();
  const { me } = useOrg();
  const nameOf = usePinAuthor();
  const layer = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(Number.POSITIVE_INFINITY);
  useLayoutEffect(() => {
    const over = layer.current;
    if (!over) return;
    const measure = () => setRoom(over.clientWidth);
    measure();
    const seen = new ResizeObserver(measure);
    seen.observe(over);
    return () => seen.disconnect();
  }, []);
  const taken: { x: number; y: number }[] = [];
  const open = pins.find(({ lead }) => lead.message.id === focus);
  const around = draft ? places[draft.path] : open && places[open.path];
  const written = draft && places[draft.path];
  const writing = written && spotOf(written, room, taken);
  return (
    <div ref={layer} className="mf-pins app-pins">
      {over && <span className="mf-area mf-area--hover" style={boxStyle(over)} aria-hidden="true" />}
      {around && <span className="mf-area" style={boxStyle(around)} aria-hidden="true" />}
      {writing && (
        <span className="mf-pin mf-pin--on mf-pin--draft" style={writing.style} data-flip={writing.flip || undefined}>
          <PersonAvatar id={me.user.id} name={me.user.name} size="xs" />
          <span className="mf-pin__n tabular">{draft.number}</span>
        </span>
      )}
      {pins.map((pin) => {
        const box = places[pin.path];
        if (!box) return null;
        const { message, ref } = pin.lead;
        const its = { n: ref.mark.number, name: nameOf(pin.lead) };
        const more = pin.comments.length - 1;
        return (
          <PinButton
            key={pin.path}
            pin={pin.lead}
            name={its.name}
            on={message.id === focus}
            faded={pin.faded}
            {...spotOf(box, room, taken)}
            aria-label={
              more > 0 ? t("workspaceApps.talk.stacked", { ...its, count: more }) : t("live.canvas.comment.pin", its)
            }
            onClick={() => onOpen(pinOpens(pin, focus).message.id)}
          >
            {its.n}
            {more > 0 && <span className="app-pins__more"> +{more}</span>}
          </PinButton>
        );
      })}
    </div>
  );
}

/** Under the app's page, never over it: what a press does there, and what the comments' pins don't show. */
export function MarksBar({
  marking,
  onMark,
  onStop,
  outOfSight,
  resolved,
  showsResolved,
  onResolved,
  onClose,
}: {
  marking: boolean;
  onMark: () => void;
  onStop: () => void;
  outOfSight: number;
  resolved: number;
  showsResolved: boolean;
  onResolved: () => void;
  /** Where the conversation covered the page: takes the pins away with the bar. */
  onClose: (() => void) | null;
}) {
  const { t } = useTranslation();
  return (
    <div className="app-marks" role="toolbar" aria-label={t("workspaceApps.talk.title")}>
      {marking ? (
        <>
          <span className="app-marks__line ac-iconline" role="status">
            <Icon name="comment" size={16} />
            <span>{t("workspaceApps.talk.marking")}</span>
          </span>
          <Button size="sm" onClick={onStop}>
            {t("workspaceApps.talk.stop")}
          </Button>
        </>
      ) : (
        <>
          <Button size="sm" icon="comment" onClick={onMark}>
            {t("workspaceApps.talk.mark")}
          </Button>
          <span className="app-marks__line" role="status">
            {outOfSight > 0 && t("workspaceApps.talk.outOfSight", { count: outOfSight })}
          </span>
          {resolved > 0 && (
            <Button
              size="sm"
              variant="ghost"
              icon={showsResolved ? "eye" : "eyeOff"}
              aria-pressed={showsResolved}
              title={t(showsResolved ? "files.comments.hideResolved" : "files.comments.showResolved")}
              onClick={onResolved}
            >
              {t("files.comments.resolvedCount", { count: resolved })}
            </Button>
          )}
          {onClose && <CloseButton label={t("common.close")} onClick={onClose} />}
        </>
      )}
    </div>
  );
}
