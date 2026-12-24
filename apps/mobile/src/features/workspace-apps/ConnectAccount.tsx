import {
  useWorkspaceAppAccess,
  useWorkspaceApps,
  type WorkspaceAppAccount,
  type WorkspaceAppAccountItem,
} from "@agenteschat/client";
import { isGone } from "@agenteschat/client/lib/errors";
import { joinNames } from "@agenteschat/client/lib/format";
import {
  type AccountFieldInHand,
  type AccountForm,
  accountAct,
  accountIs,
  accountWhy,
  checkText,
  fieldLabel,
  keptText,
  useAccountForm,
  useAppAccount,
} from "@agenteschat/client/lib/workspace-app-accounts";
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
import { KeyField } from "../connectors/ConnectForm";
import { appAccountHref } from "../links/logic";
import { useOpenDm } from "../new/useOpenDm";
import { Gap, NEXT_FIELD, SettingsPage, useUnsavedGuard } from "../settings/parts";
import { LoadFailed } from "../shared/FirstUse";
import { useOrgId } from "../shared/hooks";
import { pickOne } from "../shared/PickerSheet";
import { goBack, successHaptic } from "../shared/parts";
import { InputField } from "../vault/parts";

/** To the conversation with whoever an account is asked of. */
export function useAskFor() {
  const { t } = useTranslation();
  const openDm = useOpenDm();
  return (ask: NonNullable<WorkspaceAppAccount["ask"]>) => ({
    label: t("workspaceApps.reach.ask", { name: ask.name }),
    onPress: () => void openDm({ userId: ask.id }),
  });
}

/** An app's name for whoever has it in their list or looks after it. Null: it is being read. */
function useAppName(app: string) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const list = useWorkspaceApps(orgId);
  const mine = list.data?.apps.find(({ id }) => id === app);
  const access = useWorkspaceAppAccess(orgId, app, !list.isPending && !mine);
  const name = mine?.name ?? access.data?.app.name;
  return name ?? (access.isError ? t("workspaceApps.one") : null);
}

/**
 * An account a Workspace app uses (ADR 0408 §7), the web's dialog as a screen: opened from the app's manage page, its card
 * in the chat, its own page and right after its approval. What is typed goes from here to the server, and into no web view.
 */
export function ConnectAccountScreen({
  app,
  account: name,
  then = [],
}: {
  app: string;
  account: string;
  then?: string[];
}) {
  const { t } = useTranslation();
  const appName = useAppName(app);
  const { account, error, isFetching, refetch } = useAppAccount(useOrgId(), app, name);
  // Just approved: what was read before says it can't be connected yet.
  const waits = appName === null || (isFetching && !account?.mayConnect);
  if (!waits && account) return <Opened app={{ id: app, name: appName }} account={account} then={then} />;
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

interface Shown {
  app: { id: string; name: string };
  account: WorkspaceAppAccount;
}

function Opened({ then, ...shown }: Shown & { then: string[] }) {
  // As it was opened: one they fill in stays theirs to finish, whatever anyone else does meanwhile.
  const [fills] = useState(shown.account.mayConnect);
  return fills ? <Fill {...shown} then={then} /> : <Look {...shown} />;
}

/** How an account stands, for whoever may not connect it. */
function Look({ app, account }: Shown) {
  const { t } = useTranslation();
  const askFor = useAskFor();
  const { ask, state } = account;
  return (
    <SettingsPage
      title={account.account}
      subtitle={t("workspaceApps.accounts.line", { app: app.name, hosts: joinNames(account.hosts, t) })}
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

function Fill({ app, account, then }: Shown & { then: string[] }) {
  const { t } = useTranslation();
  const hand = useAccountForm(t, useOrgId(), app.id, account);
  const { form, done, failed, busy, count, total, asRows } = hand;
  // What it was opened for: it is connected by the time that worked.
  const [act] = useState(() => accountAct(account));
  const why = accountWhy(t, account);
  const leave = useUnsavedGuard(hand.isChanged && !done);
  const title = t(`workspaceApps.accounts.title.${act}`, { account: account.account });
  const press = async (how: () => Promise<boolean>) => {
    if (await how()) successHaptic();
  };
  if (done || !form) {
    const [next, ...rest] = done ? then : [];
    const now = done ?? account;
    return (
      <SettingsPage
        title={title}
        bottom={
          <Button
            variant="primary"
            wide
            label={t(done ? "connectFlow.done.ok" : "common.close")}
            onPress={() => {
              leave();
              if (next === undefined) goBack();
              else router.replace(appAccountHref(app.id, next, rest));
            }}
          />
        }
      >
        <Gap />
        <Notice icon={now.state === "connected" ? "check" : "info"} style={styles.notice}>
          {accountIs(t, now)}
        </Notice>
      </SettingsPage>
    );
  }
  return (
    <SettingsPage
      title={title}
      subtitle={t("workspaceApps.accounts.line", { app: app.name, hosts: joinNames(account.hosts, t) })}
      locked={busy}
      toolbar
      bottom={
        <View style={styles.buttons}>
          <Button
            variant="primary"
            wide
            label={failed ? t("common.retry") : t(`workspaceApps.accounts.act.${act}`)}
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
          <GroupedList>{hand.fields.flatMap((field) => fieldRows({ field, hand, t }))}</GroupedList>
        </>
      ) : (
        hand.fields.map((field) => (
          <Fragment key={field.name}>
            <GroupedHeader {...readsHint(t, field)}>{fieldLabel(field)}</GroupedHeader>
            <GroupedList>{fieldBox({ field, hand, t })}</GroupedList>
            {field.readable ? <GroupedFooter>{t("workspaceApps.accounts.readable")}</GroupedFooter> : null}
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

/** A field of an account filled in before: what it holds, and under it its box once it is to hold something else. */
function fieldRows({ field, hand, t }: FieldPart): ReactElement[] {
  const { name, kept, item, isChanged, readable } = field;
  const label = fieldLabel(field);
  const isOpen = hand.open === name;
  const holds = item
    ? t("workspaceApps.accounts.fromVault", { title: item.title })
    : isChanged
      ? t("workspaceApps.accounts.new")
      : kept
        ? keptText(t, kept)
        : t("workspaceApps.accounts.empty");
  const act = t(`workspaceApps.accounts.${isOpen ? "keep" : "change"}`);
  return [
    <GroupedRow
      key={name}
      label={label}
      labelLines={0}
      sub={[holds, ...(readable ? [t("workspaceApps.accounts.readable")] : [])].join("\n")}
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
