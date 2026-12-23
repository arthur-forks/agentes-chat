import type { WorkspaceAppEntry } from "@agenteschat/client";
import { workspaceAppColor } from "@agenteschat/client/lib/workspace-app-cards";
import { AppMark, Chip, List } from "@agenteschat/ui";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";

/** The Workspace apps a search found by name, each a link to its page. */
export function FoundApps({ apps, onOpen }: { apps: WorkspaceAppEntry[]; onOpen: () => void }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  return (
    <List>
      {apps.map((app) => (
        <Link
          key={app.id}
          to="/org/$orgId/apps/$app/$"
          params={{ orgId: org.id, app: app.handle, _splat: "" }}
          className="ac-list__row ac-mediarow ac-mediarow--row"
          onClick={onOpen}
        >
          <span className="ac-mediarow__face">
            <AppMark color={workspaceAppColor(app.id)} name={app.name} size={24} />
          </span>
          <span className="ac-mediarow__head">
            <span className="list-title">
              <span className="found-app__name">{app.name}</span>
              {app.draft && <Chip tone="neutral">{t("workspaceApps.draft")}</Chip>}
              {app.state === "paused" && (
                <Chip tone="neutral" icon="pause">
                  {t("workspaceApps.paused")}
                </Chip>
              )}
            </span>
          </span>
        </Link>
      ))}
    </List>
  );
}
