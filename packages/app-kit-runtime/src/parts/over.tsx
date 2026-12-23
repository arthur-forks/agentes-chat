import type * as Kit from "@agenteschat/app-kit";
import { Popover as Card, cx, DialogBody, DialogFooter, Dialog as Modal, useHoverCard } from "@agenteschat/ui";
import { useState } from "react";
import { useOver } from "../hooks";
import { useSay } from "../page";
import { Button, Opener } from "./acting";

export const Dialog: typeof Kit.Dialog = ({ open, onClose, title, meta, size, actions, className, children }) => {
  const [shown, close] = useOver(open, onClose);
  return (
    <Modal
      open={shown}
      onOpenChange={(now) => !now && close()}
      title={title}
      description={meta}
      size={size}
      className={cx("app-dialog", className)}
    >
      {children && <DialogBody>{children}</DialogBody>}
      {actions && <DialogFooter>{actions}</DialogFooter>}
    </Modal>
  );
};

export const Confirm: typeof Kit.Confirm = ({
  open,
  onClose,
  title,
  action,
  variant = "main",
  call,
  onPress,
  className,
  children,
}) => {
  const say = useSay();
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      size="sm"
      className={className}
      actions={
        <>
          <Button onPress={onClose}>{say("cancel")}</Button>
          <Button variant={variant} call={call} onPress={onPress}>
            {action}
          </Button>
        </>
      }
    >
      {(children || call?.error) && (
        <div className="app-confirm">
          {children}
          {call?.error && (
            <p role="alert" className="ac-field__error">
              {call.error.message}
            </p>
          )}
        </div>
      )}
    </Dialog>
  );
};

export const Popover: typeof Kit.Popover = ({
  title,
  icon,
  variant = "quiet",
  size,
  disabled,
  open,
  onOpen,
  onClose,
  className,
  children,
}) => {
  const [own, setOwn] = useState(false);
  return (
    <Card
      label={title}
      side="bottom"
      open={open ?? own}
      onOpenChange={(now) => {
        setOwn(now);
        (now ? onOpen : onClose)?.();
      }}
      className="app-popover"
      trigger={
        <Opener title={title} icon={icon} variant={variant} size={size} disabled={disabled} className={className} />
      }
    >
      {children}
    </Card>
  );
};

/** How long the pointer rests before the card opens, as over a person's name in the product. */
const OPEN_MS = 400;

export const HoverCard: typeof Kit.HoverCard = ({ label, card, className, children }) => (
  <Card
    label={label}
    side="top"
    hover={useHoverCard(OPEN_MS)}
    className="app-popover"
    trigger={
      <button type="button" className={cx("app-hovered", className)}>
        {children}
      </button>
    }
  >
    {card}
  </Card>
);
