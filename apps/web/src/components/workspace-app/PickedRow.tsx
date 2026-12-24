import type { PickedItem } from "@agenteschat/client/lib/app-picker";
import { errorText } from "@agenteschat/client/lib/errors";
import { useTranslation } from "react-i18next";
import { UploadRow } from "@/components/drive/DriveUploads";

const STATUS = { chosen: "waiting", sending: "sending", sent: "done", added: "done", failed: "failed" } as const;

/** One file on its way to an app, as the Drive shows its uploads. */
export function PickedRow({
  item: { id, file, status, progress, error },
  says,
  onRemove,
}: {
  item: PickedItem;
  says?: string;
  /** Given: it can be taken out, chosen or failed. */
  onRemove?: () => void;
}) {
  const { t, i18n } = useTranslation();
  const isOut = status === "chosen" || status === "failed";
  return (
    <UploadRow
      item={{
        id,
        name: file.name,
        status: STATUS[status],
        progress,
        why: error === undefined ? undefined : errorText(t, error, i18n.language),
      }}
      says={says}
      onRemove={onRemove && isOut ? { label: t("common.removeName", { name: file.name }), run: onRemove } : undefined}
    />
  );
}
