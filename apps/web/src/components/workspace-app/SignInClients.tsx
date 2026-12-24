import {
  ApiError,
  useRemoveSignInClient,
  useSignInClients,
  type WorkspaceAppSignInClient,
  type WorkspaceAppSignInClients,
} from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { signInClientLines, signInClientRemoval } from "@agenteschat/client/lib/workspace-app-sign-in";
import { Button, Card, MenuItem, MoreMenu, Section, SettingRow, SettingRows } from "@agenteschat/ui";
import { Fragment, useState } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";
import { softBreaks } from "@/lib/soft-breaks";
import { useToast } from "@/lib/toast";
import { TakeBack } from "./manage/TakeBack";
import { SignInClientForm } from "./SignInClientForm";

type Wanted = WorkspaceAppSignInClients["wanted"][number];

/**
 * The workspace's Sign-in clients (ADR 0408 §6), for whoever manages its apps: what each outside service knows it by, who
 * added it, and the accounts that stop with it. The services an app signs in at with none saved come first.
 */
export function SignInClients() {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const list = useSignInClients(org.id);
  const remove = useRemoveSignInClient(org.id);
  const [adding, setAdding] = useState<Wanted | null>(null);
  const [changing, setChanging] = useState<WorkspaceAppSignInClient | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const { clients = [], wanted = [] } = list.data ?? {};
  // As it is by now: the count it is removed with is the one on screen.
  const leaving = clients.find(({ id }) => id === removing);
  if (clients.length + wanted.length === 0) return null;
  const title = t("workspaceApps.clients.title");
  const lines = (all: string[]) =>
    all.map((line, i) => (
      <Fragment key={line}>
        {i > 0 && <br />}
        {softBreaks(line, "._-")}
      </Fragment>
    ));
  return (
    <Section title={title} info={{ name: t("common.about", { label: title }), text: t("workspaceApps.clients.hint") }}>
      <Card>
        <SettingRows>
          {wanted.map((one) => (
            <SettingRow
              key={`${one.app.id} ${one.account}`}
              fit
              title={softBreaks(one.host, "._")}
              status={lines([
                t(`workspaceApps.clients.${one.registers ? "wantedItself" : "wanted"}`, { app: one.app.name }),
              ])}
            >
              <Button
                size="sm"
                variant={one.registers ? undefined : "primary"}
                aria-label={`${t("workspaceApps.clients.add")}: ${one.host}`}
                onClick={() => setAdding(one)}
              >
                {t("workspaceApps.clients.add")}
              </Button>
            </SettingRow>
          ))}
          {clients.map((one) => (
            <SettingRow
              key={one.id}
              fit
              title={softBreaks(one.host, "._")}
              status={lines(signInClientLines(t, i18n.language, one))}
            >
              <MoreMenu label={t("connectors.actionsName", { name: one.host })}>
                {!one.registered && (
                  <MenuItem icon="key" onSelect={() => setChanging(one)}>
                    {t("workspaceApps.clients.change")}
                  </MenuItem>
                )}
                <MenuItem danger icon="trash" onSelect={() => setRemoving(one.id)}>
                  {t("workspaceApps.clients.remove")}
                </MenuItem>
              </MoreMenu>
            </SettingRow>
          ))}
        </SettingRows>
      </Card>
      {adding && (
        <SignInClientForm
          service={adding}
          paste={adding.paste}
          app={adding.app}
          of={adding.account}
          onSaved={() => setAdding(null)}
          onClose={() => setAdding(null)}
        />
      )}
      {changing && (
        <SignInClientForm
          service={changing}
          saved={changing}
          onSaved={() => setChanging(null)}
          onClose={() => setChanging(null)}
        />
      )}
      {leaving && (
        <TakeBack
          title={t("workspaceApps.clients.removing", { host: leaving.host })}
          line={signInClientRemoval(t, leaving)}
          action={t("workspaceApps.clients.remove")}
          pending={remove.isPending}
          onConfirm={() =>
            remove.mutate(
              { id: leaving.id, accounts: leaving.accounts },
              {
                onSuccess: () => setRemoving(null),
                onError: (error) => {
                  toast.show(errorText(t, error), "error");
                  // Another account came to use it: the dialog stays, with the count as it is now.
                  if (error instanceof ApiError && error.status === 404) setRemoving(null);
                },
              },
            )
          }
          onClose={() => setRemoving(null)}
        />
      )}
    </Section>
  );
}
