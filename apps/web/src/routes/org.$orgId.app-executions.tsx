import { executionStateOf } from "@agenteschat/client/lib/workspace-app-activity";
import { createFileRoute } from "@tanstack/react-router";
import { Main } from "@/components/Main";
import { EveryExecutionPage, type ExecutionsLook } from "@/components/workspace-app/activity/ExecutionsPage";

const text = (value: unknown) => (typeof value === "string" && value ? value : undefined);

/** Every Workspace app's executions, for whoever manages the workspace's apps (ADR 0405 §11). */
export const Route = createFileRoute("/org/$orgId/app-executions")({
  validateSearch: ({ app, state, title }: Record<string, unknown>): ExecutionsLook => ({
    app: text(app),
    state: executionStateOf(state),
    title: text(title),
  }),
  component: function Page() {
    const look = Route.useSearch();
    const navigate = Route.useNavigate();
    return (
      <Main>
        <EveryExecutionPage
          look={look}
          onLook={(search) => void navigate({ search, replace: true, resetScroll: false })}
        />
      </Main>
    );
  },
});
