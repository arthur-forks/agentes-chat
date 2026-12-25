import { type Machine, useAppBrowserProfiles, useDeleteAppProfiles, useWorkspaceApps } from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { type AppProfileRow, appProfileRows, deletingProfiles } from "@agenteschat/client/lib/workspace-app-browsers";
import { workspaceAppColor } from "@agenteschat/client/lib/workspace-app-cards";
import { AppMark, Button, Dialog, DialogBody, DialogFooter, SettingRow, SettingRows } from "@agenteschat/ui";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useToast } from "@/lib/toast";
import { useOrg } from "../org-context";
import { TakeBack } from "./manage/TakeBack";

/** The apps that keep browser profiles on a computer, for whoever looks after it. */
export function useAppProfileRows(m: Machine): AppProfileRow[] {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const runsApps = useWorkspaceApps(org.id).data?.on === true;
  const { data = [] } = useAppBrowserProfiles(org.id, m.id, runsApps && m.canManage);
  return appProfileRows(t, i18n.language, data);
}

/**
 * The browser profiles that Workspace apps keep on a computer, under the shared ones (ADR 0110, its addendum on Workspace
 * apps): each app's, which nobody opens from here, and deleting them.
 */
export function AppProfiles({ machine: m, rows }: { machine: Machine; rows: AppProfileRow[] }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const { mutate, isPending } = useDeleteAppProfiles(org.id, m.id);
  const [open, setOpen] = useState<string | null>(null);
  const [asking, setAsking] = useState<{ app: AppProfileRow; profile?: string } | null>(null);
  const app = rows.find(({ id }) => id === open);
  const says = asking && deletingProfiles(t, asking.app, asking.profile !== undefined, m.online ? undefined : m.name);
  return (
    <>
      <SettingRows>
        {rows.map((row) => (
          <SettingRow
            key={row.id}
            fit
            lead={<AppMark color={workspaceAppColor(row.id)} name={row.name} size={20} />}
            title={row.name}
            status={row.line}
          >
            {row.each.length > 0 ? (
              <Button
                size="sm"
                aria-label={t("browser.profiles.keptBy", { name: row.name })}
                onClick={() => setOpen(row.id)}
              >
                {t("common.details")}
              </Button>
            ) : (
              <Button
                size="sm"
                aria-label={`${t("browser.profiles.deleteAll")}: ${row.name}`}
                onClick={() => setAsking({ app: row })}
              >
                {t("browser.profiles.deleteAll")}
              </Button>
            )}
          </SettingRow>
        ))}
      </SettingRows>
      {app && !asking && (
        <Dialog
          open
          onOpenChange={(is) => !is && setOpen(null)}
          title={t("browser.profiles.keptBy", { name: app.name })}
          closeLabel={t("common.close")}
        >
          <DialogBody>
            <SettingRows dialog>
              {app.each.map(({ id, title, size }) => (
                <SettingRow key={id} title={title} status={size}>
                  <Button
                    size="sm"
                    aria-label={`${t("browser.profiles.delete")}: ${title}`}
                    onClick={() => setAsking({ app, profile: id })}
                  >
                    {t("browser.profiles.delete")}
                  </Button>
                </SettingRow>
              ))}
            </SettingRows>
          </DialogBody>
          <DialogFooter>
            <Button variant="danger" onClick={() => setAsking({ app })}>
              {t("browser.profiles.deleteAll")}
            </Button>
          </DialogFooter>
        </Dialog>
      )}
      {asking && says && (
        <TakeBack
          {...says}
          pending={isPending}
          onConfirm={() =>
            mutate(
              { app: asking.app.id, profile: asking.profile },
              {
                onSuccess: () => setAsking(null),
                onError: (error) => toast.show(errorText(t, error), "error"),
              },
            )
          }
          onClose={() => setAsking(null)}
        />
      )}
    </>
  );
}
