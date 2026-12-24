import { fileIcon } from "@agenteschat/client/lib/files";
import { numberFormat } from "@agenteschat/client/lib/format";
import { Button, CloseButton, Icon, Spinner } from "@agenteschat/ui";
import { useTranslation } from "react-i18next";
import type { UploadItem } from "@/components/artifacts/Upload";
import "./uploads.css";

/** The whole page while files are dragged over it. */
export function DropOverlay() {
  const { t } = useTranslation();
  return (
    <div className="drive-dropzone" aria-hidden="true">
      <div className="drive-dropzone__in">
        <span className="drive-dropzone__icon">
          <Icon name="upload" />
        </span>
        <b>{t("files.dropHint")}</b>
        <span>{t("drive.dropText")}</span>
      </div>
    </div>
  );
}

/**
 * Glass card at the bottom: the files being sent, one by one, each with how much of it went and an × that stops it.
 * Once the rest is done, the ones that failed stay with a way to send them again.
 */
export function UploadProgress({
  queue,
  onHide,
  onCancel,
  onRetry,
}: {
  queue: UploadItem[];
  onHide: () => void;
  onCancel: (id: number) => void;
  onRetry: (id: number) => void;
}) {
  const { t } = useTranslation();
  const going = queue.some((item) => item.status === "waiting" || item.status === "sending");
  return (
    <div className="drive-uploads" role="status">
      <div className="drive-uploads__head">
        {going ? <Spinner /> : <Icon name="alert" size={16} />}
        <b>{t(going ? "drive.uploading" : "drive.uploadsFailed", { count: queue.length })}</b>
        <CloseButton label={going ? t("drive.hideUploads") : undefined} onClick={onHide} />
      </div>
      <ul>
        {queue.map((item) => (
          <UploadRow
            key={item.id}
            item={item}
            onRetry={() => onRetry(item.id)}
            onRemove={
              item.status === "waiting" || item.status === "sending"
                ? { label: t("drive.cancelUpload", { name: item.name }), run: () => onCancel(item.id) }
                : undefined
            }
          />
        ))}
      </ul>
    </div>
  );
}

/** One file on its way: its name, how much of it went, why it failed. `says`: words in place of its status. */
export function UploadRow({
  item,
  says,
  onRetry,
  onRemove,
}: {
  item: UploadItem;
  says?: string;
  onRetry?: (() => void) | undefined;
  onRemove?: { label: string; run: () => void } | undefined;
}) {
  const { t, i18n } = useTranslation();
  const { status, progress } = item;
  const statusOf = () => {
    if (status === "waiting") return t("drive.uploadWaiting");
    if (status === "done") return t("drive.uploadDone");
    if (progress === undefined) return t("drive.uploadSending");
    return numberFormat(i18n.language, { style: "percent", maximumFractionDigits: 0 }).format(
      Math.floor(progress * 100) / 100,
    );
  };
  return (
    <li className="drive-uploads__row" data-status={status}>
      <Icon name={status === "done" ? "check" : fileIcon(item.name)} size={16} />
      <span className="drive-uploads__name">{item.name}</span>
      {status === "failed" ? (
        <span className="drive-uploads__why">
          {item.why ?? t("drive.uploadFailed")}
          {onRetry && (
            <>
              {" "}
              <Button variant="link" onClick={onRetry}>
                {t("common.retry")}
              </Button>
            </>
          )}
        </span>
      ) : (
        <span className="drive-uploads__status" aria-live="off">
          {says ?? statusOf()}
        </span>
      )}
      {onRemove && <CloseButton label={onRemove.label} onClick={onRemove.run} />}
      {status !== "failed" && says === undefined && (
        <span className="drive-uploads__track" data-measured={progress !== undefined || undefined}>
          <i style={progress === undefined ? undefined : { width: `${progress * 100}%` }} />
        </span>
      )}
    </li>
  );
}
