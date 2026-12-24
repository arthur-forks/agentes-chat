import { useWorkspaceApps } from "@agenteschat/client";
import { can } from "@agenteschat/client/lib/permissions";
import {
  type WorkspaceAppCard,
  workspaceAppCardsOf,
  workspaceAppCardWords,
  workspaceAppColor,
  workspaceAppToMakeLive,
  workspaceAppToOpen,
} from "@agenteschat/client/lib/workspace-app-cards";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { useOrg } from "@/providers/org";
import { AppMark, Button, Chip, type IconName, Text } from "@/ui";
import { router } from "@/ui/navigation";
import { CHAT_CARD_EDGES, SPACE } from "@/ui/rhythm";
import { appRequestHref, appVersionHref } from "../links/logic";
import { useCardTop, useMessageCardFrame } from "./look";
import { useRowDirectory, useRowMeId } from "./row-data";

const ICON: Record<WorkspaceAppCard["state"], IconName> = {
  live: "check",
  waiting: "clock",
  ready: "bolt",
  held: "clock",
  failed: "info",
  refused: "info",
};

/**
 * The Workspace apps an agent worked on in this reply (ADR 0412), as on the web: the app's mark and name, how its last
 * try ended, and who can use it or why there is nothing new.
 */
export function WorkspaceAppCards({ meta }: { meta: Record<string, unknown> | null | undefined }) {
  const cards = workspaceAppCardsOf(meta);
  return cards.length > 0 ? <Cards cards={cards} /> : null;
}

function Cards({ cards }: { cards: WorkspaceAppCard[] }) {
  const { t, i18n } = useTranslation();
  const cardTop = useCardTop();
  const frame = useMessageCardFrame();
  const edges = CHAT_CARD_EDGES[frame.bubble ? "bubbles" : "lines"];
  const meId = useRowMeId();
  const dir = useRowDirectory();
  const nameOf = (id: string) => dir.memberById.get(id)?.name ?? t("channel.unknownPerson");
  const { orgId, org } = useOrg();
  const mine = useWorkspaceApps(orgId).data?.apps;
  const manages = can(org, "manage_apps");
  return cards.map((card) => {
    const { chip, lines } = workspaceAppCardWords(t, card, { meId, locale: i18n.language, nameOf });
    const app = workspaceAppToOpen(card, meId, mine);
    const toMake = workspaceAppToMakeLive(t, card, { meId, manages });
    // What it asks, for those the server shows it to: its owner and whoever manages the apps.
    const request = manages || card.forUserId === meId ? card.requestId : undefined;
    return (
      <View
        key={card.appId ?? card.name}
        style={[styles.card, frame.style, { paddingHorizontal: edges.x, paddingVertical: edges.y }, cardTop]}
      >
        <View
          accessible
          accessibilityLabel={[t("chat.workspaceApp.label", { name: card.name }), chip, ...lines].join(". ")}
          style={styles.said}
        >
          <View style={styles.head}>
            <AppMark color={workspaceAppColor(card.appId)} name={card.name} size={24} />
            <Text variant="cardTitle" style={styles.name}>
              {card.name}
            </Text>
          </View>
          <Chip icon={ICON[card.state]} label={chip} />
          {lines.map((line) => (
            <Text key={line} variant="footnote" tone="ink2">
              {line}
            </Text>
          ))}
        </View>
        {app ? (
          <Button
            variant="primary"
            size="card"
            label={t("chat.workspaceApp.open")}
            onPress={() => router.push(`/apps/${app}`)}
          />
        ) : null}
        {toMake ? (
          <Button
            variant="primary"
            size="card"
            label={toMake.label}
            onPress={() => router.push(appVersionHref(toMake.app, toMake.version, { part: "live" }))}
          />
        ) : null}
        {request ? (
          <Button
            variant="secondary"
            size="card"
            label={t("workspaceApps.reach.see")}
            onPress={() => router.push(appRequestHref(request))}
          />
        ) : null}
      </View>
    );
  });
}

const styles = StyleSheet.create({
  // As every card in a message.
  card: { borderRadius: 20, gap: SPACE[3] },
  said: { gap: SPACE[2] },
  head: { flexDirection: "row", alignItems: "center", gap: SPACE[2] },
  name: { flex: 1 },
});
