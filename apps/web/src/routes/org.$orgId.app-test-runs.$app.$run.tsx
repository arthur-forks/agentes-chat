import { createFileRoute } from "@tanstack/react-router";
import { Main } from "@/components/Main";
import { TestRunPage } from "@/components/workspace-app/tests/TestRunPage";

/** One Test run of a Workspace app's Version (ADR 0412 §10). */
export const Route = createFileRoute("/org/$orgId/app-test-runs/$app/$run")({
  component: function Page() {
    const { app, run } = Route.useParams();
    return (
      <Main>
        <TestRunPage key={`${app} ${run}`} app={app} id={run} />
      </Main>
    );
  },
});
