import { Button, Dialog, DialogFooter } from "@agenteschat/ui";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

/**
 * Before a piece of an app's Reach is taken back: what ends, and the button that ends it. `leave`: the way out in other
 * words, where the button is itself about cancelling something.
 */
export function TakeBack({
  title,
  line,
  action,
  leave,
  lets,
  pending,
  onConfirm,
  onClose,
}: {
  title: ReactNode;
  line: string;
  action: string;
  leave?: string;
  /** It lets something happen again, and ends nothing. */
  lets?: boolean;
  pending: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={title}
      description={line}
      closeLabel={t("common.close")}
      size="sm"
    >
      <DialogFooter>
        <Button onClick={onClose}>{leave ?? t("common.cancel")}</Button>
        <Button variant={lets ? "primary" : "danger"} loading={pending} onClick={onConfirm}>
          {action}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
