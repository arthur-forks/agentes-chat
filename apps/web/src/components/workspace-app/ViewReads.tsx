import { useAppViewReads, useSettled, type WorkspaceAppLent, type WorkspaceAppViewReadKind } from "@agenteschat/client";
import { VIEW_READ_KINDS, type ViewReadRow, viewReadRow } from "@agenteschat/client/lib/workspace-app-lending";
import {
  Button,
  Card,
  Dialog,
  DialogBody,
  EmptyState,
  FilterToggle,
  Refreshing,
  SearchField,
  Section,
  SettingRow,
  SettingRows,
  Toolbar,
} from "@agenteschat/ui";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ErrorState, LoadingList } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { softBreaks } from "@/lib/soft-breaks";
import "./activity/activity.css";

const KINDS = Object.keys(VIEW_READ_KINDS) as WorkspaceAppViewReadKind[];

/**
 * What an app read in my name, by place and day (ADR 0409 §7, §8): mine alone to see. A read while I was away opens what
 * started it. `asks`: it may read in my name still, so an empty list says that it hasn't; otherwise there is no list.
 */
export function ViewReads({ app, asks }: { app: WorkspaceAppLent["app"]; asks: boolean }) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const [typed, setTyped] = useState("");
  const [kind, setKind] = useState<WorkspaceAppViewReadKind | null>(null);
  const [open, setOpen] = useState<ViewReadRow | null>(null);
  // The list is asked for once the typing pauses.
  const search = useSettled(typed, 300).trim();
  const list = useAppViewReads(org.id, app.id, { kind, search });
  const rows = list.data?.pages.flatMap((page) => page.reads).map((read) => viewReadRow(t, i18n.language, read));
  const narrowed = typed !== "" || search !== "" || kind !== null;
  if (rows?.length === 0 && !narrowed && !asks) return null;
  const title = t("workspaceApps.lending.view.reads");
  const find = t("workspaceApps.lending.view.find");
  return (
    <Section
      title={title}
      info={{ name: t("common.about", { label: title }), text: t("workspaceApps.lending.view.readsHint") }}
    >
      {(narrowed || (rows && rows.length > 1)) && (
        <Toolbar
          label={title}
          search={
            <SearchField
              aria-label={find}
              placeholder={find}
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              onClear={() => setTyped("")}
              clearLabel={t("filters.clearSearch")}
            />
          }
        >
          {KINDS.map((one) => (
            <FilterToggle key={one} pressed={kind === one} onPressedChange={(on) => setKind(on ? one : null)}>
              {t(VIEW_READ_KINDS[one])}
            </FilterToggle>
          ))}
        </Toolbar>
      )}
      {!rows ? (
        list.error ? (
          <ErrorState error={list.error} onRetry={() => void list.refetch()} />
        ) : (
          <LoadingList count={3} avatar={false} />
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
            <Card>
              <SettingRows>
                {rows.map((row) => (
                  <SettingRow
                    key={row.id}
                    title={softBreaks(row.title, "-_")}
                    status={softBreaks(row.lines.join(" · "), "._")}
                    value={row.last}
                    {...(row.facts ? { onOpen: () => setOpen(row) } : {})}
                  />
                ))}
              </SettingRows>
            </Card>
          )}
          {list.hasNextPage && (
            <Button loading={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
              {t("drive.loadMore")}
            </Button>
          )}
        </Refreshing>
      )}
      {open && (
        <Dialog
          open
          size="sm"
          title={softBreaks(open.title, "-_")}
          closeLabel={t("common.close")}
          onOpenChange={(on) => !on && setOpen(null)}
        >
          <DialogBody>
            <dl className="app-act__facts">
              {open.facts?.map(({ key, title, value }) => (
                <div key={key}>
                  <dt>{title}</dt>
                  <dd>{softBreaks(value, "._")}</dd>
                </div>
              ))}
            </dl>
          </DialogBody>
        </Dialog>
      )}
    </Section>
  );
}
