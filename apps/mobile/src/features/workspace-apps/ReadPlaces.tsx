import type { WorkspaceAppAccess } from "@agenteschat/client";
import { folded } from "@agenteschat/client/lib/workspace-app-manage";
import {
  dayBars,
  missingPlaces,
  type PlaceRow,
  placeRows,
  searchesRow,
} from "@agenteschat/client/lib/workspace-app-places";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { EmptyState, GroupedFooter, GroupedHeader, GroupedList, GroupedRow } from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { confirmAction } from "../settings/parts";
import { useColors } from "../shared/hooks";
import { SeeAll, useChange } from "./AppReach";

/**
 * The places of the workspace an app was given to read or post in (ADR 0409 §6, §10, §14), as the web's section: each with how often it
 * read there, taken back from its row. One whose channel turned private is the app's again once a member of it says so.
 */
export function ReadPlaces({ access, archived }: { access: WorkspaceAppAccess; archived: boolean }) {
  const { t, i18n } = useTranslation();
  const [all, setAll] = useState(false);
  const { takeBack, askAgain, change, isPending } = useChange(access.app.id);
  const { name } = access.app;
  const missing = missingPlaces(t, access);
  const rows = placeRows(t, i18n.language, access);
  const { shown, folds } = folded(rows, all);
  const searches = searchesRow(t, i18n.language, access);
  const ask = t("workspaceApps.versions.ask");
  const askingLine = t("workspaceApps.reads.askingLine");
  const postsToo = t("common.joinSentences", { a: askingLine, b: t("workspaceApps.reads.askingPosts") });
  const takesBack = ({ need, title, said, posts }: PlaceRow) => ({
    label: t("workspaceApps.outside.takeBack"),
    said: t("workspaceApps.outside.takeBackName", { host: title }),
    disabled: isPending,
    onPress: () =>
      takeBack(t("workspaceApps.reads.asking", { name, place: said }), posts ? postsToo : askingLine, {
        placesOut: [need],
      }),
  });
  const again = t("workspaceApps.reads.again");
  const readsAgain = ({ need, title, said }: PlaceRow) => ({
    label: again,
    said: `${again}: ${title}`,
    disabled: isPending,
    onPress: () =>
      confirmAction({
        title: t("workspaceApps.reads.againAsk", { name, place: said }),
        text: t("common.joinSentences", {
          a: t("workspaceApps.reach.privateLine"),
          b: t("workspaceApps.reads.againLine"),
        }),
        action: again,
        cancel: t("common.cancel"),
        onConfirm: () => change({ placesOn: [need] }),
      }),
  });
  return (
    <>
      <GroupedHeader>{t("workspaceApps.reach.groups.place")}</GroupedHeader>
      {rows.length + missing.length === 0 ? (
        <EmptyState size="inline" title={t("workspaceApps.reads.none")} />
      ) : (
        <GroupedList>
          {missing.map(({ need, title, asked }) => (
            <GroupedRow
              key={`missing ${need}`}
              label={title}
              labelLines={0}
              sub={t("workspaceApps.reads.missing")}
              subLines={0}
              {...(asked ? { belowText: t("workspaceApps.share.waiting") } : {})}
              {...(asked || archived
                ? {}
                : {
                    action: {
                      label: ask,
                      said: `${ask}: ${title}`,
                      disabled: isPending,
                      onPress: () => askAgain({ placesAgain: [need] }),
                    },
                  })}
            />
          ))}
          {shown.map((row) => {
            const out = takesBack(row);
            return (
              <GroupedRow
                key={row.need}
                label={row.title}
                labelLines={0}
                sub={row.lines.join("\n")}
                subLines={0}
                below={<ReadDays days={row.days} name={row.title} />}
                action={row.again ? readsAgain(row) : out}
                {...(row.again
                  ? {
                      actions: {
                        label: t("connectors.actionsName", { name: row.title }),
                        items: [{ ...out, icon: "trash" as const, destructive: true }],
                      },
                    }
                  : {})}
              />
            );
          })}
          {searches ? (
            <GroupedRow
              label={searches.title}
              labelLines={0}
              sub={searches.line}
              subLines={0}
              below={<ReadDays days={searches.days} name={searches.title} />}
            />
          ) : null}
        </GroupedList>
      )}
      {folds && !all ? <SeeAll count={rows.length} onPress={() => setAll(true)} /> : null}
      <GroupedFooter>{t("workspaceApps.reads.hint")}</GroupedFooter>
    </>
  );
}

/** Fourteen days as small columns, today last. None while it read nothing: the words over them say so. */
function ReadDays({ days, name }: { days: readonly number[]; name: string }) {
  const { t } = useTranslation();
  const c = useColors();
  const bars = dayBars(days);
  if (!bars) return null;
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={`${t("workspaceApps.reads.days")}: ${name}`}
      style={[styles.days, { borderBottomColor: c.separator }]}
    >
      {bars.map((height, day) => (
        <View
          // biome-ignore lint/suspicious/noArrayIndexKey: a day is its place in the row
          key={day}
          style={[styles.day, { height: `${height}%`, backgroundColor: c.ink2 }]}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  days: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: SPACE[1],
    width: 168,
    maxWidth: "100%",
    height: SPACE[6],
    marginTop: SPACE[2],
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  day: { flex: 1, borderRadius: 1 },
});
