import {
  useAppSignInOutcome,
  type WorkspaceAppAccount,
  type WorkspaceAppAccountItem,
  type WorkspaceAppSignInOutcome,
} from "@agenteschat/client";
import { isGone } from "@agenteschat/client/lib/errors";
import {
  type AccountFieldInHand,
  type AccountForm,
  accountAct,
  accountIs,
  accountLine,
  accountWhy,
  checkText,
  fieldLabel,
  heldLines,
  useAccountForm,
  useAppAccount,
} from "@agenteschat/client/lib/workspace-app-accounts";
import { isOwnAccount } from "@agenteschat/client/lib/workspace-app-lending";
import { signsIn } from "@agenteschat/client/lib/workspace-app-sign-in";
import * as DocumentPicker from "expo-document-picker";
import { File } from "expo-file-system";
import { Fragment, type ReactElement, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import {
  Button,
  EmptyState,
  GroupedFooter,
  GroupedHeader,
  GroupedList,
  GroupedRow,
  Notice,
  SkeletonList,
  Text,
} from "@/ui";
import { router } from "@/ui/navigation";
import { SPACE } from "@/ui/rhythm";
import { KeyField } from "../connectors/KeyField";
import { Gap, NEXT_FIELD, SettingsPage, useUnsavedGuard } from "../settings/parts";
import { LoadFailed } from "../shared/FirstUse";
import { useOrgId } from "../shared/hooks";
import { pickOne } from "../shared/PickerSheet";
import { goBack, successHaptic } from "../shared/parts";
import { InputField } from "../vault/parts";
import { Settled, useAppName, useAppPageHref, useAskFor } from "./account-parts";
import { Lending } from "./Lending";
import { SignInAccount } from "./SignInAccount";

/**
 * An account a Workspace app uses (ADR 0408 §7), the web's dialog as a screen: opened from the app's manage page, its card
 * in the chat, its own page and right after its approval. What is typed goes from here to the server, and into no web view.
 */
export function ConnectAccountScreen({
  app,
  account: name,
  then = [],
  away,
  signedIn,
}: {
  app: string;
  account: string;
  then?: string[];
  /** Of the person's own: which they lend also when they are away. Undefined: they weren't asked yet. */
  away?: string[] | undefined;
  /** A sign-in at its service that came back to the app after it was closed. */
  signedIn?: string;
}) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const appName = useAppName(app);
  const pageAt = useAppPageHref(app);
  const { account, error, isFetching, refetch } = useAppAccount(orgId, app, name);
  const back = useAppSignInOutcome(orgId, signedIn ?? "", signedIn !== undefined);
  // Just approved: what was read before says it can't be connected yet.
  const waits = appName === null || back.isLoading || (isFetching && !account?.mayConnect);
  // One of their own that they don't lend is asked for first (ADR 0409 §8). As it was opened: the answer changes that.
  const [asks, setAsks] = useState<boolean | null>(null);
  if (!waits && account && asks === null)
    setAsks(isOwnAccount(account) && account.state === "not_connected" && !away && signedIn === undefined);
  if (!waits && account && asks)
    return (
      <Lending
        app={{ id: app, name: appName }}
        only={name}
        onDone={(at) => (at ? router.replace(pageAt(at)) : goBack())}
      />
    );
  if (!waits && account)
    return <Opened app={{ id: app, name: appName }} account={account} then={then} away={away} outcome={back.data} />;
  return (
    <SettingsPage title={t("workspaceApps.reach.groups.account")}>
      {error && !isGone(error) ? (
        <LoadFailed onRetry={() => void refetch()} />
      ) : error || !waits ? (
        <EmptyState size="inline" title={t("errors.said.gone")} />
      ) : (
        <SkeletonList rows={3} />
      )}
    </SettingsPage>
  );
}

/** What comes after it, and how the person's own are lent. */
interface Then {
  then: string[];
  away: string[] | undefined;
}
interface Shown {
  app: { id: string; name: string };
  account: WorkspaceAppAccount;
}

function Opened({ outcome, ...on }: Shown & Then & { outcome: WorkspaceAppSignInOutcome | undefined }) {
  // As it was opened: one they fill in stays theirs to finish, whatever anyone else does meanwhile.
  const [fills] = useState(on.account.mayConnect);
  const { account } = on;
  if (fills && account.held) return <OnPage app={on.app} account={account} />;
  if (fills && signsIn(account)) return <SignInAccount {...on} account={account} outcome={outcome} />;
  return fills ? <Fill {...on} /> : <Look app={on.app} account={account} />;
}

/** One the app signs in to by itself (ADR 0408 §8): there is nothing to fill in here, and a page of the app's asks the rest. */
function OnPage({ app, account }: Shown) {
  const { t } = useTranslation();
  const pageAt = useAppPageHref(app.id);
  const act = accountAct(account);
  return (
    <SettingsPage
      title={t(`workspaceApps.accounts.title.${act}`, { account: account.account })}
      subtitle={accountLine(t, app.name, account)}
      bottom={
        <Button
          variant="primary"
          wide
          wrap
          label={t("workspaceApps.accounts.openPage")}
          onPress={() => router.replace(pageAt(account.held?.at ?? null))}
        />
      }
    >
      <Gap />
      <Notice icon={account.state === "connected" ? "check" : "info"} style={styles.notice}>
        {[accountIs(t, account), accountWhy(t, account), t("workspaceApps.accounts.onPage")].filter(Boolean).join("\n")}
      </Notice>
    </SettingsPage>
  );
}

/** How an account stands, for whoever may not connect it. */
function Look({ app, account }: Shown) {
  const { t } = useTranslation();
  const askFor = useAskFor();
  const { ask, state } = account;
  return (
    <SettingsPage
      title={account.account}
      subtitle={accountLine(t, app.name, account)}
      bottom={ask ? <Button variant="primary" wide wrap {...askFor(ask)} /> : undefined}
    >
      <Gap />
      <Notice icon={state === "connected" ? "check" : "info"} style={styles.notice}>
        {[
          accountIs(t, account),
          accountWhy(t, account) ?? (account.approved ? null : t("workspaceApps.accounts.waits")),
        ]
          .filter(Boolean)
          .join("\n")}
      </Notice>
      {!ask && !account.mayDisconnect ? <GroupedFooter>{t("workspaceApps.reach.askManager")}</GroupedFooter> : null}
    </SettingsPage>
  );
}

function Fill({ app, account, then, away }: Shown & Then) {
  const { t, i18n } = useTranslation();
  const hand = useAccountForm(t, useOrgId(), app.id, account, away?.includes(account.account));
  const { form, done, failed, busy, count, total, asRows } = hand;
  // What it was opened for: it is connected by the time that worked.
  const [act] = useState(() => accountAct(account));
  const why = accountWhy(t, account);
  const leave = useUnsavedGuard(hand.isChanged && !done);
  const title = t(`workspaceApps.accounts.title.${act}`, { account: account.account });
  const press = async (how: () => Promise<boolean>) => {
    if (await how()) successHaptic();
  };
  if (done || !form)
    return (
      <Settled
        app={app.id}
        title={title}
        account={done ?? account}
        then={done ? then : []}
        away={away}
        isDone={!!done}
        onLeave={leave}
      />
    );
  return (
    <SettingsPage
      title={title}
      subtitle={accountLine(t, app.name, account)}
      locked={busy}
      toolbar
      bottom={
        <View style={styles.buttons}>
          <Button
            variant="primary"
            wide
            label={failed && hand.ready ? t("common.retry") : t(`workspaceApps.accounts.act.${act}`)}
            disabled={busy || !hand.ready}
            loading={busy && !hand.unchecked}
            onPress={() => void press(hand.connect)}
          />
          {failed?.check ? (
            <Button
              variant="secondary"
              wide
              wrap
              label={t("workspaceApps.accounts.without")}
              disabled={busy || !hand.ready}
              loading={hand.unchecked}
              onPress={() => void press(hand.connectUnchecked)}
            />
          ) : null}
        </View>
      }
    >
      {why ? (
        <>
          <Gap />
          <Notice icon="info" style={styles.notice}>
            {why}
          </Notice>
        </>
      ) : null}
      {hand.items.length > 0 ? (
        <>
          <Gap />
          <GroupedList>
            <PickRow label={t("workspaceApps.accounts.fill")} items={hand.items} onPick={hand.fill} />
          </GroupedList>
        </>
      ) : null}
      {asRows ? (
        <>
          <Gap />
          <GroupedList>
            {hand.fields.flatMap((field) => fieldRows({ field, hand, t, locale: i18n.language }))}
          </GroupedList>
        </>
      ) : (
        hand.fields.map((field) => (
          <Fragment key={field.name}>
            <GroupedHeader {...readsHint(t, field)}>{fieldLabel(field)}</GroupedHeader>
            <GroupedList>{fieldBox({ field, hand, t })}</GroupedList>
            {field.readable ? <GroupedFooter>{t("workspaceApps.accounts.readable")}</GroupedFooter> : null}
            {field.kind === "certificate" ? <GroupedFooter>{t("workspaceApps.accounts.signs")}</GroupedFooter> : null}
          </Fragment>
        ))
      )}
      {failed ? (
        <>
          <Gap />
          <Notice tone="danger" icon="info" style={styles.notice}>
            {failed.check
              ? [checkText(t, failed.check), failed.check.said].filter(Boolean).join("\n")
              : (failed.error ?? "")}
          </Notice>
        </>
      ) : null}
      <Text variant="footnote" tone="muted" style={styles.count}>
        {t("workspaceApps.accounts.set", { count, total })}
      </Text>
    </SettingsPage>
  );
}

type T = ReturnType<typeof useTranslation>["t"];
interface FieldPart {
  field: AccountFieldInHand;
  hand: AccountForm;
  t: T;
}

/** What there is to know of a field whose value the app's code gets. */
const readsHint = (t: T, field: AccountFieldInHand) =>
  field.readable
    ? {
        hint: {
          name: t("common.about", { label: fieldLabel(field) }),
          text: t("workspaceApps.accounts.readableHint"),
        },
      }
    : {};

/** What a field is to hold: typed, or a Vault item picked under it. The rows of a list, which draws the lines between. */
function fieldBox({ field, hand, t }: FieldPart): ReactElement[] {
  const { name, item, items, value, kind } = field;
  const label = fieldLabel(field);
  if (kind === "certificate") return certificateBox({ field, hand, t });
  if (item)
    return [
      <GroupedRow
        key={`${name} item`}
        icon="key"
        label={t("workspaceApps.accounts.fromVault", { title: item.title })}
        labelLines={0}
        action={{
          label: t("workspaceApps.accounts.typeIt"),
          said: `${t("workspaceApps.accounts.typeIt")}: ${label}`,
          onPress: () => hand.use(name, null),
        }}
      />,
    ];
  const set = (now: string) => hand.type(name, now);
  return [
    kind === "secret" ? (
      <KeyField key={`${name} value`} label={label} value={value} onChange={set} onSubmit={() => {}} />
    ) : (
      <InputField
        key={`${name} value`}
        label={label}
        value={value}
        onChange={set}
        autoCapitalize="none"
        {...NEXT_FIELD}
      />
    ),
    ...(items.length > 0
      ? [
          <PickRow
            key={`${name} pick`}
            label={t("workspaceApps.accounts.use")}
            of={label}
            items={items}
            onPick={(one) => hand.use(name, one)}
          />,
        ]
      : []),
  ];
}

/** A certificate's file, its name once it is picked, and the password that opens it. */
function certificateBox({ field, hand, t }: FieldPart): ReactElement[] {
  const { name, file, value } = field;
  const label = fieldLabel(field);
  const pick = async () => {
    const res = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true, multiple: false });
    const picked = res.canceled ? null : res.assets[0];
    if (!picked) return;
    const { uri, name: called, size = 0 } = picked;
    await hand.pickFile(name, { name: called, size, base64: () => new File(uri).base64() });
  };
  const change = t("plugins.flow.changeFile");
  return [
    file ? (
      <GroupedRow
        key={`${name} file`}
        icon="file"
        label={file}
        labelLines={0}
        action={{ label: change, said: `${change}: ${label}`, onPress: () => void pick() }}
      />
    ) : (
      <GroupedRow
        key={`${name} file`}
        icon="file"
        label={t("plugins.flow.chooseFile")}
        labelLines={0}
        accent
        onPress={() => void pick()}
      />
    ),
    <KeyField
      key={`${name} password`}
      label={`${t("workspaceApps.accounts.filePassword")}: ${label}`}
      placeholder={t("workspaceApps.accounts.filePassword")}
      value={value}
      onChange={(now) => hand.typePassword(name, now)}
      onSubmit={() => {}}
    />,
  ];
}

/** A field of an account filled in before: what it holds, and under it its box once it is to hold something else. */
function fieldRows({ field, hand, t, locale }: FieldPart & { locale: string }): ReactElement[] {
  const { name, kept, readable } = field;
  const label = fieldLabel(field);
  const isOpen = hand.open === name;
  const act = t(`workspaceApps.accounts.${isOpen ? "keep" : "change"}`);
  return [
    <GroupedRow
      key={name}
      label={label}
      labelLines={0}
      sub={[...heldLines(t, locale, field), ...(readable ? [t("workspaceApps.accounts.readable")] : [])].join("\n")}
      subLines={0}
      {...(!isOpen || kept
        ? {
            action: {
              label: act,
              said: `${act}: ${label}`,
              onPress: () => {
                if (isOpen) hand.type(name, "");
                hand.setOpen(isOpen ? null : name);
              },
            },
          }
        : {})}
    />,
    ...(isOpen ? fieldBox({ field, hand, t }) : []),
  ];
}

/** Opens the Vault items there are to pick from. */
function PickRow({
  label,
  of,
  items,
  onPick,
}: {
  label: string;
  /** The field it is for, where it is one's. */
  of?: string;
  items: WorkspaceAppAccountItem[];
  onPick: (item: WorkspaceAppAccountItem) => void;
}) {
  const { t } = useTranslation();
  const pick = async () => {
    const picked = await pickOne({
      title: of ? `${label}: ${of}` : label,
      search: true,
      options: items.map((item) => ({
        key: item.id,
        label: item.title,
        labelLines: 0,
        sub: item.username ?? undefined,
        section: t(item.personal ? "mobile.vault.tab.personal" : "mobile.vault.tab.team"),
      })),
    });
    const item = items.find(({ id }) => id === picked);
    if (item) onPick(item);
  };
  return <GroupedRow icon="key" label={label} labelLines={0} accent onPress={() => void pick()} />;
}

const styles = StyleSheet.create({
  buttons: { gap: SPACE[2] },
  // The page has the sides already.
  notice: { marginHorizontal: 0 },
  count: { paddingTop: SPACE[3], textAlign: "center" },
});
