import type { WorkspaceAppAddedFile } from "@agenteschat/client";
import { type PickedItem, useAppPicks } from "@agenteschat/client/lib/app-picker";
import { errorText } from "@agenteschat/client/lib/errors";
import { formatBytes } from "@agenteschat/client/lib/files";
import type { AppPick } from "@agenteschat/client/lib/workspace-app-bridge";
import { Button, Dialog, DialogBody, DialogFooter, Notice, onScreenKeyboard, pastedFiles } from "@agenteschat/ui";
import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useFilePicker } from "@/components/artifacts/Upload";
import { UploadRow } from "@/components/drive/DriveUploads";
import { useOrg } from "@/components/org-context";
import { useFileDrop } from "@/hooks/useFileDrop";
import { useLeaveGuard } from "@/lib/leave-guard";
import "./add-files.css";

const STATUS = { chosen: "waiting", sending: "sending", sent: "done", added: "done", failed: "failed" } as const;

/**
 * The files a person gives an app from its page (ADR 0415 §5): chosen, dropped or pasted here, or already dropped on the
 * page. Nothing of them is sent, and the page learns nothing, before they press Add.
 */
export function AddFiles({
  app,
  ask,
  onAdd,
  onDone,
}: {
  app: { id: string; name: string };
  ask: AppPick;
  /** They pressed Add. */
  onAdd: () => void;
  /** What the app has now, or null where they gave it nothing. */
  onDone: (files: WorkspaceAppAddedFile[] | null) => void;
}) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const picks = useAppPicks(org.id, app.id, ask, onDone);
  const { items, stage, refused } = picks;
  const isChoosing = stage === "choosing";
  const isGoing = !isChoosing && (stage === "adding" || items.some(({ status }) => status === "sending"));
  const hasFailed = !isChoosing && !isGoing;
  useLeaveGuard(isGoing);

  const picker = useFilePicker({
    label: t("appKit.chooseFiles"),
    multiple: ask.most > 1,
    onFiles: picks.choose,
    onCancel: () => items.length === 0 && picks.cancel(),
  });
  // They pressed "Choose files" on the page already: here it would be asked of them twice.
  const opened = useRef(false);
  const open = useRef(picker.open);
  open.current = picker.open;
  useEffect(() => {
    if (opened.current || ask.files.length > 0) return;
    opened.current = true;
    open.current();
  }, [ask]);

  const drop = useFileDrop(picks.choose, isChoosing);
  const choose = useRef(picks.choose);
  choose.current = picks.choose;
  useEffect(() => {
    if (!isChoosing) return;
    const onPaste = (event: ClipboardEvent) => {
      const files = pastedFiles(event.clipboardData);
      if (files.length === 0) return;
      event.preventDefault();
      choose.current(files);
    };
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, [isChoosing]);

  const about = ({ file, status, error, progress }: PickedItem) => ({
    name: file.name,
    status: STATUS[status],
    progress,
    why: error === undefined ? undefined : errorText(t, error, i18n.language),
  });
  return (
    <Dialog
      open
      onOpenChange={(on) => !on && picks.cancel()}
      title={t("workspaceApps.files.title", { name: app.name })}
      closeLabel={t("common.close")}
      closeDisabled={stage === "adding"}
      unsaved={items.length > 0}
      size="sm"
    >
      <DialogBody>
        <div className="add-files" data-over={drop.over || undefined} {...drop.props}>
          {items.length > 0 && (
            <ul className="drive-uploads__list">
              {items.map((item) => (
                <UploadRow
                  key={item.id}
                  item={{ id: item.id, ...about(item) }}
                  says={isChoosing ? formatBytes(i18n.language, item.file.size) : undefined}
                  onRemove={
                    item.status === "chosen" || item.status === "failed"
                      ? {
                          label: t("common.removeName", { name: item.file.name }),
                          run: () => picks.remove(item.id),
                        }
                      : undefined
                  }
                />
              ))}
            </ul>
          )}
          {(refused.larger.length > 0 || refused.more) && (
            <Notice tone="warn" className="add-files__refused">
              {refused.larger.map((name) => (
                <span key={name}>
                  {t("workspaceApps.files.tooLarge", { name, max: formatBytes(i18n.language, picks.maxBytes) })}
                </span>
              ))}
              {refused.more && <span>{t("workspaceApps.files.atMost", { count: ask.most })}</span>}
            </Notice>
          )}
          {isChoosing && items.length < ask.most && (
            <div className="add-files__more">
              <Button icon="upload" onClick={picker.open}>
                {t("appKit.chooseFiles")}
              </Button>
              {!onScreenKeyboard() && <span>{t("issues.files.addHint")}</span>}
            </div>
          )}
          {picker.input}
        </div>
      </DialogBody>
      <DialogFooter>
        <Button stops={isGoing && stage !== "adding"} onClick={picks.cancel}>
          {t("common.cancel")}
        </Button>
        <Button
          variant="primary"
          loading={isGoing}
          disabled={items.length === 0}
          onClick={() => {
            onAdd();
            picks.start();
          }}
        >
          {t(hasFailed ? "common.retry" : "issues.files.add")}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
