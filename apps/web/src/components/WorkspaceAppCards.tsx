import { useWorkspaceAppAccounts, useWorkspaceApps } from "@agenteschat/client";
import { can } from "@agenteschat/client/lib/permissions";
import {
  accountAct,
  accountIs,
  accountWaits,
  cardAccounts,
  cardConnects,
} from "@agenteschat/client/lib/workspace-app-accounts";
import {
  type WorkspaceAppCard,
  workspaceAppCardsOf,
  workspaceAppCardWords,
  workspaceAppColor,
  workspaceAppToMakeLive,
  workspaceAppToManage,
  workspaceAppToOpen,
} from "@agenteschat/client/lib/workspace-app-cards";
import { AppMark, Button, Chip, type ChipTone, type IconName } from "@agenteschat/ui";
import { Link } from "@tanstack/react-router";
import { Fragment, Suspense, useState } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";
import { AskFor } from "@/components/workspace-app/AskFor";
import { ConnectAccount, GoLive } from "@/components/workspace-app/dialogs";
import { ReachRequest } from "@/components/workspace-app/ReachRequest";
import { useDirectory } from "@/hooks/useDirectory";
import { softBreaks } from "@/lib/soft-breaks";
import "./workspace-app-cards.css";

const LOOK: Record<WorkspaceAppCard["state"], { icon: IconName; tone: ChipTone }> = {
  live: { icon: "check", tone: "done" },
  waiting: { icon: "clock", tone: "neutral" },
  ready: { icon: "bolt", tone: "neutral" },
  held: { icon: "clock", tone: "neutral" },
  failed: { icon: "alert", tone: "neutral" },
  refused: { icon: "alert", tone: "neutral" },
};

/**
 * The Workspace apps an agent worked on in this reply (ADR 0412), a card each: the app's mark and name, how its last
 * try ended, and who can use it or why there is nothing new.
 */
export function WorkspaceAppCards({ meta }: { meta: Record<string, unknown> | null | undefined }) {
  const cards = workspaceAppCardsOf(meta);
  return cards.length > 0 ? <Cards cards={cards} /> : null;
}

function Cards({ cards }: { cards: WorkspaceAppCard[] }) {
  const { t, i18n } = useTranslation();
  const { org, me } = useOrg();
  const dir = useDirectory(org.id);
  const nameOf = (id: string) => dir.memberById.get(id)?.name ?? t("channel.unknownPerson");
  const mine = useWorkspaceApps(org.id).data?.apps;
  const manages = can(org, "manage_apps");
  const [making, setMaking] = useState<{ app: string; version: number } | null>(null);
  const drawn = cards.map((card) => {
    const { chip, lines } = workspaceAppCardWords(t, card, { meId: me.user.id, locale: i18n.language, nameOf });
    const app = workspaceAppToOpen(card, me.user.id, mine);
    const looking = { meId: me.user.id, manages };
    const toMake = workspaceAppToMakeLive(t, card, looking);
    const toManage = workspaceAppToManage(card, looking);
    const key = card.appId ?? card.name;
    const one = (
      <section key={key} className="wa-card ac-msgcard" aria-label={t("chat.workspaceApp.label", { name: card.name })}>
        <div className="ac-actline">
          <span className="wa-card__name ac-iconline">
            <span className="wa-card__mark">
              <AppMark color={workspaceAppColor(card.appId)} name={card.name} size={24} />
            </span>
            <b>{card.name}</b>
          </span>
          <Chip {...LOOK[card.state]}>{chip}</Chip>
        </div>
        {lines.map((line) => (
          <p key={line} className="wa-card__line">
            {line}
          </p>
        ))}
        {card.appId && card.accounts && (
          <CardAccounts app={{ id: card.appId, name: card.name }} names={card.accounts} />
        )}
        {app && (
          <Button size="sm" asChild className="wa-card__open">
            <Link
              to="/org/$orgId/apps/$app/$"
              params={{ orgId: org.id, app, _splat: "" }}
              aria-label={t("chat.workspaceApp.openName", { name: card.name })}
            >
              {t("chat.workspaceApp.open")}
            </Link>
          </Button>
        )}
        {toManage && (
          <Button size="sm" asChild className="wa-card__open">
            <Link
              to="/org/$orgId/app-manage/$app"
              params={{ orgId: org.id, app: toManage }}
              aria-label={`${t("workspaceApps.manage.open")}: ${card.name}`}
            >
              {t("workspaceApps.manage.open")}
            </Link>
          </Button>
        )}
        {toMake && (
          <Button size="sm" className="wa-card__open" onClick={() => setMaking(toMake)}>
            {toMake.label}
          </Button>
        )}
      </section>
    );
    // What it asks stands under it, for those the server shows it to: its owner and whoever manages the apps.
    if (!card.requestId || !(manages || card.forUserId === me.user.id)) return one;
    return (
      <Fragment key={key}>
        {one}
        <ReachRequest id={card.requestId} />
      </Fragment>
    );
  });
  return (
    <>
      {drawn}
      <Suspense fallback={null}>{making && <GoLive {...making} onClose={() => setMaking(null)} />}</Suspense>
    </>
  );
}

/** The accounts the app uses that nobody had connected as it was built, as each stands now (ADR 0408 §7). */
function CardAccounts({ app, names }: { app: { id: string; name: string }; names: string[] }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const [connecting, setConnecting] = useState<string | null>(null);
  const accounts = cardAccounts(useWorkspaceAppAccounts(org.id, app.id).data, names);
  if (accounts.length === 0) return null;
  return (
    <ul className="wa-card__accounts">
      {accounts.map((one) => {
        const act = accountAct(one);
        const waits = accountWaits(t, one);
        return (
          <li key={one.account} className="ac-actline wa-card__line">
            <span className="wa-card__account">
              <b>{softBreaks(one.account, "._")}</b> {accountIs(t, one)}
              {waits && (
                <>
                  <br />
                  {softBreaks(waits, "._")}
                </>
              )}
            </span>
            {cardConnects(one) &&
              (one.mayConnect ? (
                <Button
                  size="sm"
                  aria-label={`${t(`workspaceApps.accounts.act.${act}`)}: ${one.account}`}
                  onClick={() => setConnecting(one.account)}
                >
                  {t(`workspaceApps.accounts.act.${act}`)}
                </Button>
              ) : (
                one.ask && <AskFor ask={one.ask} size="sm" />
              ))}
          </li>
        );
      })}
      <Suspense fallback={null}>
        {connecting && <ConnectAccount app={app} account={connecting} onClose={() => setConnecting(null)} />}
      </Suspense>
    </ul>
  );
}
