import type { WorkspaceAppNotReached } from "@agenteschat/client";
import { workspaceAppColor } from "@agenteschat/client/lib/workspace-app-cards";
import { type NotReachedRow, notReachedRows } from "@agenteschat/client/lib/workspace-app-test-runs";
import { AppMark, Button, Chip, List, Message, MessageText, Section } from "@agenteschat/ui";
import { useTranslation } from "react-i18next";
import { AppLink } from "@/chat/AppLink";
import { useOrg } from "@/components/org-context";
import { Markdown } from "@/lib/markdown";
import { named } from "../activity/ActivityParts";
import "./tests.css";

interface Of {
  app: { id: string; handle: string; name: string };
  version: number;
}

/** What nobody got of a test, each as it would have looked where it was for (ADR 0412 §10). */
export function NotReached({ rows, app, version }: Of & { rows: readonly WorkspaceAppNotReached[] }) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const title = t("workspaceApps.test.runs.notDelivered");
  const shown = notReachedRows(t, i18n.language, rows, { orgId: org.id, app: app.handle, version });
  return (
    <Section
      title={title}
      info={{ name: t("common.about", { label: title }), text: t("workspaceApps.test.runs.notDeliveredHint") }}
    >
      {shown.length === 0 ? (
        <p className="app-ver__quiet">{t("workspaceApps.test.runs.nothingToDeliver")}</p>
      ) : (
        <List role="list">
          {shown.map((row) => (
            <li key={row.key} className="ac-list__row app-ver__row">
              <span className="app-ver__quiet">{[row.title, row.to].filter(Boolean).join(" · ")}</span>
              <Looks row={row} app={app} />
            </li>
          ))}
        </List>
      )}
    </Section>
  );
}

/** A post as a message of the app's in its channel, and anything else by its title. Nothing where only the facts are read. */
function Looks({ row, app }: { row: NotReachedRow; app: Of["app"] }) {
  const { t } = useTranslation();
  const { what, head, text, files, facts, waits, opens } = row;
  const rest = [...facts, ...files];
  if (head === null && text === null && rest.length === 0) return null;
  const more = (
    <div className="app-test__more">
      {rest.length > 0 && (
        <span className="app-ver__quiet">{rest.map(named).flatMap((one, i) => (i ? [" · ", one] : one))}</span>
      )}
      {opens && (
        <Button variant="link" className="app-act__more" asChild>
          <AppLink path={opens}>{t("workspaceApps.posts.openPage", { name: app.name })}</AppLink>
        </Button>
      )}
    </div>
  );
  if (what === "post" || what === "post_edit")
    return (
      <div className="app-test__post">
        <Message
          avatar={<AppMark color={workspaceAppColor(app.id)} name={app.name} size={40} />}
          author={<span className="ac-msg__name">{app.name}</span>}
          authorLabel={app.name}
          tags={<span className="msg-reminder">{t("workspaceApps.posts.badge")}</span>}
          time={row.time}
        >
          {text !== null && (
            <MessageText>
              <Markdown source={text} variant="message" />
            </MessageText>
          )}
          {(rest.length > 0 || opens) && more}
        </Message>
      </div>
    );
  return (
    <>
      {(head !== null || waits) && (
        <span className="app-ver__name">
          {head !== null && <bdi>{named(head)}</bdi>}
          {waits && <Chip tone="waiting">{t("workspaceApps.test.runs.waits")}</Chip>}
        </span>
      )}
      {text !== null && <span className="app-ver__message">{text}</span>}
      {(rest.length > 0 || opens) && more}
    </>
  );
}
