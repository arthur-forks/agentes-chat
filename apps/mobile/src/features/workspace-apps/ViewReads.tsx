import { useAppViewReads, useSettled, type WorkspaceAppLent, type WorkspaceAppViewReadKind } from "@agenteschat/client";
import { VIEW_READ_KINDS, type ViewReadRow, viewReadRow } from "@agenteschat/client/lib/workspace-app-lending";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import {
  Button,
  EmptyState,
  Filters,
  GroupedHeader,
  GroupedList,
  GroupedRow,
  Refreshing,
  SCREEN_X,
  SearchField,
  Sheet,
  SkeletonList,
  Text,
} from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { Gap } from "../settings/parts";
import { LoadFailed } from "../shared/FirstUse";
import { useOrgId } from "../shared/hooks";

const KINDS = Object.keys(VIEW_READ_KINDS) as WorkspaceAppViewReadKind[];

/**
 * What an app read in my name, by place and day (ADR 0409 §7, §8), as the web's: mine alone to see. A read while I was away
 * opens what started it. `asks`: it may read in my name still, so an empty list says that it hasn't; otherwise there is none.
 */
export function ViewReads({ app, asks }: { app: WorkspaceAppLent["app"]; asks: boolean }) {
  const { t, i18n } = useTranslation();
  const [typed, setTyped] = useState("");
  const [kind, setKind] = useState<WorkspaceAppViewReadKind | null>(null);
  /** The one it says more of: kept while its sheet leaves. */
  const [more, setMore] = useState<{ row: ViewReadRow; open: boolean } | null>(null);
  const search = useSettled(typed, 300).trim();
  const list = useAppViewReads(useOrgId(), app.id, { kind, search });
  const rows = list.data?.pages.flatMap((page) => page.reads).map((read) => viewReadRow(t, i18n.language, read));
  const narrowed = typed !== "" || search !== "" || kind !== null;
  if (rows?.length === 0 && !narrowed && !asks) return null;
  const title = t("workspaceApps.lending.view.reads");
  const find = t("workspaceApps.lending.view.find");
  return (
    <>
      <GroupedHeader
        hint={{ name: t("common.about", { label: title }), text: t("workspaceApps.lending.view.readsHint") }}
      >
        {title}
      </GroupedHeader>
      {narrowed || (rows && rows.length > 1) ? (
        <>
          <SearchField value={typed} onChangeText={setTyped} placeholder={find} accessibilityLabel={find} />
          <Gap />
          {/* The chips scroll to the screen's edges; the first one starts where the groups do. */}
          <View style={styles.bleed}>
            <Filters
              items={[
                { key: "", label: t("notifications.filter.all") },
                ...KINDS.map((key) => ({ key, label: t(VIEW_READ_KINDS[key]) })),
              ]}
              value={kind ?? ""}
              onChange={(key) => setKind(KINDS.find((one) => one === key) ?? null)}
            />
          </View>
          <Gap />
        </>
      ) : null}
      {!rows ? (
        list.error ? (
          <LoadFailed onRetry={() => void list.refetch()} />
        ) : (
          <SkeletonList rows={3} />
        )
      ) : (
        <Refreshing busy={list.isPlaceholderData} label={t("common.loading")}>
          {rows.length === 0 ? (
            <EmptyState
              size="inline"
              title={
                search
                  ? t("common.noMatch", { q: search })
                  : t(`workspaceApps.lending.view.${kind ? "readsNoneLike" : "readsNone"}`)
              }
            />
          ) : (
            <GroupedList>
              {rows.map((row) => (
                <GroupedRow
                  key={row.id}
                  label={row.title}
                  labelLines={0}
                  value={row.last}
                  wholeValue
                  sub={row.lines.join("\n")}
                  subLines={0}
                  {...(row.facts ? { chevron: true, onPress: () => setMore({ row, open: true }) } : {})}
                />
              ))}
            </GroupedList>
          )}
          {list.hasNextPage ? (
            <View style={styles.more}>
              <Button
                variant="secondary"
                wide
                label={t("drive.loadMore")}
                loading={list.isFetchingNextPage}
                onPress={() => void list.fetchNextPage()}
              />
            </View>
          ) : null}
        </Refreshing>
      )}
      {more ? (
        <Sheet open={more.open} onClose={() => setMore({ ...more, open: false })}>
          <Text variant="title" accessibilityRole="header">
            {more.row.title}
          </Text>
          <GroupedList>
            {more.row.facts?.map(({ key, title, value }) => (
              <GroupedRow key={key} label={title} labelLines={0} sub={value} subLines={0} />
            ))}
          </GroupedList>
        </Sheet>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  // Over the page's own sides.
  bleed: { marginHorizontal: -SCREEN_X },
  more: { marginTop: SPACE[3] },
});
