import { type AppTab, appTabOf } from "@agenteschat/client/lib/workspace-app-manage";
import { createFileRoute } from "@tanstack/react-router";
import { Main } from "@/components/Main";
import { AppManagePage } from "@/components/workspace-app/manage/AppManagePage";

/** Where a Workspace app is looked after (ADR 0401 §5). `?tab=`: what it reaches is the first. */
export const Route = createFileRoute("/org/$orgId/app-manage/$app")({
  validateSearch: ({ tab }: Record<string, unknown>): { tab?: AppTab } => {
    const known = appTabOf(tab);
    return known === "reach" ? {} : { tab: known };
  },
  component: function Page() {
    const { app } = Route.useParams();
    const { tab } = Route.useSearch();
    return (
      <Main>
        <AppManagePage key={app} app={app} tab={appTabOf(tab)} />
      </Main>
    );
  },
});
