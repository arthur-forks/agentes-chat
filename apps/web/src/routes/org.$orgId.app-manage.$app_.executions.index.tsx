import { executionStateOf, haltedOnOf } from "@agenteschat/client/lib/workspace-app-activity";
import { createFileRoute } from "@tanstack/react-router";
import { Main } from "@/components/Main";
import { AppExecutionsPage, type ExecutionsLook } from "@/components/workspace-app/activity/ExecutionsPage";

const text = (value: unknown) => (typeof value === "string" && value ? value : undefined);
type Search = Omit<ExecutionsLook, "app"> & { function?: string; why?: string; step?: string };

/**
 * A Workspace app's executions (ADR 0405 §11). `?state=` and `?title=` look among them, and `?function=&why=&step=` are
 * those that Halted together, which a notice leads to.
 */
export const Route = createFileRoute("/org/$orgId/app-manage/$app_/executions/")({
  validateSearch: (search: Record<string, unknown>): Search => {
    const on = haltedOnOf(search);
    return on
      ? { function: on.function, why: on.why, step: on.step ?? undefined }
      : { state: executionStateOf(search.state), title: text(search.title) };
  },
  component: function Page() {
    const { app } = Route.useParams();
    const { state, title, ...on } = Route.useSearch();
    const navigate = Route.useNavigate();
    return (
      <Main>
        <AppExecutionsPage
          key={app}
          app={app}
          look={{ state, title }}
          on={haltedOnOf(on)}
          onLook={(look) => void navigate({ search: look, replace: true, resetScroll: false })}
        />
      </Main>
    );
  },
});
