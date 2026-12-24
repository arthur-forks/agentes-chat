import {
  useMakeVersionLive,
  useWorkspaceAppVersion,
  type WorkspaceAppVersion,
  type WorkspaceAppWentLive,
} from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import {
  goLiveLabel,
  goLiveParts,
  liveChangedTo,
  notLiveText,
} from "@agenteschat/client/lib/workspace-app-versions";
import { Alert, Button, codeAndBold, Dialog, DialogBody, DialogFooter, Locked } from "@agenteschat/ui";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { ErrorState, LoadingList } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { useToast } from "@/lib/toast";
import { VersionParts } from "./VersionParts";

/**
 * Says in words what changes as a Version goes live, or as an app goes back to one, and does it over the Version it named
 * as live: if another went live meanwhile, nothing happens and it says what changes by now (ADR 0403 §6).
 */
export function GoLive({ app, version: number, onClose }: { app: string; version: number; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const { data: version, error, refetch, isFetching } = useWorkspaceAppVersion(org.id, app, number);
  const make = useMakeVersionLive(org.id, app);
  // What it says of itself while it goes live stays as it was when the person said so.
  const [asked, setAsked] = useState<WorkspaceAppVersion | null>(null);
  const shown = asked ?? version;
  const said = shown && saidOf(t, shown);
  const label = shown ? goLiveLabel(t, shown) : null;
  const press = async (at: WorkspaceAppVersion) => {
    setAsked(at);
    const went = await make.mutateAsync({ version: number, live: at.live }).catch(() => null);
    if (went && went.state !== "not_live") {
      toast.show(t(`workspaceApps.versions.${went.state === "live" ? "done" : "going"}`, { version: number }));
      onClose();
    }
    setAsked(null);
  };
  const { lead, parts, note } = shown && !said ? goLiveParts(t, i18n.language, shown) : { lead: said, parts: [], note: null };
  return (
    <Dialog
      open
      onOpenChange={(on) => !on && !make.isPending && onClose()}
      closable={!make.isPending}
      title={t(`workspaceApps.versions.${said ? "one" : "confirm"}`, { version: number })}
      description={lead ?? undefined}
      closeLabel={t("common.close")}
    >
      {!shown ? (
        <DialogBody>
          {error ? <ErrorState error={error} onRetry={() => void refetch()} /> : <LoadingList count={3} avatar={false} />}
        </DialogBody>
      ) : (
        <>
          <DialogBody>
            <Locked when={make.isPending}>
              <div className="app-ver__parts">
                {!make.isPending && <Refused error={make.error} went={make.data} />}
                <VersionParts parts={parts} />
                {note && <p className="app-ver__quiet">{note}</p>}
              </div>
            </Locked>
          </DialogBody>
          <DialogFooter>
            <Button disabled={make.isPending} onClick={onClose}>
              {t(label ? "common.cancel" : "common.close")}
            </Button>
            {label && (
              <Button
                variant="primary"
                loading={make.isPending}
                disabled={isFetching && !make.isPending}
                onClick={() => void press(shown)}
              >
                {label}
              </Button>
            )}
          </DialogFooter>
        </>
      )}
    </Dialog>
  );
}

/** What stands in place of the question, where there is none to answer. */
function saidOf(
  t: ReturnType<typeof useTranslation>["t"],
  { version: { number, state }, standing, manages }: WorkspaceAppVersion,
): string | null {
  if (state === "live") return t("workspaceApps.versions.alreadyLive", { version: number });
  if (standing.state !== "live") return t("workspaceApps.refusals.paused");
  return manages ? null : t("workspaceApps.versions.ownerDoes");
}

function Refused({ error, went }: { error: unknown; went: WorkspaceAppWentLive | undefined }) {
  const { t } = useTranslation();
  const say = (words: ReactNode) => <Alert>{words}</Alert>;
  if (went?.problem) return say(codeAndBold(notLiveText(t, went.problem)));
  if (!error) return null;
  const live = liveChangedTo(error)?.live;
  return say(live ? t("workspaceApps.versions.changedMeanwhile", { live }) : errorText(t, error));
}
