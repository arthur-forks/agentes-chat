import { Button, Dialog, DialogFooter } from "@agenteschat/ui";
import { useTranslation } from "react-i18next";

/** Before a piece of an app's Reach is taken back: what ends, and the button that ends it. */
export function TakeBack({
  title,
  line,
  action,
  pending,
  onConfirm,
  onClose,
}: {
  title: string;
  line: string;
  action: string;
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
        <Button onClick={onClose}>{t("common.cancel")}</Button>
        <Button variant="danger" loading={pending} onClick={onConfirm}>
          {action}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
