import {
  type ManagedWorkspaceApp,
  useChangeAppState,
  useDeleteApp,
  type WorkspaceAppStateAct,
} from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { appActError, deletedLine, deletingLines } from "@agenteschat/client/lib/workspace-app-states";
import { Button, Dialog, DialogBody, DialogFooter, type IconName, MenuItem, MoreMenu } from "@agenteschat/ui";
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

/** "Delete" behind an app's ⋯, and what goes and stays before it is. `onDeleted`: where the page goes next. */
export function DeleteApp({ app, onDeleted }: { app: ManagedWorkspaceApp; onDeleted: () => void }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const [asked, setAsked] = useState(false);
  const { mutateAsync } = useDeleteApp(org.id);
  const close = () => setAsked(false);
  const [goes, ...rest] = deletingLines(t, app);
  /**
   * The page goes at once: the app is no longer listed while it logs out of its services, which may take a minute. The
   * call's own promise, for this dialog is gone when the answer comes.
   */
  const remove = () => {
    close();
    onDeleted();
    void mutateAsync(app).then(
      ({ notLoggedOut }) => {
        const { text, all } = deletedLine(t, app, notLoggedOut);
        toast.show(text, all ? "success" : "warning");
      },
      (error) => toast.show(errorText(t, error), "error"),
    );
  };
  return (
    <>
      <MoreMenu plain label={t("common.more")}>
        <MenuItem icon="trash" danger onSelect={() => setAsked(true)}>
          {t("workspaceApps.act.delete")}
        </MenuItem>
      </MoreMenu>
      {asked && (
        <Dialog
          open
          onOpenChange={(open) => !open && close()}
          title={t("workspaceApps.deleting.title", { name: app.name })}
          description={goes}
          closeLabel={t("common.close")}
          size="sm"
        >
          <DialogBody>
            {rest.map((line) => (
              <p key={line} className="muted">
                {line}
              </p>
            ))}
          </DialogBody>
          <DialogFooter>
            <Button onClick={close}>{t("common.cancel")}</Button>
            <Button variant="danger" onClick={remove}>
              {t("workspaceApps.act.delete")}
            </Button>
          </DialogFooter>
        </Dialog>
      )}
    </>
  );
}
