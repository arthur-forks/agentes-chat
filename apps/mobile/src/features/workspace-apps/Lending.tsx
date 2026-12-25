import { useWorkspaceAppAccounts } from "@agenteschat/client";
import { workspaceAppColor } from "@agenteschat/client/lib/workspace-app-cards";
import {
  askedOwn,
  type LendingHand,
  type LendRow,
  lendingTitle,
  type OwnAccount,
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
 * opens (`before`), and over it from its strip, the page itself and the person's settings (`only`: the one account). It is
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
  const { data, error, refetch } = useWorkspaceAppAccounts(useOrgId(), app.id);
  const asked = askedOwn(data).filter(({ account }) => only === undefined || account === only);
  const nothing = Boolean(data) && asked.length === 0;
  useOnceSo(before && nothing, () => onDone());
  if (asked.length > 0) return <Ask app={app} accounts={asked} before={before} actions={actions} onDone={onDone} />;
  return (
    <SettingsPage title={app.name} {...(actions ? { actions } : {})}>
      {nothing && !before ? (
        <EmptyState size="inline" title={t("workspaceApps.lending.asksNothing")} />
      ) : error && !data ? (
        <LoadFailed onRetry={() => void refetch()} />
      ) : (
        <SkeletonList rows={3} />
      )}
    </SettingsPage>
  );
}

function Ask({
  app,
  accounts,
  before,
  actions,
  onDone,
}: {
  app: App;
  accounts: OwnAccount[];
  before: boolean;
  actions: HeaderAction[] | undefined;
  onDone: (at?: string | null) => void;
}) {
  const { t } = useTranslation();
  const hand = useLendingHand(t, useOrgId(), app, accounts, onDone);
  /** The ones that went to be connected, each on a screen over this one. */
  const [sent, setSent] = useState<string[]>([]);
  const onTop = useIsFocused();
  const isConnected = (name: string) => accounts.find(({ account }) => account === name)?.state === "connected";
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
          label={lendingTitle(t, app.name, accounts.length)}
          labelLines={0}
          sub={t("workspaceApps.oneOf")}
        />
      </GroupedList>
      <Gap />
      <GroupedList>
        {hand.rows.map((row) => (
          <Row key={row.account.account} app={app} row={row} hand={hand} />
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

function Row({ app, row: { account, lines, boxed, on, away }, hand }: { app: App; row: LendRow; hand: LendingHand }) {
  const { t } = useTranslation();
  const name = account.account;
  const words = (whenAway: boolean) => t(`workspaceApps.lending.${whenAway ? "away" : "inUse"}`);
  const said = t("workspaceApps.lending.when", { app: app.name, account: name });
  const pick = async () => {
    const picked = await pickOne({
      title: said,
      value: String(away),
      options: [false, true].map((level) => ({ key: String(level), label: words(level) })),
    });
    if (picked) hand.choose(name, picked === "true");
  };
  return (
    <GroupedRow
      label={name}
      labelLines={0}
      sub={lines.join("\n")}
      subLines={0}
      {...(boxed ? { checked: on, many: true, onPress: () => hand.tick(name, !on) } : {})}
      action={{ label: words(away), said, disabled: !on, onPress: () => void pick() }}
    />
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
