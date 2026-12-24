import { createFileRoute } from "@tanstack/react-router";
import { Main } from "@/components/Main";
import { LentAppPage } from "@/components/workspace-app/LentApp";

/** Settings › Your account › Workspace apps › one app (ADR 0409 §8): what it holds of mine. */
export const Route = createFileRoute("/org/$orgId/settings_/lent/$app")({
  component: function Page() {
    const { app } = Route.useParams();
    return (
      <Main>
        <LentAppPage key={app} app={app} />
      </Main>
    );
  },
});
