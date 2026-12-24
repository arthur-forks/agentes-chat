import { type AppNotification, useAppNotices, useNotificationAction } from "@agenteschat/client";
import { appNoticeTitle } from "@agenteschat/client/lib/app-notices";
import { errorText } from "@agenteschat/client/lib/errors";
import { formatShortDate, formatTime } from "@agenteschat/client/lib/format";
import { dayGroupOf } from "@agenteschat/client/lib/notifications";
import { Button, Chip, List } from "@agenteschat/ui";
import { useTranslation } from "react-i18next";
import { ErrorState, LoadingList } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { useToast } from "@/lib/toast";
import "./workspace-app.css";

/**
 * All a Workspace app has open for me (ADR 0409 §11), under its one row in the inbox: what waits first, each opening
 * its page of the app and done by itself. `app`: its id.
 */
export function AppNotices({ app, onOpen }: { app: string; onOpen: (n: AppNotification) => void }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const { data, error, refetch, hasNextPage, isFetchingNextPage, fetchNextPage } = useAppNotices(org.id, app);
  if (!data) return error ? <ErrorState error={error} onRetry={() => void refetch()} /> : <LoadingList count={3} />;
  return (
    <div className="app-notices">
      <List>
        {data.pages
          .flatMap((page) => page.items)
          .map((n) => (
            <Row key={n.id} n={n} onOpen={onOpen} />
          ))}
      </List>
      {hasNextPage && (
        <Button
          variant="ghost"
          size="sm"
          className="app-notices__more"
          loading={isFetchingNextPage}
          onClick={() => void fetchNextPage()}
        >
          {t("notifications.more")}
        </Button>
      )}
    </div>
  );
}

function Row({ n, onOpen }: { n: AppNotification; onOpen: (n: AppNotification) => void }) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const { mutate } = useNotificationAction(org.id);
  const title = appNoticeTitle(t, n) ?? "";
  const set = (done: boolean) =>
    mutate(
      { type: "done", item: done ? n : { ...n, doneAt: new Date().toISOString() }, done },
      { onError: (e) => toast.show(errorText(t, e), "error") },
    );
  const today = dayGroupOf(n.updatedAt) === "today";
  return (
    <div className="ac-list__row app-listed app-notice">
      <div className="app-notice__words">
        {n.source.appHandle ? (
          <Button variant="bare" className="app-listed__name app-notice__title" onClick={() => onOpen(n)}>
            <bdi>{title}</bdi>
          </Button>
        ) : (
          <bdi className="app-notice__title">{title}</bdi>
        )}
        {n.latest.text && <bdi className="app-notice__line">{n.latest.text}</bdi>}
        <span className="app-notice__line">
          {today ? formatTime(i18n.language, n.updatedAt) : formatShortDate(i18n.language, n.updatedAt)}
        </span>
      </div>
      <span className="app-listed__menu app-notice__end">
        {n.waiting && (
          <Chip size="sm" tone="waiting">
            {t("notifications.brief.check")}
          </Chip>
        )}
        <Button
          variant="ghost"
          size="sm"
          iconOnly
          icon="check"
          aria-label={`${t("notifications.done")}: ${title}`}
          title={t("notifications.done")}
          onClick={(e) => {
            // Its row goes with it: the focus goes to the next one.
            const row = e.currentTarget.closest(".app-notice");
            const near = row?.nextElementSibling ?? row?.previousElementSibling;
            near?.querySelector<HTMLElement>(".app-notice__end button")?.focus();
            set(true);
            toast.show(t("notifications.toast.done"), "info", {
              label: t("notifications.toast.undo"),
              run: () => set(false),
            });
          }}
        />
      </span>
    </div>
  );
}
