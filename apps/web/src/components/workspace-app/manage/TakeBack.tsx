import { Button, Dialog, DialogFooter } from "@agenteschat/ui";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

/** Before what an app may use is taken back: what ends, and the button that ends it. `keep`: the other one's words. */
export function TakeBack({
  title,
  line,
  action,
  keep,
  pending,
  onConfirm,
  onClose,
}: {
  title: ReactNode;
  line: string;
  action: string;
  keep?: string;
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
        <Button onClick={onClose}>{keep ?? t("common.cancel")}</Button>
        <Button variant="danger" loading={pending} onClick={onConfirm}>
          {action}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
