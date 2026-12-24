import { createFileRoute } from "@tanstack/react-router";
import { Main } from "@/components/Main";
import { OpeningNotification } from "@/components/NotificationOpen";
import { notificationsSearch } from "@/lib/push-open";
import { NotificationsPage } from "@/pages/NotificationsPage";

/**
 * The inbox: one place for everything that involves me. `?open=<id>` opens that notification where the inbox would (a
 * click on a browser notification, ADR 0071), in place of this page; `?filter=` starts it on a filter and `?approval=`
 * on a request, `?item=` on a notification that is read right here.
 */
export const Route = createFileRoute("/org/$orgId/notifications")({
  validateSearch: notificationsSearch,
  component: NotificationsRoute,
});

function NotificationsRoute() {
  const { open, filter, approval, item, app, agent } = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <Main>
      {open ? (
        <OpeningNotification id={open} />
      ) : (
        <NotificationsPage
          key={`${approval ?? ""}:${item ?? ""}:${agent ?? ""}`}
          filter={filter}
          approvalId={approval}
          itemId={item}
          appId={app}
          agentId={agent}
          onFilterChange={(next) =>
            void navigate({ search: next === "all" ? {} : { filter: next }, replace: true, resetScroll: false })
          }
        />
      )}
    </Main>
  );
}
