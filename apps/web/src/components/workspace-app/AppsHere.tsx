import type { ChannelWorkspaceApp } from "@agenteschat/client";
import { workspaceAppColor } from "@agenteschat/client/lib/workspace-app-cards";
import { hereLines } from "@agenteschat/client/lib/workspace-app-places";
import { AppMark, Button, Chip } from "@agenteschat/ui";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";
import { SideSection } from "@/components/SideColumn";

/**
 * The Workspace apps that read this channel or post in it (ADR 0409 §6, §7, §10), over its members, each with how much of
 * it, and in whose names: those the reader may use open. None: no section.
 */
export function AppsHere({ apps }: { apps: ChannelWorkspaceApp[] }) {
  const { t } = useTranslation();
  if (apps.length === 0) return null;
  return (
    <SideSection id="apps" title={t("workspaceApps.reads.here")} count={apps.length}>
      <ul className="side-rows">
        {apps.map((app) => (
          <li key={app.id}>
            <Row app={app} />
          </li>
        ))}
      </ul>
    </SideSection>
  );
}

function Row({ app }: { app: ChannelWorkspaceApp }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const { use, names } = hereLines(t, app);
  const words = (
    <>
      <AppMark className="side-row__pin-face" color={workspaceAppColor(app.id)} name={app.name} size={24} />
      <span className="side-row__text">
        <span className="side-row__line ac-captop">
          <span className="side-row__title" title={app.name}>
            {app.name}
          </span>
          {app.paused && (
            <span className="side-row__mark">
              <Chip tone="neutral" icon="pause">
                {t("workspaceApps.paused")}
              </Chip>
            </span>
          )}
        </span>
        {use && <span className="side-row__sub">{use}</span>}
      </span>
      {names && <span className="side-row__sub side-row__under">{names}</span>}
    </>
  );
  const row = names ? "side-row side-row--under" : "side-row";
  if (!app.opens) return <div className={row}>{words}</div>;
  return (
    <Button variant="ghost" className={`${row} side-row--press`} asChild>
      <Link to="/org/$orgId/apps/$app/$" params={{ orgId: org.id, app: app.handle, _splat: "" }}>
        {words}
      </Link>
    </Button>
  );
}
