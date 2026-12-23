import type * as Kit from "@agenteschat/app-kit";
import {
  Popover as Card,
  cx,
  DialogBody,
  DialogFooter,
  Icon,
  Dialog as Modal,
  Button as PlainButton,
  useHoverCard,
} from "@agenteschat/ui";
import { useState } from "react";
import { useOver } from "../hooks";
import { useSay } from "../page";
import { Button, LOOKS } from "./acting";

export const Dialog: typeof Kit.Dialog = ({
  open,
  onClose,
  title,
  meta,
  size,
  actions,
  unsaved,
  className,
  children,
}) => {
  useOver(open, onClose);
  return (
    <Modal
      open={open}
      onOpenChange={(now) => !now && onClose()}
      title={title}
      description={meta}
      size={size}
      unsaved={unsaved}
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
          <PlainButton onClick={onClose}>{say("cancel")}</PlainButton>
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
        <PlainButton
          variant={LOOKS[variant] ?? "default"}
          size={size}
          icon={icon}
          wrap
          disabled={disabled}
          className={className}
        >
          <span className="ac-btn__label">{title}</span>
          <Icon name="chevronDown" size={14} />
        </PlainButton>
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
