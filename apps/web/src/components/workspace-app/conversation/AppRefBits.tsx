import type { AppMessageRef, Message } from "@agenteschat/client";
import {
  appFixErrors,
  appPlaceWords,
  appReadersLine,
  appRefWords,
} from "@agenteschat/client/lib/workspace-app-conversation";
import { Button, Icon, Token, TokenList } from "@agenteschat/ui";
import { useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { AboutLine } from "@/components/live/TalkBits";
import { useOrg } from "@/components/org-context";
import { useDirectory } from "@/hooks/useDirectory";
import { softBreaks } from "@/lib/soft-breaks";
import { type AppAsked, type AppTalk, useAppTalk } from "./talk";
import "./conversation.css";

/*
 * What the chat draws of an app's own conversation (ADR 0412 §12). The words of an element and the errors of a page are
 * the app's, so they only ever show as text. Light on purpose: every conversation loads them.
 */

/** Over the composer: the page, its Version and the element the next message is about, each with its ×. */
export function AppAskBar({ talk: { about, drop, mark } }: { talk: AppTalk }) {
  const { t } = useTranslation();
  if (!about && !mark) return null;
  const { route, version } = about ? appPlaceWords(t, about) : { route: null, version: null };
  const marked = about?.mark;
  const its: { what: AppAsked; words: string; quiet?: string; label?: string }[] = [
    ...(marked
      ? [
          {
            what: "mark" as const,
            words: t("live.conversation.what.element", { n: marked.number }),
            quiet: marked.words,
            label: t("workspaceApps.talk.dropMark"),
          },
        ]
      : []),
    // An element is one of its page: that one goes with it.
    ...(route
      ? [{ what: "page" as const, words: route, ...(!marked && { label: t("workspaceApps.talk.dropPage") }) }]
      : []),
    ...(version ? [{ what: "version" as const, words: version, label: t("workspaceApps.talk.dropVersion") }] : []),
  ];
  return (
    <div className="app-asked" role="note">
      {its.length > 0 && (
        <TokenList label={t("workspaceApps.talk.ask")}>
          {its.map(({ what, words, quiet, label }) => (
            <li key={what}>
              <Token whole onRemove={label ? () => drop(what) : undefined} removeLabel={label}>
                {softBreaks(words, "/?&=-_.")}
                {quiet && <span className="app-asked__quiet"> {quiet}</span>}
              </Token>
            </li>
          ))}
        </TokenList>
      )}
      {mark && !marked && (
        <Button size="sm" variant="ghost" icon="comment" onClick={mark}>
          {t("workspaceApps.talk.mark")}
        </Button>
      )}
    </div>
  );
}

/** The line over a message about the app's page: pressed, the page goes there and shows the element. */
export function AppRefLine({ appRef, messageId }: { appRef: AppMessageRef; messageId: string }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const navigate = useNavigate();
  const talk = useAppTalk();
  const { what, where } = appRefWords(t, appRef);
  return (
    <AboutLine
      label={t("workspaceApps.talk.show", { what: [what, where].filter(Boolean).join(" · ") })}
      lead={<Icon name={appRef.mark ? "comment" : "page"} size={14} />}
      what={what}
      where={where}
      onClick={() =>
        talk?.appId === appRef.appId
          ? talk.reveal(appRef, messageId)
          : void navigate({
              to: "/org/$orgId/app-conversation/$app",
              params: { orgId: org.id, app: appRef.appId },
              search: { m: messageId },
            })
      }
    />
  );
}

/** Under what "Ask the builder to fix it" posted: the errors that went with it, in the words of the app's code. */
export function AppFixErrors({ message }: { message: Message }) {
  const { t } = useTranslation();
  const errors = appFixErrors(message.meta);
  if (errors.length === 0) return null;
  return (
    <figure className="app-fix">
      <figcaption>{t("workspaceApps.talk.failed")}</figcaption>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a long one scrolls, for the keyboard too */}
      <pre tabIndex={0}>{errors.join("\n\n")}</pre>
    </figure>
  );
}

/** On the conversation's top: whom a message that names nobody goes to. */
export function AppTalkTop() {
  const { t } = useTranslation();
  const talk = useAppTalk();
  if (!talk) return null;
  const { builder } = talk.said;
  return (
    <p className="lf-origin ac-iconline">
      <Icon name="agent" size={14} />
      <span>
        {builder ? t("workspaceApps.talk.builder", { name: builder.name }) : t("workspaceApps.talk.noBuilder")}
      </span>
    </p>
  );
}

/** In place of the composer: the app is archived, and what was said is there to read. */
export function AppArchivedNote() {
  const { t } = useTranslation();
  return (
    <p className="channel__notice channel__readonly ac-iconline" role="status">
      <Icon name="lock" size={16} />
      <span>{t("errors.workspaceApps.archived")}</span>
    </p>
  );
}

/** Under the composer: who reads what is written there. */
export function AppReaders() {
  const { t } = useTranslation();
  const { org, me } = useOrg();
  const { memberById } = useDirectory(org.id);
  const talk = useAppTalk();
  return talk && appReadersLine(t, talk.said, me.user.id, (id) => memberById.get(id)?.name);
}
