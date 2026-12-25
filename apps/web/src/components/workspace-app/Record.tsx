import { Button, EmptyState, Icon, List, Section } from "@agenteschat/ui";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ErrorState, LoadingList } from "@/components/Loading";
import { softBreaks } from "@/lib/soft-breaks";
import "./record.css";

/** One thing that happened: when, what became of it (null: only its facts are known) and why. */
export interface RecordRow {
  id: string;
  state: string | null;
  tone: keyof typeof TONES;
  when: string;
  /** To the minute, for whoever points at `when`. */
  at: string;
  facts: string;
  why: string | null;
  more?: ReactNode;
}

/** What an app was called for, the newest first: a webhook's calls, the times a schedule ran (ADR 0406 §10). */
export function AppRecord({
  title,
  hint,
  note,
  foot,
  rows,
  list,
  none,
  older,
}: {
  title: string;
  /** What the list is of, behind the title's "i". */
  hint?: string;
  note?: ReactNode;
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
    <Section title={title} info={hint ? { name: t("common.about", { label: title }), text: hint } : undefined}>
      {note}
      {!rows ? (
        list.error ? (
          <ErrorState error={list.error} onRetry={() => void list.refetch()} />
        ) : (
          <LoadingList count={4} avatar={false} />
        )
      ) : rows.length === 0 ? (
        none && <EmptyState size="inline" title={none} />
      ) : (
        <List role="list">
          {rows.map((row) => (
            <Row key={row.id} row={row} />
          ))}
        </List>
      )}
      {foot}
      {list.hasNextPage && (
        <Button className="app-record__older" loading={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>
          {older}
        </Button>
      )}
    </Section>
  );
}

function Row({ row: { state, tone, when, at, facts, why, more } }: { row: RecordRow }) {
  const sign = TONES[tone];
  return (
    <li className="ac-list__row app-record__row">
      <span className="app-record__head">
        <b className={sign ? "ac-iconline" : undefined}>
          {sign && <Icon {...sign} size={16} />}
          <span>{softBreaks(state ?? facts, "._/")}</span>
        </b>
        <time className="app-record__quiet" title={at}>
          {when}
        </time>
      </span>
      {state && facts && <span className="app-record__quiet">{facts}</span>}
      {why && <span className="app-record__why">{softBreaks(why, "._/")}</span>}
      {more}
    </li>
  );
}
const TONES = {
  success: { name: "check", tone: "ok" },
  danger: { name: "alert", tone: "danger" },
  warning: { name: "alert", tone: "warn" },
  neutral: null,
} as const;
