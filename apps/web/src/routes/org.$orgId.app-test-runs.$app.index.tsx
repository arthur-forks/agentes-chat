import { createFileRoute, redirect } from "@tanstack/react-router";
import { Main } from "@/components/Main";
import { TestRunsPage } from "@/components/workspace-app/tests/TestRuns";

/** The Test runs of one Version of a Workspace app (ADR 0412 §10). With no `?version=`, every one's are on its Activity tab. */
export const Route = createFileRoute("/org/$orgId/app-test-runs/$app/")({
  validateSearch: ({ version }: Record<string, unknown>): { version?: number } =>
    /^[1-9]\d{0,8}$/.test(String(version)) ? { version: Number(version) } : {},
  beforeLoad: ({ params, search }) => {
    if (search.version === undefined)
      throw redirect({
        to: "/org/$orgId/app-manage/$app",
        params,
        search: { tab: "activity", of: "tests" },
        replace: true,
      });
  },
  component: function Page() {
    const { app } = Route.useParams();
    const { version } = Route.useSearch();
    return <Main>{version && <TestRunsPage key={`${app} ${version}`} app={app} version={version} />}</Main>;
  },
});
