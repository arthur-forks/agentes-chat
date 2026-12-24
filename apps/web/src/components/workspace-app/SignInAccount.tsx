import type { WorkspaceAppAccount, WorkspaceAppSignInOutcome } from "@agenteschat/client";
import { joinNames } from "@agenteschat/client/lib/format";
import { accountAct, accountIs, accountWhy } from "@agenteschat/client/lib/workspace-app-accounts";
import { signInClientLine } from "@agenteschat/client/lib/workspace-app-reach";
import { type SignInAccount as Account, useSignInHand } from "@agenteschat/client/lib/workspace-app-sign-in";
import { Button, Dialog, DialogBody, DialogFooter, FormStack, Notice } from "@agenteschat/ui";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";
import { oauthReturnPath } from "@/lib/desktop";
import { navigateAway } from "@/lib/navigate";
import { softBreaks } from "@/lib/soft-breaks";
import { AskFor } from "./AskFor";
import { Scopes, SignInClientForm } from "./SignInClientForm";

/**
 * An account a person connects by signing in at its service (ADR 0408 §6): what is asked there and as which of the
 * workspace's Sign-in clients, the button that leaves, and how it went once they are back (`outcome`). With no client
 * there is nothing to sign in with: whoever manages the workspace's apps adds one from here, anyone else asks them.
 */
export function SignInAccount({
  app,
  account,
  outcome,
  away,
  onClose,
  onDone,
}: {
  app: { id: string; name: string };
  account: Account;
  outcome?: WorkspaceAppSignInOutcome;
  /** Of their own account: lent also when they are away. */
  away?: boolean;
  onClose: () => void;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const { signIn } = account;
  const hand = useSignInHand(t, org.id, app.id, account, {
    outcome,
    returnTo: oauthReturnPath(window.location.pathname + window.location.search),
    leave: navigateAway,
    away,
  });
  const [act] = useState(() => accountAct(account));
  const [adding, setAdding] = useState(false);
  const { host, done, failed, refused, ready, waits, busy } = hand;
  const { paste, manager } = signIn;
  if (adding && paste)
    return (
      <SignInClientForm
        service={signIn}
        paste={paste}
        app={app}
        of={account.account}
        from={signIn.client?.from === "app" ? "app" : "workspace"}
        onClose={() => setAdding(false)}
        onSaved={() => {
          hand.renew();
          setAdding(false);
        }}
      />
    );
  const why = accountWhy(t, account);
  return (
    <Dialog
      open
      onOpenChange={(on) => !on && (done ? onDone() : onClose())}
      title={softBreaks(t(`workspaceApps.accounts.title.${act}`, { account: account.account }), "._")}
      description={softBreaks(
        t("workspaceApps.accounts.line", { app: app.name, hosts: joinNames(account.hosts, t) }),
        "._",
      )}
      closeLabel={t("common.close")}
    >
      {done ? (
        <>
          <DialogBody>
            <Connected account={done} />
          </DialogBody>
          <DialogFooter>
            <Button variant="primary" onClick={onDone}>
              {t("connectFlow.done.ok")}
            </Button>
          </DialogFooter>
        </>
      ) : (
        <>
          <DialogBody>
            <FormStack>
              {why && !failed && (
                <Notice tone="warn" icon="alert">
                  {why}
                </Notice>
              )}
              {failed && (
                <Notice tone="danger" icon="alert">
                  {softBreaks(failed.text, "._")}
                  {failed.said && <span className="wa-account__said">{failed.said}</span>}
                </Notice>
              )}
              {ready ? (
                <>
                  <Scopes scopes={signIn.scopes} label={t("workspaceApps.signIn.scopes")} />
                  <p className="wa-sign-in__with">
                    {softBreaks(signInClientLine(t, signIn), "._-")}{" "}
                    {paste && (
                      <Button variant="link" disabled={busy} onClick={() => setAdding(true)}>
                        {t(`workspaceApps.${signIn.client?.from === "workspace" ? "clients.change" : "signIn.add"}`)}
                      </Button>
                    )}
                  </p>
                </>
              ) : (
                <Notice
                  icon="key"
                  title={softBreaks(t(`workspaceApps.signIn.${refused ? "refusedClient" : "none"}`, { host }), "._")}
                >
                  {refused?.said && <span className="wa-account__said wa-sign-in__said">{refused.said}</span>}
                  {softBreaks(t(`workspaceApps.signIn.${paste ? "noneAdd" : "noneAsk"}`, { host }), "._")}
                </Notice>
              )}
            </FormStack>
          </DialogBody>
          <DialogFooter note={!ready && !paste && !manager ? t("workspaceApps.reach.askManager") : undefined}>
            {waits ? (
              <>
                <Button
                  variant="ghost"
                  loading={hand.unchecked}
                  disabled={busy}
                  onClick={() => void hand.connectUnchecked()}
                >
                  {t("workspaceApps.accounts.without")}
                </Button>
                <Button loading={hand.leaving} disabled={busy} wrap onClick={() => void hand.signIn()}>
                  {softBreaks(t("workspaceApps.signIn.go", { host }), "._")}
                </Button>
                <Button
                  variant="primary"
                  loading={busy && !hand.unchecked && !hand.leaving}
                  disabled={busy}
                  onClick={() => void hand.retry()}
                >
                  {t("common.retry")}
                </Button>
              </>
            ) : (
              <>
                <Button onClick={onClose}>{t(ready || paste ? "common.cancel" : "common.close")}</Button>
                {ready ? (
                  <Button variant="primary" wrap loading={busy} disabled={busy} onClick={() => void hand.signIn()}>
                    {softBreaks(t("workspaceApps.signIn.go", { host }), "._")}
                  </Button>
                ) : paste ? (
                  <Button variant="primary" onClick={() => setAdding(true)}>
                    {t("workspaceApps.signIn.add")}
                  </Button>
                ) : (
                  manager && <AskFor ask={manager} />
                )}
              </>
            )}
          </DialogFooter>
        </>
      )}
    </Dialog>
  );
}

function Connected({ account }: { account: WorkspaceAppAccount }) {
  const { t } = useTranslation();
  return (
    <Notice icon="check" iconTone="ok">
      {accountIs(t, account)}
    </Notice>
  );
}
