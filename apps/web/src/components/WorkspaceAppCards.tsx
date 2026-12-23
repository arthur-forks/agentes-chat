import {
  type WorkspaceAppCard,
  workspaceAppCardsOf,
  workspaceAppCardWords,
  workspaceAppColor,
  workspaceAppToOpen,
} from "@agenteschat/client/lib/workspace-app-cards";
import { AppMark, Button, Chip, type ChipTone, type IconName } from "@agenteschat/ui";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";
import { useDirectory } from "@/hooks/useDirectory";
import "./workspace-app-cards.css";

const LOOK: Record<WorkspaceAppCard["state"], { icon: IconName; tone: ChipTone }> = {
  live: { icon: "check", tone: "done" },
  waiting: { icon: "clock", tone: "neutral" },
  failed: { icon: "alert", tone: "neutral" },
  refused: { icon: "alert", tone: "neutral" },
};

/**
 * The Workspace apps an agent worked on in this reply (ADR 0412), a card each: the app's mark and name, how its last
 * try ended, and who can use it or why there is nothing new.
 */
export function WorkspaceAppCards({ meta }: { meta: Record<string, unknown> | null | undefined }) {
  const { t, i18n } = useTranslation();
  const { org, me } = useOrg();
  const dir = useDirectory(org.id);
  const nameOf = (id: string) => dir.memberById.get(id)?.name ?? t("channel.unknownPerson");
  return workspaceAppCardsOf(meta).map((card) => {
    const { chip, lines } = workspaceAppCardWords(t, card, { meId: me.user.id, locale: i18n.language, nameOf });
    const app = workspaceAppToOpen(card, me.user.id);
    return (
      <section
        key={card.appId ?? card.name}
        className="wa-card ac-msgcard"
        aria-label={t("chat.workspaceApp.label", { name: card.name })}
      >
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
      </section>
    );
  });
}
