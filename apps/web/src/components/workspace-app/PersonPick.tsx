import type { PersonPiece, useReachTicks } from "@agenteschat/client/lib/workspace-app-reach";
import { SearchSelect } from "@agenteschat/ui";
import { useTranslation } from "react-i18next";
import { PersonAvatar } from "@/components/AgentAvatar";
import { useOrg } from "@/components/org-context";
import { useDirectory } from "@/hooks/useDirectory";

/** Whom an app may ask to come to a page of its browser (ADR 0411 §10), picked by whoever approves it. */
export function PersonPick({ piece, hand }: { piece: PersonPiece; hand: ReturnType<typeof useReachTicks> }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const { members } = useDirectory(org.id);
  const pick = t("workspaceApps.reach.pickPerson");
  const search = t("whoSees.search");
  return (
    <div className="wa-reach__picks">
      <SearchSelect
        disabled={members.length === 0}
        size="sm"
        className="wa-reach__place"
        aria-label={`${pick}: ${piece.label}`}
        value={hand.pickOf(piece)}
        placeholder={pick}
        labels={{ search, searchPlaceholder: search, list: pick }}
        options={members.map(({ userId, name, email }) => ({
          value: userId,
          label: name,
          leading: <PersonAvatar id={userId} name={name} size="xs" />,
          description: email,
        }))}
        onValueChange={(person) => hand.pick(piece.id, person)}
      />
    </div>
  );
}
