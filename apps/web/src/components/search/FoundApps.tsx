import type { WorkspaceAppEntry } from "@agenteschat/client";
import { workspaceAppColor } from "@agenteschat/client/lib/workspace-app-cards";
import { AppMark, List } from "@agenteschat/ui";
import { Link } from "@tanstack/react-router";
import { useOrg } from "@/components/org-context";
import { AppChips } from "@/components/workspace-app/AppChips";

/** The Workspace apps a search found by name, each a link to its page. */
export function FoundApps({ apps, onOpen }: { apps: WorkspaceAppEntry[]; onOpen: () => void }) {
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
              <AppChips app={app} />
            </span>
          </span>
        </Link>
      ))}
    </List>
  );
}
