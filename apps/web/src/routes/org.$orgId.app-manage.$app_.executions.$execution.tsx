import { createFileRoute } from "@tanstack/react-router";
import { Main } from "@/components/Main";
import { ExecutionPage } from "@/components/workspace-app/activity/ExecutionPage";

/** One execution of a Workspace app (ADR 0405 §11). `?step=`: the Step that is picked. */
export const Route = createFileRoute("/org/$orgId/app-manage/$app_/executions/$execution")({
  validateSearch: ({ step }: Record<string, unknown>): { step?: string } =>
    typeof step === "string" && step ? { step } : {},
  component: function Page() {
    const { app, execution } = Route.useParams();
    const { step } = Route.useSearch();
    return (
      <Main>
        <ExecutionPage key={`${app} ${execution}`} app={app} id={execution} step={step} />
      </Main>
    );
  },
});
