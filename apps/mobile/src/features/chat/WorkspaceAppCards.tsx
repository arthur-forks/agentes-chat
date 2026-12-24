import { useWorkspaceAppAccounts, useWorkspaceApps } from "@agenteschat/client";
import { can } from "@agenteschat/client/lib/permissions";
import { accountAct, accountIs, accountWaits, cardAccounts } from "@agenteschat/client/lib/workspace-app-accounts";
import {
  type WorkspaceAppCard,
  workspaceAppCardsOf,
  workspaceAppCardWords,
  workspaceAppColor,
  workspaceAppToMakeLive,
  workspaceAppToManage,
  workspaceAppToOpen,
} from "@agenteschat/client/lib/workspace-app-cards";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { useOrg } from "@/providers/org";
import { AppMark, Button, Chip, type IconName, Text } from "@/ui";
import { router } from "@/ui/navigation";
import { CHAT_CARD_EDGES, SPACE } from "@/ui/rhythm";
import { appAccountHref, appManageHref, appRequestHref, appVersionHref } from "../links/logic";
import { useAskFor } from "../workspace-apps/account-parts";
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
    const toManage = workspaceAppToManage(card, { meId, manages });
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
        {card.appId && card.accounts ? <Accounts app={card.appId} names={card.accounts} /> : null}
        {app ? (
          <Button
            variant="primary"
            size="card"
            label={t("chat.workspaceApp.open")}
            onPress={() => router.push(`/apps/${app}`)}
          />
        ) : null}
        {toManage ? (
          <Button
            variant="secondary"
            size="card"
            label={t("workspaceApps.manage.open")}
            onPress={() => router.push(appManageHref(toManage))}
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

/** The accounts the app uses that nobody had connected as it was built, as each stands now (ADR 0408 §7). */
function Accounts({ app, names }: { app: string; names: string[] }) {
  const { t } = useTranslation();
  const { orgId } = useOrg();
  const askFor = useAskFor();
  const accounts = cardAccounts(useWorkspaceAppAccounts(orgId, app).data, names);
  return accounts.map((one) => {
    const { account, state, mayConnect, ask } = one;
    const act = t(`workspaceApps.accounts.title.${accountAct(one)}`, { account });
    const button =
      state === "connected"
        ? null
        : mayConnect
          ? { label: act, onPress: () => router.push(appAccountHref(app, account)) }
          : ask && askFor(ask);
    return (
      <View key={account} style={styles.account}>
        <Text variant="small">{account}</Text>
        <Text variant="footnote" tone="ink2">
          {[accountIs(t, one), accountWaits(t, one)].filter(Boolean).join("\n")}
        </Text>
        {button ? <Button variant="secondary" size="card" wrap label={button.label} onPress={button.onPress} /> : null}
      </View>
    );
  });
}

const styles = StyleSheet.create({
  // As every card in a message.
  card: { borderRadius: 20, gap: SPACE[3] },
  said: { gap: SPACE[2] },
  account: { gap: SPACE[1] },
  head: { flexDirection: "row", alignItems: "center", gap: SPACE[2] },
  name: { flex: 1 },
});
