import { type Machine, useAppsOnComputer, useWorkspaceApps } from "@agenteschat/client";
import { canReduceAccess } from "@agenteschat/client/lib/machines";
import { appsOnComputer } from "@agenteschat/client/lib/workspace-app-browsers";
import { workspaceAppColor } from "@agenteschat/client/lib/workspace-app-cards";
import { AppMark, Button, Card, CardHeader, Chip, SettingNote, SettingRow, SettingRows } from "@agenteschat/ui";
import { useTranslation } from "react-i18next";
import { ToolOffWayOut } from "../devices/ToolOneClick";
import { useOrg } from "../org-context";
import "../browser/browser.css";

/**
 * Whether Workspace apps open browsers on a person's own computer (ADR 0411 §2): off until whoever connected it turns it
 * on, once for every app the workspace approves for it, and under it those apps. Not where this server runs no apps, nor on
 * the workspace's own computer, which has no owner to ask.
 */
export function MachineAppsCard({ machine: m, onTurnOff }: { machine: Machine; onTurnOff: () => void }) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const runsApps = useWorkspaceApps(org.id).data?.on === true;
  const isServed = m.kind !== "managed" && Boolean(m.access);
  const shown = runsApps && isServed;
  const { data: apps = [] } = useAppsOnComputer(org.id, m.id, shown);
  if (!shown) return null;
  const switched = m.access?.tools.apps;
  const title = t("settings.workspaceApps.title");
  const about = t(m.mode === "system" ? "machines.access.toolText.appsSystem" : "machines.access.toolText.apps");
  return (
    <Card aria-labelledby="sec-machine-apps">
      <CardHeader
        id="sec-machine-apps"
        icon="apps"
        title={title}
        hint={{ name: t("common.about", { label: title }), text: about }}
        action={
          switched &&
          canReduceAccess(m) && (
            <Button
              size="sm"
              variant="ghost"
              aria-label={t("machines.access.disableLabel", { tool: t("machines.oneClick.tools.apps") })}
              onClick={onTurnOff}
            >
              {t("machines.access.disable")}
            </Button>
          )
        }
      />
      <div className="brw-status">
        <Chip icon={switched ? "check" : "dash"} tone={switched ? "done" : undefined}>
          {t(`machines.access.${switched ? "on" : "off"}`)}
        </Chip>
      </div>
      {switched === undefined ? (
        <SettingNote icon="computer">{t("machines.oneClick.outdated", { machine: m.name })}</SettingNote>
      ) : (
        !switched && <ToolOffWayOut machine={m} tool="apps" />
      )}
      {apps.length > 0 && (
        <SettingRows>
          {appsOnComputer(t, i18n.language, apps).map(({ id, name, line }) => (
            <SettingRow
              key={id}
              lead={<AppMark color={workspaceAppColor(id)} name={name} size={20} />}
              title={name}
              value={line ?? undefined}
            />
          ))}
        </SettingRows>
      )}
    </Card>
  );
}
