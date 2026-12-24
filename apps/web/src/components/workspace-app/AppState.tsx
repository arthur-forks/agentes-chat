import { type ManagedWorkspaceApp, useChangeAppState, type WorkspaceAppStateAct } from "@agenteschat/client";
import { appActError } from "@agenteschat/client/lib/workspace-app-states";
import { Button, Dialog, DialogFooter, type IconName } from "@agenteschat/ui";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";
import { useToast } from "@/lib/toast";

const ICONS: Record<WorkspaceAppStateAct, IconName> = {
  pause: "pause",
  resume: "play",
  archive: "archiveBox",
  restore: "unarchive",
};

/** What whoever looks after an app may do to it now, as buttons. Archiving asks first. */
export function AppActs({
  app,
  acts,
  link,
  size = "sm",
}: {
  app: Pick<ManagedWorkspaceApp, "id" | "name" | "owner">;
  acts: WorkspaceAppStateAct[];
  /** At the end of a line of words. */
  link?: boolean;
  /** `md` in a page's header. */
  size?: "sm" | "md";
}) {
  const { t } = useTranslation();
  const { org, me } = useOrg();
  const toast = useToast();
  const [archiving, setArchiving] = useState(false);
  const { mutate, isPending, variables } = useChangeAppState(org.id);
  const send = (act: WorkspaceAppStateAct, done?: () => void) =>
    mutate(
      { app, act },
      { onSuccess: done, onError: (error) => toast.show(appActError(t, error, app, me.user.id), "error") },
    );
  return (
    <>
      {acts.map((act) => (
        <Button
          key={act}
          variant={link ? "link" : undefined}
          size={link ? undefined : size}
          icon={link ? undefined : ICONS[act]}
          loading={isPending && variables.act === act && !archiving}
          disabled={isPending}
          onClick={() => (act === "archive" ? setArchiving(true) : send(act))}
        >
          {t(`workspaceApps.act.${act}`)}
        </Button>
      ))}
      {archiving && (
        <Dialog
          open
          onOpenChange={(open) => !open && setArchiving(false)}
          title={t("workspaceApps.archiving.title", { name: app.name })}
          description={t("workspaceApps.archiving.line")}
          closeLabel={t("common.close")}
          size="sm"
        >
          <DialogFooter>
            <Button onClick={() => setArchiving(false)}>{t("common.cancel")}</Button>
            <Button variant="danger" loading={isPending} onClick={() => send("archive", () => setArchiving(false))}>
              {t("workspaceApps.act.archive")}
            </Button>
          </DialogFooter>
        </Dialog>
      )}
    </>
  );
}
