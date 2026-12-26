import {
  useDecideExecutions,
  useJoinAppAudience,
  type WorkspaceAppActivity,
  type WorkspaceAppExecutionLine,
  type WorkspaceAppExecutionState,
} from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import {
  awayText,
  decidedText,
  type ExecutionAct,
  executionRow,
  type failureSaid,
  jsonText,
  type outsideRows,
  textHead,
} from "@agenteschat/client/lib/workspace-app-activity";
import { workspaceAppColor } from "@agenteschat/client/lib/workspace-app-cards";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import {
  AppMark,
  Button,
  CARD_PAD,
  GroupedFooter,
  GroupedList,
  GroupedRow,
  Notice,
  ROW_TILE,
  Text,
  useToast,
} from "@/ui";
import { router } from "@/ui/navigation";
import { SPACE } from "@/ui/rhythm";
import { appExecutionHref } from "../links/logic";
import { confirmAction, Gap } from "../settings/parts";
import { useColors, useOrgId } from "../shared/hooks";
import { MONO } from "../shared/parts";

/** To whoever manages the workspace's apps and isn't in this one's audience: what is left out, and the way in. */
export function Outsider({ app }: { app: string }) {
  const { t } = useTranslation();
  const toast = useToast();
  const { mutate, isPending } = useJoinAppAudience(useOrgId(), app);
  return (
    <Notice
      icon="eyeoff"
      style={styles.notice}
      action={{
        label: t("workspaceApps.activity.join"),
        loading: isPending,
        onPress: () =>
          mutate(undefined, {
            onSuccess: () => toast({ title: t("workspaceApps.activity.joined"), icon: "check" }),
            onError: (error) => toast({ title: errorText(t, error), icon: "x" }),
          }),
      }}
    >
      <Text variant="footnote">{t("workspaceApps.activity.outside")}</Text>
    </Notice>
  );
}

/** Work of the app waits for a computer that is off: it goes on by itself, so nothing is asked of whoever reads it. */
export function Away({ away }: { away: WorkspaceAppActivity["away"] }) {
  const { t } = useTranslation();
  if (!away) return null;
  const { title, line } = awayText(t, away);
  return (
    <Notice icon="laptop" style={styles.notice}>
      <Text variant="footnote">{`${title} ${line}`}</Text>
    </Notice>
  );
}

/** How an execution stands, in the row's own colours: amber for the one state that waits for a person's decision. */
export const stateTone = (state: WorkspaceAppExecutionState) =>
  state === "halted" ? ("amber" as const) : state === "done" ? ("ok" as const) : ("ink" as const);

/** An execution in a list. `withApp`: the list is of several apps', so it says whose. */
export function ExecutionRow({
  app,
  line,
  withApp = false,
}: {
  app: { id: string; handle: string; name: string };
  line: WorkspaceAppExecutionLine;
  withApp?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const { id, title, state, stateText, why, facts } = executionRow(t, i18n.language, { ...line, app }, { withApp });
  return (
    <GroupedRow
      {...(withApp
        ? {
            leading: <AppMark color={workspaceAppColor(app.id)} name={app.name} size={ROW_TILE} />,
            leadingSaid: app.name,
          }
        : {})}
      label={title}
      labelLines={0}
      value={stateText}
      valueTone={stateTone(state)}
      wholeValue
      subLines={0}
      {...(why ? { sub: why, belowText: facts } : { sub: facts })}
      chevron
      onPress={() => router.push(appExecutionHref(app.handle, id))}
    />
  );
}

/** A long text of the app's own: how it begins, and the rest on a tap. `cut`: the server gives no more of it. */
export function AppText({ text, cut, json }: { text: string; cut?: boolean; json?: boolean }) {
  const { t } = useTranslation();
  const c = useColors();
  const [all, setAll] = useState(false);
  const whole = json ? jsonText(text) : text;
  const head = textHead(whole);
  const more = t(`workspaceApps.activity.execution.${all ? "seeLess" : "seeRest"}`);
  return (
    <>
      <GroupedList>
        <View style={styles.text}>
          <Text selectable variant="footnote" style={[styles.mono, { color: c.ink2 }]}>
            {all ? whole : (head ?? whole)}
          </Text>
        </View>
        {head !== null ? <GroupedRow label={more} accent onPress={() => setAll(!all)} /> : null}
      </GroupedList>
      {cut && (all || head === null) ? (
        <GroupedFooter>{t("workspaceApps.activity.execution.cut")}</GroupedFooter>
      ) : null}
    </>
  );
}

/** Why something failed: the platform's word for it, and under it what the app's code said, for whoever may read that. */
export function Failure({ failure: { cause, said } }: { failure: ReturnType<typeof failureSaid> }) {
  return (
    <>
      <GroupedList>
        <GroupedRow icon="info" label={cause} labelLines={0} />
      </GroupedList>
      {said ? (
        <>
          <Gap />
          <AppText text={said} />
        </>
      ) : null}
    </>
  );
}

/** The calls that went out of an app: where, what was answered, and which failed. */
export function OutsideCalls({ calls }: { calls: ReturnType<typeof outsideRows> }) {
  return (
    <GroupedList>
      {calls.map(({ key, host, line, failed }) => (
        <GroupedRow
          key={key}
          label={host}
          labelLines={0}
          sub={line}
          subLines={0}
          subTone={failed ? "amber" : "faint"}
        />
      ))}
    </GroupedList>
  );
}

/** What may be decided, docked under the thumb, the first the one that leads. Cancelling asks first. */
export function DecisionButtons({ app, acts, count }: { app: string; acts: ExecutionAct[]; count: number }) {
  const { t } = useTranslation();
  const toast = useToast();
  const { mutate, isPending, variables } = useDecideExecutions(useOrgId(), app);
  const send = ({ decision }: ExecutionAct) =>
    mutate(decision, {
      onSuccess: (decided) => toast({ title: decidedText(t, decision.act, decided), icon: "check" }),
      onError: (error) => toast({ title: errorText(t, error), icon: "x" }),
    });
  const ask = (act: ExecutionAct) =>
    confirmAction({
      title: t("workspaceApps.activity.execution.asking", { count }),
      text: t("workspaceApps.activity.execution.askingLine"),
      action: act.label,
      cancel: t("common.close"),
      onConfirm: () => send(act),
    });
  return (
    <View style={styles.buttons}>
      {acts.map((act, i) => (
        <Button
          key={act.key}
          variant={i === 0 && !act.asks ? "primary" : "secondary"}
          wide
          wrap
          label={act.label}
          disabled={isPending}
          loading={isPending && variables?.act === act.decision.act && variables.on === act.decision.on}
          onPress={() => (act.asks ? ask(act) : send(act))}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  buttons: { gap: SPACE[2] },
  notice: { marginTop: SPACE[3] },
  mono: { fontFamily: MONO },
  text: { padding: CARD_PAD },
});
