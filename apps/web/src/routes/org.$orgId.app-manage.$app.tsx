import { type AppTab, appTabOf } from "@agenteschat/client/lib/workspace-app-manage";
import { createFileRoute } from "@tanstack/react-router";
import { Main } from "@/components/Main";
import { AppManagePage } from "@/components/workspace-app/manage/AppManagePage";

/**
 * Where a Workspace app is looked after (ADR 0401 §5). `?tab=`: what it reaches is the first. `?of=tests`: the activity of
 * its Versions' tests, and not its own (ADR 0412 §10).
 */
export const Route = createFileRoute("/org/$orgId/app-manage/$app")({
  validateSearch: ({ tab, of }: Record<string, unknown>): { tab?: AppTab; of?: "tests" } => {
    const known = appTabOf(tab);
    if (known === "reach") return {};
    return { tab: known, ...(known === "activity" && of === "tests" ? { of } : {}) };
  },
  component: function Page() {
    const { app } = Route.useParams();
    const { tab, of } = Route.useSearch();
    return (
      <Main>
        <AppManagePage key={app} app={app} tab={appTabOf(tab)} tests={of === "tests"} />
      </Main>
    );
  },
});
