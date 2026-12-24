import {
  useDecideWebhook,
  useWebhookSecrets,
  useWorkspaceAppAccess,
  useWorkspaceAppWebhook,
  useWorkspaceAppWebhookCalls,
  type WorkspaceAppCallsDecision,
  type WorkspaceAppWebhook,
} from "@agenteschat/client";
import { errorText, isGone } from "@agenteschat/client/lib/errors";
import {
  callErrorsLeftOut,
  callRow,
  haltedRows,
  hasMoreHalted,
  madeSecret,
  missingWebhook,
  webhookActs,
  webhookFacts,
  webhookStands,
} from "@agenteschat/client/lib/workspace-app-webhooks";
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
  useToast,
} from "@/ui";
import { router } from "@/ui/navigation";
import { SPACE } from "@/ui/rhythm";
import { appRequestHref } from "../links/logic";
import { CommandBlock, confirmAction, Gap, SettingsPage } from "../settings/parts";
import { LoadFailed } from "../shared/FirstUse";
import { useOrgId } from "../shared/hooks";
import { Outsider } from "./ActivityParts";
import { useChange } from "./AppReach";

/**
 * One address outside services call an app at (ADR 0406 §10), as the web's page: what waits for a person, its address
 * behind a tap, how a call is checked, and the record of its calls. Another address is made on the web alone.
 */
export function AppWebhookScreen({ app, webhook }: { app: string; webhook: string }) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const { data: hook, error, refetch } = useWorkspaceAppWebhook(orgId, app, webhook);
  const calls = useWorkspaceAppWebhookCalls(orgId, app, webhook);
  return (
    <SettingsPage
      title={webhook}
      subtitle={hook && t("workspaceApps.webhooks.of", { app: hook.app.name })}
      onRefresh={() => Promise.all([refetch(), calls.refetch()])}
    >
      {hook ? (
        <>
          <Stands hook={hook} />
          {callErrorsLeftOut(
            hook,
            calls.data?.pages.flatMap((page) => page.calls),
          ) ? (
            <Outsider app={hook.app.id} />
          ) : null}
          <HaltedCalls hook={hook} />
          <AddressAndCheck hook={hook} />
          <Calls hook={hook} />
          <Allowed hook={hook} />
        </>
      ) : isGone(error) ? (
        <EmptyState size="inline" title={t("errors.said.gone")} />
      ) : error ? (
        <LoadFailed onRetry={() => void refetch()} />
      ) : (
        <SkeletonList rows={6} />
      )}
    </SettingsPage>
  );
}

interface Hooked {
  hook: WorkspaceAppWebhook;
}

function useFailed() {
  const { t } = useTranslation();
  const toast = useToast();
  return (error: unknown) => toast({ title: errorText(t, error), icon: "x" });
}

/** Why its calls are kept or turned away, and the way on where its calls kept failing. */
function Stands({ hook }: Hooked) {
  const { t } = useTranslation();
  const toast = useToast();
  const failed = useFailed();
  const { app, webhook } = hook;
  const { mutate, isPending } = useDecideWebhook(useOrgId(), app.handle, webhook);
  const stands = webhookStands(t, hook);
  if (!stands) return null;
  const resume = () =>
    mutate("resume", {
      onSuccess: () => toast({ title: t("workspaceApps.webhooks.resumed", { webhook }), icon: "check" }),
      onError: failed,
    });
  return (
    <Notice
      icon={hook.standing.state === "archived" ? "archive" : stands.resumes ? "pause" : "info"}
      style={styles.notice}
      {...(stands.resumes
        ? { action: { label: t("workspaceApps.act.resume"), loading: isPending, onPress: resume } }
        : {})}
    >
      <Text variant="footnote">{stands.text}</Text>
    </Notice>
  );
}

/** Its calls that wait for a person, by what went wrong: each group, and all of them, handled again or dropped. */
function HaltedCalls({ hook }: Hooked) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const failed = useFailed();
  const { mutate, isPending } = useDecideWebhook(useOrgId(), hook.app.handle, hook.webhook);
  if (hook.halted.count === 0) return null;
  const rows = haltedRows(t, i18n.language, hook);
  const may = webhookActs(hook);
  const together = rows.length > 1 || hasMoreHalted(hook);
  const words = (key: "retry" | "retryAll" | "discard" | "discardAll") => t(`workspaceApps.webhooks.waits.${key}`);
  const decide = (decision: WorkspaceAppCallsDecision) =>
    mutate(decision, {
      onSuccess: (count) =>
        toast({
          title: t(`workspaceApps.webhooks.waits.${decision.act === "retry" ? "retried" : "discarded"}`, { count }),
          icon: "check",
        }),
      onError: failed,
    });
  const drop = (count: number, what?: string) =>
    confirmAction({
      title: t("workspaceApps.webhooks.waits.asking", { count }),
      text: t("workspaceApps.webhooks.waits.askingLine"),
      action: words("discard"),
      cancel: t("common.cancel"),
      onConfirm: () => decide({ act: "discard", what }),
    });
  const title = t("workspaceApps.webhooks.waits.title");
  return (
    <>
      <GroupedHeader hint={{ name: t("common.about", { label: title }), text: t("workspaceApps.webhooks.waits.hint") }}>
        {title}
      </GroupedHeader>
      <GroupedList>
        {rows.map((row) => (
          <GroupedRow
            key={row.what}
            label={row.title}
            labelLines={0}
            sub={row.line}
            subLines={0}
            {...(may.retries
              ? {
                  action: {
                    label: words("retry"),
                    said: `${words("retry")}: ${row.title}`,
                    disabled: isPending,
                    onPress: () => decide({ act: "retry", what: row.what }),
                  },
                }
              : {})}
            {...(may.discards
              ? {
                  actions: {
                    label: t("connectors.actionsName", { name: row.title }),
                    items: [
                      {
                        icon: "trash" as const,
                        label: words("discard"),
                        destructive: true,
                        disabled: isPending,
                        onPress: () => drop(row.count, row.what),
                      },
                    ],
                  },
                }
              : {})}
          />
        ))}
        {together && may.retries ? (
          <GroupedRow label={words("retryAll")} accent disabled={isPending} onPress={() => decide({ act: "retry" })} />
        ) : null}
        {together && may.discards ? (
          <GroupedRow label={words("discardAll")} danger disabled={isPending} onPress={() => drop(hook.halted.count)} />
        ) : null}
      </GroupedList>
      {hasMoreHalted(hook) ? <GroupedFooter>{t("workspaceApps.webhooks.waits.more")}</GroupedFooter> : null}
    </>
  );
}

/** Its address, hidden until a person asks for it, and how agentes.chat checks who calls, as the live Version declares. */
function AddressAndCheck({ hook }: Hooked) {
  const { t, i18n } = useTranslation();
  const failed = useFailed();
  const { data: address, mutate, isPending } = useWebhookSecrets(useOrgId(), hook.app.handle, hook.webhook);
  const facts = webhookFacts(t, i18n.language, hook);
  const { opens } = webhookActs(hook);
  if (facts.length === 0 && !opens) return null;
  return (
    <>
      <GroupedHeader>{t("workspaceApps.webhooks.check.title")}</GroupedHeader>
      {opens ? (
        <>
          {address ? (
            <CommandBlock command={address} copiedTitle={t("workspaceApps.webhooks.address.copied")} sensitive />
          ) : (
            <GroupedList>
              <GroupedRow
                label={t("workspaceApps.webhooks.address.show")}
                accent
                disabled={isPending}
                onPress={() => mutate("address", { onError: failed })}
              />
            </GroupedList>
          )}
          <GroupedFooter>{t("workspaceApps.webhooks.address.hint")}</GroupedFooter>
          <Gap />
        </>
      ) : null}
      {facts.length > 0 ? (
        <GroupedList>
          {facts.map(({ key, title, value, lines }) => (
            <GroupedRow
              key={key}
              label={title}
              labelLines={0}
              {...(value ? { value, wholeValue: true } : {})}
              {...(lines ? { sub: lines.join("\n"), subLines: 0 } : {})}
            />
          ))}
        </GroupedList>
      ) : null}
      <MadeSecret hook={hook} />
    </>
  );
}

/** The secret agentes.chat makes and the service signs with, where it is the one who does. It is shown this once. */
function MadeSecret({ hook }: Hooked) {
  const { t, i18n } = useTranslation();
  const failed = useFailed();
  const { data: secret, mutate, isPending } = useWebhookSecrets(useOrgId(), hook.app.handle, hook.webhook);
  const made = madeSecret(t, i18n.language, hook);
  if (!made) return null;
  const make = () => mutate("secret", { onError: failed });
  const ask = () =>
    confirmAction({
      title: t("workspaceApps.webhooks.check.asking", { webhook: hook.webhook }),
      text: t("workspaceApps.webhooks.check.askingLine"),
      action: t("workspaceApps.webhooks.check.replace"),
      cancel: t("common.cancel"),
      onConfirm: make,
    });
  return (
    <>
      <GroupedHeader>{t("workspaceApps.webhooks.check.secret")}</GroupedHeader>
      {webhookActs(hook).opens ? (
        <GroupedList>
          <GroupedRow label={made.act} accent disabled={isPending} onPress={made.asks ? ask : make} />
        </GroupedList>
      ) : null}
      <GroupedFooter>{made.text}</GroupedFooter>
      {secret ? (
        <>
          <GroupedFooter>{t("workspaceApps.webhooks.check.once")}</GroupedFooter>
          <Gap />
          <CommandBlock command={secret} copiedTitle={t("workspaceApps.webhooks.check.copied")} sensitive />
        </>
      ) : null}
    </>
  );
}

const TONES = { success: "ok", danger: "danger", warning: "amber", neutral: "ink" } as const;

/** The record of its calls, the newest first: when, what became of each, and why. Never what one brought. */
function Calls({ hook }: Hooked) {
  const { t, i18n } = useTranslation();
  const list = useWorkspaceAppWebhookCalls(useOrgId(), hook.app.handle, hook.webhook);
  const calls = list.data?.pages.flatMap((page) => page.calls);
  return (
    <>
      <GroupedHeader>{t("workspaceApps.webhooks.calls.title")}</GroupedHeader>
      {!calls ? (
        list.error ? (
          <LoadFailed onRetry={() => void list.refetch()} />
        ) : (
          <SkeletonList rows={4} />
        )
      ) : calls.length === 0 ? (
        <EmptyState size="inline" title={t("workspaceApps.webhooks.calls.none")} />
      ) : (
        <GroupedList>
          {calls.map((call) => {
            const { id, when, state, tone, facts, why } = callRow(t, i18n.language, call);
            return (
              <GroupedRow
                key={id}
                label={when}
                labelLines={0}
                {...(state ? { value: state, valueTone: TONES[tone], wholeValue: true } : {})}
                sub={why ? `${facts}\n${why}` : facts}
                subLines={0}
              />
            );
          })}
        </GroupedList>
      )}
      {hook.waiting > 0 ? (
        <GroupedFooter>{t("workspaceApps.webhooks.waiting", { count: hook.waiting })}</GroupedFooter>
      ) : null}
      {list.hasNextPage ? (
        <View style={styles.more}>
          <Button
            variant="secondary"
            wide
            label={t("workspaceApps.webhooks.calls.older")}
            loading={list.isFetchingNextPage}
            onPress={() => void list.fetchNextPage()}
          />
        </View>
      ) : null}
    </>
  );
}

/** Whether outside services may call it: taken back here, and asked for again where the live Version still has it. */
function Allowed({ hook: { app, webhook, approvedAt, standing } }: Hooked) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const access = useWorkspaceAppAccess(orgId, app.id).data;
  const { takeBack, askAgain, isPending } = useChange(app.id);
  const missing = access && missingWebhook(access, webhook);
  const request = missing?.asked ? access?.request : null;
  if (standing.state === "archived" || !(approvedAt || missing)) return null;
  return (
    <>
      <Gap />
      <GroupedList>
        {approvedAt ? (
          <GroupedRow
            label={t("workspaceApps.outside.takeBack")}
            danger
            disabled={isPending}
            onPress={() =>
              takeBack(
                t("workspaceApps.webhooks.asking", { name: app.name, webhook }),
                t("workspaceApps.webhooks.askingLine"),
                { webhooksOut: [webhook] },
              )
            }
          />
        ) : request ? (
          <GroupedRow
            label={t("workspaceApps.reach.see")}
            chevron
            onPress={() => router.push(appRequestHref(request.id))}
          />
        ) : (
          <GroupedRow
            label={t("workspaceApps.versions.ask")}
            accent
            disabled={isPending}
            onPress={() => askAgain({ webhooksAgain: [webhook] })}
          />
        )}
      </GroupedList>
    </>
  );
}

const styles = StyleSheet.create({
  more: { marginTop: SPACE[3] },
  notice: { marginTop: SPACE[3] },
});
