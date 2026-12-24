import { createFileRoute } from "@tanstack/react-router";
import { Main } from "@/components/Main";
import { AppListenerPage } from "@/components/workspace-app/listeners/AppListenerPage";

/** One of a Workspace app's Listeners, by its row's id (ADR 0407 §10). */
export const Route = createFileRoute("/org/$orgId/app-manage/$app_/listeners/$listener")({
  component: function Page() {
    const { app, listener } = Route.useParams();
    return (
      <Main>
        <AppListenerPage key={`${app} ${listener}`} app={app} id={listener} />
      </Main>
    );
  },
});
