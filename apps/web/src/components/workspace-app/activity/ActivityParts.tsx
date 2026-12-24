import {
  useDecideExecutions,
  useJoinAppAudience,
  type WorkspaceAppExecutionLine,
  type WorkspaceAppExecutionState,
} from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import {
  decidedText,
  type ExecutionAct,
  executionRow,
  executionStateText,
  type failureSaid,
  jsonText,
  textHead,
} from "@agenteschat/client/lib/workspace-app-activity";
import { workspaceAppColor } from "@agenteschat/client/lib/workspace-app-cards";
import { AppMark, Button, Chip, type ChipProps, Icon, Notice, SettingNote } from "@agenteschat/ui";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";
import { softBreaks } from "@/lib/soft-breaks";
import { useToast } from "@/lib/toast";
import { TakeBack } from "../manage/TakeBack";
import "../workspace-app.css";
import "../versions/versions.css";
import "./activity.css";

/** To whoever manages the workspace's apps and isn't in this one's audience: what is left out, and the way in. */
export function Outsider({ app }: { app: string }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const { mutate, isPending } = useJoinAppAudience(org.id, app);
  return (
    <Notice
      icon="eyeOff"
      action={
        <Button
          size="sm"
          loading={isPending}
          onClick={() =>
            mutate(undefined, {
              onSuccess: () => toast.show(t("workspaceApps.activity.joined")),
              onError: (error) => toast.show(errorText(t, error), "error"),
            })
          }
        >
          {t("workspaceApps.activity.join")}
        </Button>
      }
    >
      {t("workspaceApps.activity.outside")}
    </Notice>
  );
}

const STATES: Record<WorkspaceAppExecutionState, Pick<ChipProps, "tone" | "icon">> = {
  running: {},
  sleeping: { icon: "clock" },
  waiting: { icon: "waiting" },
  halted: { tone: "waiting", icon: "stop" },
  done: { tone: "done", icon: "check" },
  cancelled: { icon: "close" },
};
/** How an execution stands: one of the platform's six states, as the App kit shows them. */
export function StateChip({ state }: { state: WorkspaceAppExecutionState }) {
  const { t } = useTranslation();
  return <Chip {...STATES[state]}>{executionStateText(t, state)}</Chip>;
}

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
  const { org } = useOrg();
  const { id, title, state, why, facts, at } = executionRow(t, i18n.language, { ...line, app }, { withApp });
  const quiet = (
    <span className="app-ver__quiet" title={at}>
      {facts}
    </span>
  );
  return (
    <li className="ac-list__row app-listed app-ver__row">
      <span className="app-ver__name">
        <Link
          to="/org/$orgId/app-manage/$app/executions/$execution"
          params={{ orgId: org.id, app: app.handle, execution: id }}
          className="app-listed__name"
        >
          {title}
        </Link>
        <StateChip state={state} />
      </span>
      {why && <span className="app-ver__message">{why}</span>}
      {withApp ? (
        <span className="ac-iconline app-act__whose">
          <span className="app-act__mark">
            <AppMark color={workspaceAppColor(app.id)} name={app.name} size={18} />
          </span>
          {quiet}
        </span>
      ) : (
        quiet
      )}
    </li>
  );
}

/**
 * A long text of the app's own: how it begins, and the rest on a press. `cut`: the server gives no more of it.
 * `json`: laid out as a person reads it.
 */
export function AppText({ text, cut, json, label }: { text: string; cut?: boolean; json?: boolean; label: string }) {
  const { t } = useTranslation();
  const [all, setAll] = useState(false);
  const whole = json ? jsonText(text) : text;
  const head = textHead(whole);
  return (
    <div className="app-act__text">
      <pre>{all ? whole : (head ?? whole)}</pre>
      {head !== null && (
        <Button
          variant="link"
          aria-expanded={all}
          aria-label={`${t(`workspaceApps.activity.execution.${all ? "seeLess" : "seeRest"}`)}: ${label}`}
          onClick={() => setAll(!all)}
        >
          {t(`workspaceApps.activity.execution.${all ? "seeLess" : "seeRest"}`)}
        </Button>
      )}
      {cut && (all || head === null) && (
        <SettingNote icon="info" quiet>
          {t("workspaceApps.activity.execution.cut")}
        </SettingNote>
      )}
    </div>
  );
}

/** Why something failed: the platform's word for it, and under it what the app's code said, for whoever may read that. */
export function Failure({ failure: { cause, said } }: { failure: ReturnType<typeof failureSaid> }) {
  return (
    <div className="app-act__failure">
      <b className="ac-iconline">
        <Icon name="alert" size={16} tone="danger" />
        <span>{cause}</span>
      </b>
      {said && <AppText text={said} label={cause} />}
    </div>
  );
}

/** The buttons of what may be decided, the first the one that leads. Cancelling asks first. `count`: how many it is of. */
export function DecisionButtons({ app, acts, count }: { app: string; acts: ExecutionAct[]; count: number }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const { mutate, isPending, variables } = useDecideExecutions(org.id, app);
  const [asks, setAsks] = useState<ExecutionAct | null>(null);
  const send = ({ decision }: ExecutionAct) =>
    mutate(decision, {
      onSuccess: (decided) => {
        setAsks(null);
        toast.show(decidedText(t, decision.act, decided));
      },
      onError: (error) => toast.show(errorText(t, error), "error"),
    });
  return (
    <>
      {acts.map((act, i) => (
        <Button
          key={act.key}
          variant={i === 0 && !act.asks ? "primary" : undefined}
          loading={isPending && !asks && variables === act.decision}
          disabled={isPending}
          onClick={() => (act.asks ? setAsks(act) : send(act))}
        >
          {act.label}
        </Button>
      ))}
      {asks && (
        <TakeBack
          title={t("workspaceApps.activity.execution.asking", { count })}
          line={t("workspaceApps.activity.execution.askingLine")}
          action={asks.label}
          leave={t("common.close")}
          pending={isPending}
          onConfirm={() => send(asks)}
          onClose={() => setAsks(null)}
        />
      )}
    </>
  );
}

/** A name of the app's code that may be one long word. */
export const named = (text: string) => softBreaks(text, "._/-");
