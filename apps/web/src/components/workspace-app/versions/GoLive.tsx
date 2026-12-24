import { useGoLive } from "@agenteschat/client/lib/workspace-app-versions";
import { Alert, Button, codeAndBold, Dialog, DialogBody, DialogFooter, Locked } from "@agenteschat/ui";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { ErrorState, LoadingList } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { useToast } from "@/lib/toast";
import { VersionParts } from "./VersionParts";

interface Going {
  app: string;
  version: number;
  /** It opened from the Version's own page, which has its source. */
  here?: true;
  onClose: () => void;
}

/** Says in words what changes as a Version goes live, or as an app goes back to one, and does it (ADR 0403 §6). */
export function GoLive({ app, version, here, onClose }: Going) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const hand = useGoLive(t, i18n.language, { orgId: org.id, app, number: version });
  const { busy, label, error, refused, note } = hand;
  const press = async () => {
    const ended = await hand.press();
    if (!ended) return;
    // One that came to nothing is said in the dialog, unless the person closed it meanwhile.
    if (ended.done) toast.show(ended.text);
    else if (!ended.open) toast.show(ended.text, "error");
    // What it asks for stands here next.
    if (ended.done && ended.open && !ended.asks) onClose();
  };
  return (
    <Dialog
      open
      onOpenChange={(on) => !on && onClose()}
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
                <VersionParts parts={hand.parts} request={hand.version.request} onChoose={hand.choose} />
                {note && <p className="app-ver__quiet">{note}</p>}
                {!here && (
                  <Link
                    to="/org/$orgId/app-versions/$app/$version"
                    params={{ orgId: org.id, app, version }}
                    className="ac-link"
                  >
                    {t("workspaceApps.versions.readSource")}
                  </Link>
                )}
              </div>
            </Locked>
          </DialogBody>
          <DialogFooter>
            <Button onClick={onClose}>{t(label ? "common.cancel" : "common.close")}</Button>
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
