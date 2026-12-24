import type { PickedItem } from "@agenteschat/client/lib/app-picker";
import { errorText } from "@agenteschat/client/lib/errors";
import { fileIcon } from "@agenteschat/client/lib/files";
import { numberFormat } from "@agenteschat/client/lib/format";
import { useTranslation } from "react-i18next";
import { GroupedRow } from "@/ui";
import { iconOf } from "../files/file-row";

/** One file on its way to an app, the web's row on the phone. */
export function PickedRow({
  item: { file, status, progress, error },
  says,
  onRemove,
}: {
  item: PickedItem;
  /** In place of how it goes, unless it failed. */
  says?: string;
  /** Given: it can be taken out, chosen or failed. */
  onRemove?: () => void;
}) {
  const { t, i18n } = useTranslation();
  const percent = numberFormat(i18n.language, { style: "percent", maximumFractionDigits: 0 });
  const goes = () => {
    if (status === "chosen") return t("drive.uploadWaiting");
    return status === "sending" ? percent.format(Math.floor(progress * 100) / 100) : t("drive.uploadDone");
  };
  return (
    <GroupedRow
      icon={iconOf(fileIcon(file.name, file.type))}
      label={file.name}
      labelLines={0}
      sub={status === "failed" ? errorText(t, error, i18n.language) : (says ?? goes())}
      subLines={0}
      {...(onRemove && (status === "chosen" || status === "failed")
        ? { remove: { label: t("common.removeName", { name: file.name }), onPress: onRemove } }
        : {})}
    />
  );
}
