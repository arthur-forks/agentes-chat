/** An app that gives an agent work, as people approve it, look after it and read what became of it (ADR 0409 §12). */
import { describe, expect, test } from "bun:test";
import { en as strings } from "@agenteschat/i18n";
import i18next, { type TFunction } from "i18next";
import type { AuditRow, WorkspaceAppGivenAgent, WorkspaceAppReachPiece, WorkspaceAppStep } from "../src/index";
import { auditPhrase } from "../src/lib/audit";
import { taskPlace, taskTitle } from "../src/lib/task-manager";
import { agentWorkRows, stepTitle } from "../src/lib/workspace-app-activity";
import { agentRows, appWorkRows, missingAgents, workerChoices } from "../src/lib/workspace-app-agents";
import { pieceTitle, ticksOf } from "../src/lib/workspace-app-reach";

const i18n = i18next.createInstance();
await i18n.init({ lng: "en", resources: { en: { translation: strings } }, interpolation: { escapeValue: false } });
const t = i18n.t as unknown as TFunction;
const names = { meId: "u1", person: (id: string) => id, agent: (id: string) => id, role: () => "Sales" };

const piece: WorkspaceAppReachPiece = { id: "agent:reader", kind: "agent", need: "reader", label: "Read each lead" };

describe("an app that asks to give an agent work", () => {
  test("says what for in the app's own words, and waits for a person to pick the agent", () => {
    expect(pieceTitle(t, piece, names)).toBe("It can give work to an agent for “Read each lead”");
    expect([...ticksOf([piece, { id: "host:a", kind: "host", host: "api.example.com" }])]).toEqual(["host:a"]);
  });

  test("offers neither the right hand nor an agent that left", () => {
    const all = [
      { id: "1", name: "Zed" },
      { id: "2", name: "Hand", builtin: "right_hand" as const },
      { id: "3", name: "Old", former: "archived" as const },
      { id: "4", name: "Ada" },
    ];
    expect(workerChoices(all).map(({ name }) => name)).toEqual(["Ada", "Zed"]);
  });
});

const given = (over: Partial<WorkspaceAppGivenAgent> = {}): WorkspaceAppGivenAgent => ({
  need: "reader",
  label: "Read each lead",
  agent: { id: "a1", name: "Ada", manages: false },
  isOn: true,
  share: 25,
  level: "look",
  approved: "act",
  approvedAt: "2026-12-01T00:00:00.000Z",
  used: true,
  ...over,
});

describe("the agents an app gives work to", () => {
  const linesOf = (over: Partial<WorkspaceAppGivenAgent>) => agentRows(t, { agents: [given(over)] })[0]?.lines;

  test("say how far each may go and where it stands with whoever manages it", () => {
    expect(linesOf({})).toEqual([
      "For “Read each lead”",
      "Only look and tell",
      "Up to 25% of the agent's monthly budget",
    ]);
    expect(linesOf({ isOn: null, level: "act" })?.slice(1)).toEqual([
      "May act",
      "Waits for whoever manages the agent to switch it on",
    ]);
    expect(linesOf({ isOn: false })?.at(-1)).toBe("Off");
    expect(linesOf({ used: false })?.at(-1)).toBe("The live Version doesn't use it");
  });

  test("lead whoever manages one to its settings while it takes no work, and name no private one", () => {
    const [mine, theirs, hidden] = agentRows(t, {
      agents: [
        given({ isOn: null, agent: { id: "a1", name: "Ada", manages: true } }),
        given({ isOn: null }),
        given({ agent: { id: "a3", name: null, manages: false } }),
      ],
    });
    expect([mine?.settles, theirs?.settles]).toEqual(["a1", null]);
    expect(hidden?.title).toBe("An agent");
    expect(hidden?.takesBack("Leads").title).toBe("Take an agent away from Leads?");
    expect(mine?.takesBack("Leads")).toMatchObject({
      title: "Take Ada away from Leads?",
      change: { agentsOut: ["reader"] },
    });
  });

  test("ask again for one the live Version needs and nobody gives", () => {
    expect(missingAgents(t, { agentsMissing: [{ need: "reader", label: "Read each lead", asked: false }] })).toEqual([
      { need: "reader", asked: false, title: "Agent: Read each lead", change: { agentsAgain: ["reader"] } },
    ]);
  });
});

describe("the apps that give an agent work", () => {
  const app = { id: "p1", handle: "leads", name: "Leads" };
  const work = { isOn: true, share: 10, level: "act" as const, approved: "act" as const, working: 0, waiting: 0 };

  test("read what each spent of its share, but for an agent on a plan, which spends none", () => {
    const one = { app, ...work, used: 41.6, cost: null };
    expect(appWorkRows(t, "en", { onPlan: false, apps: [one] })[0]).toMatchObject({
      percent: 42,
      line: "42% of that share used this month",
    });
    expect(appWorkRows(t, "en", { onPlan: true, apps: [one] })[0]).toMatchObject({ percent: null, line: null });
    // Over it, the bar is full and the number is the truth.
    const over = { ...one, used: 130, cost: { spentNanoUsd: 1_300_000_000, limitNanoUsd: 1_000_000_000 } };
    expect(appWorkRows(t, "en", { onPlan: false, apps: [over] })[0]?.line).toContain("130%");
    expect(appWorkRows(t, "en", { onPlan: false, apps: [over] })[0]?.line).toContain("$1.30");
  });

  test("offer to act only where that was approved", () => {
    const levels = (approved: "look" | "act") =>
      appWorkRows(t, "en", { onPlan: false, apps: [{ app, ...work, approved, used: 0, cost: null }] })[0]?.levels;
    expect([levels("act"), levels("look")]).toEqual([["look", "act"], ["look"]]);
  });
});

test("a Step says it waits for an agent, and how the agent's work ended", () => {
  const wait = { kind: "wait" as const, name: null, nth: 0 };
  expect(stepTitle(t, { ...wait, forAgent: true })).toBe("An agent's answer");
  expect(stepTitle(t, wait)).toBe("The end of another execution");
  const one = { id: "w1", need: "reader", agent: "Ada", task: "r1", why: null };
  const work: WorkspaceAppStep["work"] = [
    { ...one, state: "running" },
    { ...one, agent: null, task: null, state: "failed", why: "answer_does_not_fit" },
    { ...one, state: "failed", why: "run_failed" },
    { ...one, state: "stopped", why: "person" },
  ];
  expect(agentWorkRows(t, { work }).map(({ title, state }) => `${title}: ${state}`)).toEqual([
    "Ada: Running",
    "reader: Its answer didn't fit what the app asked for",
    "Ada: Failed",
    "Ada: Stopped",
  ]);
});

test("a task an app gave is called by the app, and says its place once", () => {
  const task = { label: null, routine: null, channelKind: "channel" as const, channelName: null, background: true };
  const ofApp = { ...task, app: { id: "p1", name: "Leads" } };
  expect(taskTitle(t, ofApp)).toBe("Workspace app Leads");
  expect(taskPlace(t, ofApp)).toBeNull();
});

test("the audit says who let which app give which agent work, and names no agent where it may not", () => {
  const said = (action: string, details: Record<string, unknown>) =>
    auditPhrase(t, {
      action: `workspace_app.${action}`,
      target: { type: "agent", id: null },
      details: { app: "Leads", ...details },
    } as unknown as AuditRow);
  expect(said("reach_approved", { kind: "agent", agentName: "Ada" })).toBe(
    "Let the Workspace app Leads give work to Ada",
  );
  expect(said("reach_requested", { kind: "agent", label: "Read" })).toBe(
    "Asked to let the Workspace app Leads give work to an agent",
  );
  expect(said("agent_work_changed", { agent: "Ada", isOn: true, share: 25 })).toBe(
    "Let Ada take work from the Workspace app Leads, up to 25% of the budget",
  );
  expect(said("agent_work_changed", { agent: "Ada", isOn: false, share: 25 })).toContain("Stopped Ada");
  expect(said("work_given", {})).toBe("Gave work to an agent");
});
