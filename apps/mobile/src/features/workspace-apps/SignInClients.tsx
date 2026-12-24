import { useRemoveSignInClient, useSignInClients } from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { signInClientLines, signInClientRemoval } from "@agenteschat/client/lib/workspace-app-sign-in";
import { useTranslation } from "react-i18next";
import { GroupedFooter, GroupedHeader, GroupedList, GroupedRow, useToast } from "@/ui";
import { confirmAction } from "../settings/parts";
import { useOrgId } from "../shared/hooks";

/**
 * The workspace's Sign-in clients (ADR 0408 §6) in Settings › Apps, for whoever manages its apps, as on the web: what each
 * outside service knows it by and the accounts that stop with it. One is added and changed on the web, beside the
 * service's own console; it is removed here too.
 */
export function SignInClients() {
  const { t, i18n } = useTranslation();
  const orgId = useOrgId();
  const toast = useToast();
  const { data } = useSignInClients(orgId);
  const remove = useRemoveSignInClient(orgId);
  const { clients = [], wanted = [] } = data ?? {};
  if (clients.length + wanted.length === 0) return null;
  return (
    <>
      <GroupedHeader>{t("workspaceApps.clients.title")}</GroupedHeader>
      <GroupedList>
        {wanted.map(({ host, app, account, registers }) => (
          <GroupedRow
            key={`${app.id} ${account}`}
            label={host}
            labelLines={0}
            sub={t(`workspaceApps.clients.${registers ? "wantedItself" : "wanted"}`, { app: app.name })}
            subLines={0}
          />
        ))}
        {clients.map((client) => {
          const { id, host, accounts } = client;
          return (
            <GroupedRow
              key={id}
              label={host}
              labelLines={0}
              sub={signInClientLines(t, i18n.language, client).join("\n")}
              subLines={0}
              actions={{
                label: t("connectors.actionsName", { name: host }),
                items: [
                  {
                    icon: "trash",
                    label: t("workspaceApps.clients.remove"),
                    destructive: true,
                    disabled: remove.isPending,
                    onPress: () =>
                      confirmAction({
                        title: t("workspaceApps.clients.removing", { host }),
                        text: signInClientRemoval(t, client),
                        action: t("workspaceApps.clients.remove"),
                        cancel: t("common.cancel"),
                        onConfirm: () =>
                          remove.mutate(
                            { id, accounts },
                            { onError: (error) => toast({ title: errorText(t, error), icon: "x" }) },
                          ),
                      }),
                  },
                ],
              }}
            />
          );
        })}
      </GroupedList>
      <GroupedFooter>{t(`workspaceApps.${wanted.length > 0 ? "signIn.noneWeb" : "clients.hint"}`)}</GroupedFooter>
    </>
  );
}
