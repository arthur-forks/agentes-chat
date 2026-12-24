import { createFileRoute } from "@tanstack/react-router";
import { Main } from "@/components/Main";
import { AppSchedulePage } from "@/components/workspace-app/schedules/AppSchedulePage";

/** One of a Workspace app's schedules (ADR 0406 §10). */
export const Route = createFileRoute("/org/$orgId/app-manage/$app_/schedules/$schedule")({
  component: function Page() {
    const { app, schedule } = Route.useParams();
    return (
      <Main>
        <AppSchedulePage key={`${app} ${schedule}`} app={app} schedule={schedule} />
      </Main>
    );
  },
});
