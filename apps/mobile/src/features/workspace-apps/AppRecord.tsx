import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { Button, EmptyState, GroupedHeader, GroupedList, GroupedRow, SkeletonList } from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { LoadFailed } from "../shared/FirstUse";

const TONES = { success: "ok", danger: "danger", warning: "amber", neutral: "ink" } as const;

/** One thing that happened: when, what became of it (null: only its facts are known) and why. */
export interface RecordRow {
  id: string;
  state: string | null;
  tone: keyof typeof TONES;
  when: string;
  facts: string;
  why: string | null;
  /** What it started: opened from its row, or from the row's menu where there are several. */
  opens?: { text: string; first: { id: string; title: string }[]; menu: string; onOpen: (id: string) => void } | null;
}

/** What an app was called for, the newest first, as the web's (`Record.tsx`): a webhook's calls, the times a schedule ran. */
export function AppRecord({
  title,
  hint,
  foot,
  rows,
  list,
  none,
  older,
}: {
  title: string;
  /** What the list is of, behind the title's "i". */
  hint?: string;
  /** Under the rows. */
  foot?: ReactNode;
  /** Undefined: not read yet, or that failed. */
  rows: RecordRow[] | undefined;
  list: {
    error: Error | null;
    refetch: () => unknown;
    hasNextPage: boolean;
    isFetchingNextPage: boolean;
    fetchNextPage: () => unknown;
  };
  /** Said where nothing happened yet. */
  none?: string;
  /** The button that lists what is older. */
  older: string;
}) {
  const { t } = useTranslation();
  return (
    <>
      <GroupedHeader {...(hint ? { hint: { name: t("common.about", { label: title }), text: hint } } : {})}>
        {title}
      </GroupedHeader>
      {!rows ? (
        list.error ? (
          <LoadFailed onRetry={() => void list.refetch()} />
        ) : (
          <SkeletonList rows={4} />
        )
      ) : rows.length === 0 ? (
        none && <EmptyState size="inline" title={none} />
      ) : (
        <GroupedList>
          {rows.map((row) => (
            <Row key={row.id} row={row} />
          ))}
        </GroupedList>
      )}
      {foot}
      {list.hasNextPage ? (
        <View style={styles.more}>
          <Button
            variant="secondary"
            wide
            label={older}
            loading={list.isFetchingNextPage}
            onPress={() => void list.fetchNextPage()}
          />
        </View>
      ) : null}
    </>
  );
}

function Row({ row: { when, state, tone, facts, why, opens } }: { row: RecordRow }) {
  const titles = opens?.first.map(({ title }) => title).join(" · ");
  const [only, another] = opens?.first ?? [];
  return (
    <GroupedRow
      label={when}
      labelLines={0}
      {...(state ? { value: state, valueTone: TONES[tone], wholeValue: true } : {})}
      sub={[facts, why, opens && `${opens.text} ${titles}`].filter(Boolean).join("\n") || undefined}
      subLines={0}
      {...(opens && only && !another ? { chevron: true, onPress: () => opens.onOpen(only.id) } : {})}
      {...(opens && another
        ? {
            actions: {
              label: opens.menu,
              items: opens.first.map(({ id, title }) => ({
                icon: "eye" as const,
                label: title,
                onPress: () => opens.onOpen(id),
              })),
            },
          }
        : {})}
    />
  );
}

const styles = StyleSheet.create({ more: { marginTop: SPACE[3] } });
