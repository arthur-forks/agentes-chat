import { useChannels, useDriveFolders } from "@agenteschat/client";
import {
  channelChoices,
  EVERYONE_FILES,
  folderChoices,
  type PlaceChoiceRow,
} from "@agenteschat/client/lib/workspace-app-places";
import {
  choosesHistory,
  fieldsSaid,
  type PlacePiece,
  type useReachTicks,
} from "@agenteschat/client/lib/workspace-app-reach";
import { Button, Icon, SearchSelect, Select } from "@agenteschat/ui";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";
import { softBreaks } from "@/lib/soft-breaks";

type Hand = ReturnType<typeof useReachTicks>;

/** Which channel or folder of the workspace an app reads or posts in (ADR 0409 §6, §10), picked by whoever approves it. */
export function PlacePick({ piece, hand }: { piece: PlacePiece; hand: Hand }) {
  return piece.is === "folder" ? <Folder piece={piece} hand={hand} /> : <Channel piece={piece} hand={hand} />;
}

function Channel({ piece, hand }: { piece: PlacePiece; hand: Hand }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const channels = useChannels(org.id);
  const choices = channelChoices(channels.data ?? []);
  const picked = choices.find(({ id }) => id === hand.pickOf(piece));
  return (
    <>
      <div className="wa-reach__picks">
        <Picker piece={piece} hand={hand} choices={choices} list={channels} />
        {choosesHistory(piece, hand.pickOf(piece)) && (
          <Select
            size="sm"
            aria-label={t("workspaceApps.reach.howFar", { label: fieldsSaid(t, [piece.label]) })}
            value={hand.readsHistory(piece) ? "history" : "now"}
            disabled={!picked}
            options={[
              { value: "now", label: t("workspaceApps.reach.fromNow") },
              { value: "history", label: t("workspaceApps.reach.history") },
            ]}
            onValueChange={(far) => hand.readHistory(piece.id, far === "history")}
          />
        )}
      </div>
      {picked?.private && <p className="wa-reach__note">{t("workspaceApps.reach.privateLine")}</p>}
    </>
  );
}

function Folder({ piece, hand }: { piece: PlacePiece; hand: Hand }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const folders = useDriveFolders(org.id);
  return (
    <div className="wa-reach__picks">
      <Picker piece={piece} hand={hand} choices={folderChoices(t, folders.data ?? [])} list={folders} />
    </div>
  );
}

function Picker({
  piece,
  hand,
  choices,
  list,
}: {
  piece: PlacePiece;
  hand: Hand;
  choices: PlaceChoiceRow[];
  /** What the choices are read from. */
  list: { isPending: boolean; isLoadingError: boolean; refetch: () => Promise<unknown> };
}) {
  const { t } = useTranslation();
  const folder = piece.is === "folder";
  const pick = t(`workspaceApps.reach.${folder ? "pickFolder" : "pickChannel"}`);
  const search = t(folder ? "drive.moveSearch" : "rolesPage.channels.search");
  if (list.isLoadingError)
    return (
      <Button size="sm" onClick={() => void list.refetch()}>
        {t("common.retry")}
      </Button>
    );
  return (
    <SearchSelect
      disabled={list.isPending}
      size="sm"
      className="wa-reach__place"
      aria-label={`${pick}: ${piece.label}`}
      value={hand.pickOf(piece)}
      placeholder={pick}
      labels={{ search, searchPlaceholder: search, list: pick }}
      options={choices.map(({ id, name, within, private: isPrivate }) => ({
        value: id,
        label: name,
        leading: (
          <Icon
            name={folder ? (id === EVERYONE_FILES ? "audienceEveryone" : "drive") : isPrivate ? "lock" : "channel"}
            size={16}
          />
        ),
        ...(within ? { description: softBreaks(within, "/") } : {}),
      }))}
      onValueChange={(place) => hand.pick(piece.id, place)}
    />
  );
}
