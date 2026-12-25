import { useWorkspaceApps } from "@agenteschat/client";
import { appPath } from "@agenteschat/client/lib/workspace-app-address";
import { useRouter } from "@tanstack/react-router";

/** To a page of a Workspace app from outside it, such as the one where a person signs in to an account it holds itself. */
export function useOpenAppPage(orgId: string, app: string): (at: string | null) => void {
  const { history } = useRouter();
  const handle = useWorkspaceApps(orgId).data?.apps.find(({ id }) => id === app)?.handle ?? app;
  return (at) => {
    const path = appPath(orgId, handle, at ?? "/");
    if (path !== history.location.href) history.push(path);
  };
}
