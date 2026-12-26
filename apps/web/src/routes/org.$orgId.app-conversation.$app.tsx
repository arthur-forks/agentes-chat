import { createFileRoute, redirect } from "@tanstack/react-router";
import type { OpensTalk } from "@/components/workspace-app/conversation/talk";

/**
 * An app's own conversation, from a notice or a link (ADR 0412 §12): it has no page of its own, so the app opens with it
 * beside, at the message `?m=` names.
 */
export const Route = createFileRoute("/org/$orgId/app-conversation/$app")({
  validateSearch: (search: Record<string, unknown>): { m?: string } =>
    typeof search.m === "string" && search.m ? { m: search.m } : {},
  beforeLoad: ({ params: { orgId, app }, search: { m } }) => {
    const state: OpensTalk = { appTalk: m ?? true };
    throw redirect({
      to: "/org/$orgId/apps/$app/$",
      params: { orgId, app, _splat: "" },
      state: state as never,
      replace: true,
    });
  },
});
