import { useChangeAppAccess, type WorkspaceAppAccess, type WorkspaceAppAccessChange } from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { folded } from "@agenteschat/client/lib/workspace-app-manage";
import {
  dayBars,
  missingPlaces,
  type PlaceRow,
  placeRows,
  searchesRow,
} from "@agenteschat/client/lib/workspace-app-places";
import { sentTo } from "@agenteschat/client/lib/workspace-app-reach";
import { Button, Card, EmptyState, Section, SettingRow, SettingRows, UsageDays } from "@agenteschat/ui";
import { Fragment, useState } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";
import { softBreaks } from "@/lib/soft-breaks";
import { useToast } from "@/lib/toast";
import { SeeAll } from "./manage/SeeAll";
import { TakeBack } from "./manage/TakeBack";
import { RequestDialog } from "./ReachRequest";

/**
 * The places of the workspace an app was given to read or post in (ADR 0409 §6, §10, §14), each with how often it read
 * there, to take back at once. One whose channel turned private gives nothing until a member of it who manages apps lets
 * the app back.
 */
export function ReadPlaces({ access, archived }: { access: WorkspaceAppAccess; archived: boolean }) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const { mutate, isPending, variables } = useChangeAppAccess(org.id, access.app.id);
  const [all, setAll] = useState(false);
  /** The place a dialog asks about: whether it is taken from the app, or the app is let back. */
  const [asking, setAsking] = useState<{ row: PlaceRow; again?: true } | null>(null);
  const [request, setRequest] = useState<string | null>(null);
  const change = (what: WorkspaceAppAccessChange, then: (now: WorkspaceAppAccess) => void) =>
    mutate(what, { onSuccess: then, onError: (error) => toast.show(errorText(t, error), "error") });
  const askFor = (need: string) =>
    change({ placesAgain: [need] }, ({ request, decides }) => {
      if (request && decides) setRequest(request.id);
      else if (request) toast.show(sentTo(t, request.decider));
    });
  // What needs a person comes first, and is never folded away.
  const missing = missingPlaces(t, access);
  const rows = placeRows(t, i18n.language, access);
  const { shown, folds } = folded(rows, all);
  const searches = searchesRow(t, i18n.language, access);
  const title = t("workspaceApps.reach.groups.place");
  const { name } = access.app;
  return (
    <Section title={title} info={{ name: t("common.about", { label: title }), text: t("workspaceApps.reads.hint") }}>
      {rows.length + missing.length === 0 ? (
        <EmptyState size="inline" title={t("workspaceApps.reads.none")} />
      ) : (
        <Card>
          <SettingRows>
            {missing.map((row) => (
              <SettingRow
                key={`missing ${row.need}`}
                fit
                title={softBreaks(row.title, "._")}
                status={t("workspaceApps.reads.missing")}
                value={row.asked ? t("workspaceApps.share.waiting") : undefined}
              >
                {!row.asked && !archived && (
                  <Button
                    size="sm"
                    aria-label={`${t("workspaceApps.versions.ask")}: ${row.title}`}
                    loading={isPending && variables.placesAgain?.includes(row.need)}
                    disabled={isPending}
                    onClick={() => askFor(row.need)}
                  >
                    {t("workspaceApps.versions.ask")}
                  </Button>
                )}
              </SettingRow>
            ))}
            {shown.map((row) => (
              <SettingRow
                key={row.need}
                fit
                title={softBreaks(row.title, "-_")}
                status={row.lines.map((line, i) => (
                  <Fragment key={line}>
                    {i > 0 && <br />}
                    {line}
                  </Fragment>
                ))}
                under={<ReadDays days={row.days} name={row.title} />}
              >
                {row.again && (
                  <Button
                    size="sm"
                    aria-label={`${t("workspaceApps.reads.again")}: ${row.title}`}
                    onClick={() => setAsking({ row, again: true })}
                  >
                    {t("workspaceApps.reads.again")}
                  </Button>
                )}
                <Button
                  size="sm"
                  aria-label={t("workspaceApps.outside.takeBackName", { host: row.title })}
                  onClick={() => setAsking({ row })}
                >
                  {t("workspaceApps.outside.takeBack")}
                </Button>
              </SettingRow>
            ))}
            {searches && (
              <SettingRow
                title={searches.title}
                status={searches.line}
                under={<ReadDays days={searches.days} name={searches.title} />}
              />
            )}
          </SettingRows>
        </Card>
      )}
      {folds && <SeeAll count={rows.length} all={all} onChange={setAll} />}
      {asking && (
        <TakeBack
          title={t(`workspaceApps.reads.${asking.again ? "againAsk" : "asking"}`, { name, place: asking.row.said })}
          line={
            asking.again
              ? t("common.joinSentences", {
                  a: t("workspaceApps.reach.privateLine"),
                  b: t("workspaceApps.reads.againLine"),
                })
              : asking.row.posts
                ? t("common.joinSentences", {
                    a: t("workspaceApps.reads.askingLine"),
                    b: t("workspaceApps.reads.askingPosts"),
                  })
                : t("workspaceApps.reads.askingLine")
          }
          action={t(asking.again ? "workspaceApps.reads.again" : "workspaceApps.outside.takeBack")}
          lets={asking.again}
          pending={isPending}
          onConfirm={() =>
            change(asking.again ? { placesOn: [asking.row.need] } : { placesOut: [asking.row.need] }, () =>
              setAsking(null),
            )
          }
          onClose={() => setAsking(null)}
        />
      )}
      {request && <RequestDialog id={request} onClose={() => setRequest(null)} />}
    </Section>
  );
}

/** Fourteen days as small columns, today last. None while it read nothing: the words beside them say so. */
function ReadDays({ days, name }: { days: readonly number[]; name: string }) {
  const { t } = useTranslation();
  const bars = dayBars(days);
  if (!bars) return null;
  return (
    <UsageDays
      size="sm"
      label={`${t("workspaceApps.reads.days")}: ${name}`}
      days={bars.map((value, i) => ({ key: String(i), parts: [{ key: "reads", value }] }))}
    />
  );
}
