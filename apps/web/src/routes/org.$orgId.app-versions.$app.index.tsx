import { createFileRoute } from "@tanstack/react-router";
import { Main } from "@/components/Main";
import { AppVersionsPage } from "@/components/workspace-app/versions/AppVersionsPage";

/** A Workspace app's Versions, for whoever may read its source (ADR 0403 §6). */
export const Route = createFileRoute("/org/$orgId/app-versions/$app/")({
  component: function Page() {
    const { app } = Route.useParams();
    return (
      <Main>
        <AppVersionsPage key={app} app={app} />
      </Main>
    );
  },
});
