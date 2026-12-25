import { useAgents } from "@agenteschat/client";
import { workerChoices } from "@agenteschat/client/lib/workspace-app-agents";
import type { AgentPiece, useReachTicks } from "@agenteschat/client/lib/workspace-app-reach";
import { Button, SearchSelect, Select } from "@agenteschat/ui";
import { useTranslation } from "react-i18next";
import { AgentAvatar } from "@/components/AgentAvatar";
import { useOrg } from "@/components/org-context";

/** Which agent an app gives work to and how far that may go (ADR 0409 §12), picked by whoever approves it. */
export function AgentPick({ piece, hand }: { piece: AgentPiece; hand: ReturnType<typeof useReachTicks> }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const agents = useAgents(org.id);
  const pick = t("workspaceApps.reach.pickAgent");
  const search = t("agentPicker.search");
  const picked = hand.pickOf(piece);
  const level = hand.levelOf(piece);
  if (agents.isLoadingError)
    return (
      <Button size="sm" onClick={() => void agents.refetch()}>
        {t("common.retry")}
      </Button>
    );
  return (
    <>
      <div className="wa-reach__picks">
        <SearchSelect
          disabled={agents.isPending}
          size="sm"
          className="wa-reach__place"
          aria-label={`${pick}: ${piece.label}`}
          value={picked}
          placeholder={pick}
          labels={{ search, searchPlaceholder: search, list: pick }}
          options={workerChoices(agents.data ?? []).map(({ id, name, handle }) => ({
            value: id,
            label: name,
            leading: <AgentAvatar agentId={id} name={name} size="xs" />,
            description: `@${handle}`,
          }))}
          onValueChange={(agent) => hand.pick(piece.id, agent)}
        />
        <Select
          size="sm"
          aria-label={`${t("workspaceApps.work.level")}: ${piece.label}`}
          value={level}
          disabled={!picked}
          options={(["look", "act"] as const).map((value) => ({ value, label: t(`workspaceApps.work.${value}`) }))}
          onValueChange={(value) => hand.setLevel(piece.id, value)}
        />
      </div>
      {level === "act" && <p className="wa-reach__note">{t("workspaceApps.work.actLine")}</p>}
    </>
  );
}
