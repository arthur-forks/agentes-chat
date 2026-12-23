import { createFileRoute } from "@tanstack/react-router";
import { Main } from "@/components/Main";
import { AppsPage } from "@/components/workspace-app/AppsPage";

/** Every Workspace app the person can use, by where it shows in their sidebar (ADR 0260, addendum of 2026-12-21). */
export const Route = createFileRoute("/org/$orgId/apps/")({
  component: () => (
    <Main>
      <AppsPage />
    </Main>
  ),
});
