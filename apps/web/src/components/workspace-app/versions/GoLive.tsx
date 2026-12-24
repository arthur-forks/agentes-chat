import { useGoLive } from "@agenteschat/client/lib/workspace-app-versions";
import { Alert, Button, codeAndBold, Dialog, DialogBody, DialogFooter, Locked } from "@agenteschat/ui";
import { useTranslation } from "react-i18next";
import { ErrorState, LoadingList } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { useToast } from "@/lib/toast";
import { VersionParts } from "./VersionParts";

/** Says in words what changes as a Version goes live, or as an app goes back to one, and does it (ADR 0403 §6). */
export function GoLive({ app, version, onClose }: { app: string; version: number; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const hand = useGoLive(t, i18n.language, { orgId: org.id, app, number: version });
  const { busy, label, error, refused, note } = hand;
  const press = async () => {
    const done = await hand.press();
    if (done === null) return;
    toast.show(done);
    onClose();
  };
  return (
    <Dialog
      open
      onOpenChange={(on) => !on && !busy && onClose()}
      closable={!busy}
      title={hand.title}
      description={hand.lead ?? undefined}
      closeLabel={t("common.close")}
    >
      {hand.version ? (
        <>
          <DialogBody>
            <Locked when={busy}>
              <div className="app-ver__parts">
                {refused && <Alert>{codeAndBold(refused)}</Alert>}
                <VersionParts parts={hand.parts} />
                {note && <p className="app-ver__quiet">{note}</p>}
              </div>
            </Locked>
          </DialogBody>
          <DialogFooter>
            <Button disabled={busy} onClick={onClose}>
              {t(label ? "common.cancel" : "common.close")}
            </Button>
            {label && (
              <Button variant="primary" loading={busy} disabled={hand.reading} onClick={() => void press()}>
                {label}
              </Button>
            )}
          </DialogFooter>
        </>
      ) : (
        <DialogBody>
          {error ? (
            <ErrorState error={error} onRetry={() => void hand.refetch()} />
          ) : (
            <LoadingList count={3} avatar={false} />
          )}
        </DialogBody>
      )}
    </Dialog>
  );
}
