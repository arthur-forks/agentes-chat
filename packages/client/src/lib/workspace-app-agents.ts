/**
 * The agents an app gives work to (ADR 0409 §12, §13), as people read and decide it: who may be given it, each agent on the
 * app's Reach tab, and each app on the card of the agent's settings. One for the web and the phone.
 */
import type { TFunction } from "i18next";
import type {
  Agent,
  AgentAppWork,
  AppAgentLevel,
  WorkspaceAppAccess,
  WorkspaceAppAccessChange,
  WorkspaceAppGivenAgent,
} from "../api/types";
import { formatPercent, formatUsd } from "./format";
import { fieldsSaid } from "./workspace-app-reach";

/** Whom an app can give work: an agent I know of that is here. The right hand works for people alone. */
export const workerChoices = <A extends Pick<Agent, "name" | "builtin" | "former">>(agents: readonly A[]): A[] =>
  agents.filter(({ builtin, former }) => !builtin && !former).sort((a, b) => a.name.localeCompare(b.name));

type Given = Pick<WorkspaceAppAccess, "agents" | "agentsMissing">;

export interface GivenAgentRow {
  need: string;
  title: string;
  lines: string[];
  /** The agent, where I manage it and it takes no work: its settings are where that changes. */
  settles: string | null;
  /** Before it is taken back, and what that sends. `app`: its name. */
  takesBack: (app: string) => { title: string; line: string; change: WorkspaceAppAccessChange };
}

/** Where the app stands with whoever manages the agent. */
function standingLine(t: TFunction, { isOn, share }: WorkspaceAppGivenAgent) {
  if (isOn === null) return t("workspaceApps.work.waits");
  return isOn ? t("workspaceApps.work.upTo", { share }) : t("settings.workspaceApps.state.off");
}

export const agentRows = (t: TFunction, { agents = [] }: Given): GivenAgentRow[] =>
  agents.map((one) => {
    const { need, label, agent, level, isOn, used } = one;
    const title = agent.name ?? t("workspaceApps.activity.execution.via.agent");
    return {
      need,
      title,
      lines: [
        ...(label ? [t("workspaceApps.reads.for", { label: fieldsSaid(t, [label]) })] : []),
        t(`workspaceApps.work.${level}`),
        standingLine(t, one),
        ...(used ? [] : [t("workspaceApps.reads.unused")]),
      ],
      settles: agent.manages && !isOn ? agent.id : null,
      takesBack: (name) => ({
        title: t("workspaceApps.reads.asking", { name, place: agent.name ?? t("audit.change.area.agent") }),
        line: t("workspaceApps.reads.askingLine"),
        change: { agentsOut: [need] },
      }),
    };
  });

/** What its live Version gives work to and nobody chose an agent for. `change`: asks for it again. */
export const missingAgents = (
  t: TFunction,
  { agentsMissing = [] }: Given,
): { need: string; asked: boolean; title: string; change: WorkspaceAppAccessChange }[] =>
  agentsMissing.map(({ need, label, asked }) => ({
    need,
    asked,
    title: t("workspaceApps.versions.item", { kind: t("workspaceApps.versions.kind.agent"), name: label }),
    change: { agentsAgain: [need] },
  }));

/** The shares of its monthly budget an agent's manager may let an app spend, of a hundred. */
export { APP_AGENT_SHARES as WORK_SHARES } from "@agenteschat/adapters/app-guards";
/** How far an agent may go in an app's work, the closest first. */
export const WORK_LEVELS: readonly AppAgentLevel[] = ["look", "act"];

export interface AppWorkRow {
  id: string;
  handle: string;
  name: string;
  isOn: boolean;
  /** Its manager said nothing of it yet. */
  waits: boolean;
  share: number;
  level: AppAgentLevel;
  /** How far its manager may let it go: no further than was approved. */
  levels: AppAgentLevel[];
  /** How much of what it may spend it did. Null, with its line: an agent on a plan spends none of the budget. */
  percent: number | null;
  line: string | null;
}
const usd = (locale: string, nano: number) => formatUsd(locale, nano / 1_000_000_000);
/** The apps that may give an agent work, the ones that wait for its manager first. */
export const appWorkRows = (
  t: TFunction,
  locale: string,
  { onPlan, apps }: Pick<AgentAppWork, "onPlan" | "apps">,
): AppWorkRow[] =>
  apps
    .map(({ app: { id, handle, name }, isOn, share, level, approved, used, cost }) => {
      const spent = t("workspaceApps.work.used", { percent: formatPercent(locale, used) });
      const money =
        cost && t("billing.usedOf", { used: usd(locale, cost.spentNanoUsd), limit: usd(locale, cost.limitNanoUsd) });
      return {
        ...{ id, handle, name, share, level },
        isOn: isOn === true,
        waits: isOn === null,
        levels: WORK_LEVELS.filter((one) => one === "look" || approved === "act"),
        percent: onPlan ? null : Math.round(used),
        line: onPlan ? null : [spent, money].filter(Boolean).join(" · "),
      };
    })
    .sort((a, b) => Number(b.waits) - Number(a.waits));
