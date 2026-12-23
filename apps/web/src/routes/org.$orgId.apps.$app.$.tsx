import { createFileRoute } from "@tanstack/react-router";
import { WorkspaceAppPage } from "@/components/workspace-app/WorkspaceAppPage";

/** A Workspace app's page (ADR 0410 §1). What follows the app's name is the app's own, and its page reads it. */
export const Route = createFileRoute("/org/$orgId/apps/$app/$")({
  component: function Page() {
    const { app } = Route.useParams();
    return (
      <main className="shell__main shell__main--chat">
        <WorkspaceAppPage app={app} />
      </main>
    );
  },
});
