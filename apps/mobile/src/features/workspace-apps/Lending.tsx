import { workspaceAppColor } from "@agenteschat/client/lib/workspace-app-cards";
import {
  type Asked,
  asksNothing,
  type LendingHand,
  type LendRow,
  lendingTitle,
  useLendingAsked,
  useLendingHand,
  useOnceSo,
} from "@agenteschat/client/lib/workspace-app-lending";
import { useIsFocused } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import {
  AppMark,
  Button,
  EmptyState,
  GroupedList,
  GroupedRow,
  type HeaderAction,
  Notice,
  ROW_TILE,
  SkeletonList,
} from "@/ui";
import { router } from "@/ui/navigation";
import { SPACE } from "@/ui/rhythm";
import { appAccountHref } from "../links/logic";
import { Gap, SettingsPage } from "../settings/parts";
import { LoadFailed } from "../shared/FirstUse";
import { useOrgId } from "../shared/hooks";
import { pickOne } from "../shared/PickerSheet";
import { goBack } from "../shared/parts";
import { useAppName, useAppPageHref } from "./account-parts";

type App = { id: string; name: string };

/**
 * What an app asks of the person's own (ADR 0409 §8), the web's card as a screen: where the app's page would be before it
 * opens (`before`), and over it from its strip, the page itself and the person's settings (`only`: the one account, or `THE_VIEW`). It is
 * ours, not the app's: no code of the app runs in it, and what it says of the app is text. `onDone`: they answered.
 */
export function Lending({
  app,
  only,
  before = false,
  actions,
  onDone,
}: {
  app: App;
  only?: string | undefined;
  before?: boolean;
  actions?: HeaderAction[] | undefined;
  /** `at`: the app's page where they sign in to what they just let it hold. */
  onDone: (at?: string | null) => void;
}) {
  const { t } = useTranslation();
  const { asked, error, refetch } = useLendingAsked(useOrgId(), app.id, only);
  const nothing = asked !== undefined && asksNothing(asked);
  useOnceSo(before && nothing, () => onDone());
  if (asked && !nothing) return <Ask app={app} asked={asked} before={before} actions={actions} onDone={onDone} />;
  return (
    <SettingsPage title={app.name} {...(actions ? { actions } : {})}>
      {nothing && !before ? (
        <EmptyState size="inline" title={t("workspaceApps.lending.asksNothing")} />
      ) : error && !asked ? (
        <LoadFailed onRetry={refetch} />
      ) : (
        <SkeletonList rows={3} />
      )}
    </SettingsPage>
  );
}

function Ask({
  app,
  asked,
  before,
  actions,
  onDone,
}: {
  app: App;
  asked: Asked;
  before: boolean;
  actions: HeaderAction[] | undefined;
  onDone: (at?: string | null) => void;
}) {
  const { t } = useTranslation();
  const hand = useLendingHand(t, useOrgId(), app, asked, onDone);
  /** The ones that went to be connected, each on a screen over this one. */
  const [sent, setSent] = useState<string[]>([]);
  const onTop = useIsFocused();
  const isConnected = (name: string) => asked.accounts.find(({ account }) => account === name)?.state === "connected";
  // Back here with all of them connected, or given meanwhile on another device: there is nothing left to ask.
  const over = (sent.length > 0 && sent.every(isConnected)) || (before && hand.settled);
  useOnceSo(onTop && !hand.busy && over, () => onDone(hand.signsAt));
  const allow = async () => {
    const lent = await hand.allow();
    const [first, ...then] = lent.map(({ account }) => account);
    if (first === undefined) return;
    hand.left();
    setSent([first, ...then]);
    const away = lent.filter(({ away }) => away).map(({ account }) => account);
    router.push(appAccountHref(app.id, first, then, away));
  };
  return (
    <SettingsPage
      title={app.name}
      {...(actions ? { actions } : {})}
      locked={hand.busy}
      bottom={
        <View style={styles.buttons}>
          <Button
            variant="primary"
            wide
            label={t("workspaceApps.lending.allow")}
            disabled={hand.count === 0 || hand.busy}
            loading={hand.busy}
            onPress={() => void allow()}
          />
          <Button variant="secondary" wide label={t("talkAsk.notNow")} disabled={hand.busy} onPress={hand.notNow} />
        </View>
      }
    >
      <Gap />
      <GroupedList>
        <GroupedRow
          leading={<AppMark color={workspaceAppColor(app.id)} name={app.name} size={ROW_TILE} />}
          label={lendingTitle(t, app.name, asked)}
          labelLines={0}
          sub={t("workspaceApps.oneOf")}
        />
      </GroupedList>
      <Gap />
      <GroupedList>
        {hand.rows.map((row) => (
          <Row key={row.id} app={app} row={row} hand={hand} />
        ))}
      </GroupedList>
      {hand.failed ? (
        <>
          <Gap />
          <Notice tone="danger" icon="info" style={styles.notice}>
            {hand.failed}
          </Notice>
        </>
      ) : null}
    </SettingsPage>
  );
}

function Row({ app, row, hand }: { app: App; row: LendRow; hand: LendingHand }) {
  const { t } = useTranslation();
  const { id, title, lines, boxed, on, away, history } = row;
  /** One of its two choices of two, as a button that says how it is and opens both. */
  const choice = (said: string, now: boolean, words: (yes: boolean) => string, choose: (yes: boolean) => void) => ({
    label: words(now),
    said,
    disabled: !on,
    onPress: () =>
      void pickOne({
        title: said,
        value: String(now),
        options: [false, true].map((yes) => ({ key: String(yes), label: words(yes) })),
      }).then((picked) => {
        if (picked) choose(picked === "true");
      }),
  });
  return (
    <>
      <GroupedRow
        label={title}
        labelLines={0}
        sub={lines.join("\n")}
        subLines={0}
        {...(boxed ? { checked: on, many: true, onPress: () => hand.tick(id, !on) } : {})}
        action={choice(
          t("workspaceApps.lending.when", { app: app.name, account: title }),
          away,
          (yes) => t(`workspaceApps.lending.${yes ? "away" : "inUse"}`),
          (yes) => hand.choose(id, yes),
        )}
      />
      {history === null ? null : (
        <GroupedRow
          label={t("workspaceApps.reach.howFar", { label: title })}
          labelLines={0}
          action={choice(
            t("workspaceApps.reach.howFar", { label: title }),
            history,
            (yes) => t(`workspaceApps.reach.${yes ? "history" : "fromNow"}`),
            hand.readHistory,
          )}
        />
      )}
    </>
  );
}

/** The same, pushed over the app's page or the person's settings (`/app-lend/<app id>?account=`). */
export function LendingScreen({ app, only }: { app: string; only?: string | undefined }) {
  const name = useAppName(app);
  const pageAt = useAppPageHref(app);
  // Without its name it can't say who asks.
  if (name === null)
    return (
      <SettingsPage title="">
        <SkeletonList rows={3} />
      </SettingsPage>
    );
  return <Lending app={{ id: app, name }} only={only} onDone={(at) => (at ? router.replace(pageAt(at)) : goBack())} />;
}

const styles = StyleSheet.create({
  buttons: { gap: SPACE[2] },
  // The page has the sides already.
  notice: { marginHorizontal: 0 },
});
