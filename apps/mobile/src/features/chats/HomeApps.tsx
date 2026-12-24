import { appsWaiting } from "@agenteschat/client/lib/workspace-apps";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { TAB_BADGE } from "@/lib/nav";
import { Count, ListRow, ROOMY_ROW } from "@/ui";
import { router } from "@/ui/navigation";
import { SPACE } from "@/ui/rhythm";
import { Tile } from "../shared/parts";
import type { MyApps } from "../workspace-apps/apps";
import { HoldMenu, type SectionHold } from "./HomeSection";

/**
 * The home's one row for Workspace apps (ADR 0260, addendum of 2026-12-21): the ones in sight by their names, and what
 * waits on me in all but the hidden ones. It opens the list. With no app, it asks an agent for the first.
 */
export function HomeApps({ mine, hold }: { mine: MyApps; hold: SectionHold }) {
  const { t } = useTranslation();
  const { apps, shown, ask } = mine;
  const none = apps.length === 0;
  const title = none ? t("workspaceApps.ask") : t("settings.workspaceApps.title");
  const names = shown.map(({ name }) => name).join(", ");
  const seen = apps.filter(({ place }) => place !== "hidden");
  const waiting = appsWaiting(seen);
  const waits = waiting > 0 ? t("notifications.summaryWaiting", { count: waiting }) : "";
  return (
    <View style={styles.row}>
      <HoldMenu hold={hold} title={title}>
        {(held) => (
          <ListRow
            roomy
            leading={<Tile icon={none ? "message" : "apps"} size={ROOMY_ROW.avatar} />}
            title={title}
            unread={waiting > 0 || seen.some(({ unread }) => unread)}
            {...(names ? { sub: names, subLines: 1 } : {})}
            {...(waiting > 0
              ? {
                  trailing: (
                    <Count value={waiting} max={99} inverted fill={TAB_BADGE.background} color={TAB_BADGE.text} />
                  ),
                }
              : {})}
            chevron={!none}
            opens={!none}
            accessibilityRole="button"
            accessibilityLabel={[title, names, waits].filter(Boolean).join(", ")}
            onPress={() => (none ? void ask() : router.push("/apps"))}
            {...held}
          />
        )}
      </HoldMenu>
    </View>
  );
}

const styles = StyleSheet.create({
  // A row alone among sections, each of which starts with a heading and its air.
  row: { paddingTop: SPACE[4] },
});
