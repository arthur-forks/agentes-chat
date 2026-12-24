import { APP_OAUTH_RETURN, useCompleteAppSignIn, type WorkspaceAppSignInOutcome } from "@agenteschat/client";
import { joinNames } from "@agenteschat/client/lib/format";
import { accountAct, accountWhy } from "@agenteschat/client/lib/workspace-app-accounts";
import { signInClientLine } from "@agenteschat/client/lib/workspace-app-reach";
import {
  type SignInAccount as Account,
  signInBackOf,
  signInBackStates,
  useSignInHand,
} from "@agenteschat/client/lib/workspace-app-sign-in";
import * as WebBrowser from "expo-web-browser";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { Button, GroupedFooter, GroupedHeader, GroupedList, GroupedRow, Notice } from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { APP_RETURN_URL, authAnswerOf, doneFinishing, markFinishing, stateOf } from "../connectors/logic";
import { Gap, SettingsPage } from "../settings/parts";
import { useOrgId } from "../shared/hooks";
import { successHaptic } from "../shared/parts";
import { Settled, useAskFor } from "./account-parts";

interface Shown {
  app: { id: string; name: string };
  account: Account;
  then: string[];
  /** Which of the person's own they lend also when they are away; undefined where nobody says. */
  away: string[] | undefined;
  outcome: WorkspaceAppSignInOutcome | undefined;
}

/**
 * An account a person connects by signing in at its service (ADR 0408 §6), the web's dialog as a screen: the service's
 * page opens in the system's browser and comes back to the app, which finishes with its own session. A Sign-in client is
 * added on the web: with none there is nothing to sign in with here.
 */
export function SignInAccount({ outcome, ...shown }: Shown) {
  const [back, setBack] = useState(outcome);
  // As it was opened: it is connected by the time that worked.
  const [act] = useState(() => accountAct(shown.account));
  return <SignIn key={back?.id ?? ""} {...shown} act={act} outcome={back} onBack={setBack} />;
}

function SignIn({
  app,
  account,
  then,
  away,
  act,
  outcome,
  onBack,
}: Shown & { act: ReturnType<typeof accountAct>; onBack: (outcome: WorkspaceAppSignInOutcome) => void }) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const askFor = useAskFor();
  const complete = useCompleteAppSignIn(orgId);
  const { signIn } = account;
  const { paste, manager, scopes } = signIn;
  /** The browser round trip. Closed on the way, or an answer that isn't of a sign-in: nothing happened. */
  const leave = async (url: string) => {
    const states = signInBackStates(stateOf(url) ?? "");
    for (const state of states) markFinishing(state);
    try {
      const result = await WebBrowser.openAuthSessionAsync(url, APP_RETURN_URL);
      const answer = result.type === "success" ? authAnswerOf(result.url) : null;
      const back = answer?.kind === "code" ? signInBackOf(answer) : null;
      if (!back) return;
      const ended = await complete.mutateAsync(back);
      if (ended.ended === "connected") successHaptic();
      onBack(ended);
    } finally {
      for (const state of states) doneFinishing(state);
    }
  };
  const hand = useSignInHand(t, orgId, app.id, account, {
    outcome,
    returnTo: APP_OAUTH_RETURN,
    leave,
    away: away?.includes(account.account),
  });
  const { host, done, failed, refused, ready, waits, busy } = hand;
  const title = t(`workspaceApps.accounts.title.${act}`, { account: account.account });
  if (done) return <Settled app={app.id} title={title} account={done} then={then} away={away} isDone />;
  const why = accountWhy(t, account);
  const go = (
    <Button
      variant={waits ? "secondary" : "primary"}
      wide
      wrap
      label={t("workspaceApps.signIn.go", { host })}
      disabled={busy}
      loading={hand.leaving}
      onPress={() => void hand.signIn()}
    />
  );
  return (
    <SettingsPage
      title={title}
      subtitle={t("workspaceApps.accounts.line", { app: app.name, hosts: joinNames(account.hosts, t) })}
      locked={busy}
      toolbar
      bottom={
        waits ? (
          <View style={styles.buttons}>
            <Button
              variant="primary"
              wide
              label={t("common.retry")}
              disabled={busy}
              loading={busy && !hand.unchecked && !hand.leaving}
              onPress={() => void hand.retry()}
            />
            <Button
              variant="secondary"
              wide
              wrap
              label={t("workspaceApps.accounts.without")}
              disabled={busy}
              loading={hand.unchecked}
              onPress={() => void hand.connectUnchecked()}
            />
            {go}
          </View>
        ) : ready ? (
          go
        ) : !paste && manager ? (
          <Button variant="primary" wide wrap {...askFor(manager)} />
        ) : undefined
      }
    >
      {why && !failed ? (
        <>
          <Gap />
          <Notice icon="info" style={styles.notice}>
            {why}
          </Notice>
        </>
      ) : null}
      {failed ? (
        <>
          <Gap />
          <Notice tone="danger" icon="info" style={styles.notice}>
            {[failed.text, failed.said].filter(Boolean).join("\n")}
          </Notice>
        </>
      ) : null}
      {ready ? (
        <>
          <GroupedHeader>{t("workspaceApps.signIn.scopes")}</GroupedHeader>
          <GroupedList>
            {scopes.length > 0 ? (
              scopes.map((scope) => <GroupedRow key={scope} label={scope} labelLines={0} />)
            ) : (
              <GroupedRow label={t("workspaceApps.signIn.noScopes")} labelLines={0} />
            )}
          </GroupedList>
          <GroupedFooter>{signInClientLine(t, signIn)}</GroupedFooter>
        </>
      ) : (
        <>
          <Gap />
          <Notice icon="key" style={styles.notice}>
            {[
              t(`workspaceApps.signIn.${refused ? "refusedClient" : "none"}`, { host }),
              refused?.said,
              t(`workspaceApps.signIn.${paste ? "noneWeb" : "noneAsk"}`),
            ]
              .filter(Boolean)
              .join("\n")}
          </Notice>
          {!paste && !manager ? <GroupedFooter>{t("workspaceApps.reach.askManager")}</GroupedFooter> : null}
        </>
      )}
    </SettingsPage>
  );
}

const styles = StyleSheet.create({
  buttons: { gap: SPACE[2] },
  // The page has the sides already.
  notice: { marginHorizontal: 0 },
});
