/** What an agent is told of an app it was given (ADR 0409 §3, §4): its line, and its skills by the names they load by. */
import { APP_LINE_CHARS, APP_NAME_CHARS } from "@agenteschat/adapters";
import { oneLine } from "../mail/text";
import type { ToolDefinition } from "../tools/types";

type AppMark = NonNullable<ToolDefinition["workspaceApp"]>;

/** What a Connector an agent makes is (ADR 0401 §1), wherever an agent is told that it could. */
export const MADE_CONNECTOR = "a Workspace app with only tools and an account";

/** The apps among a run's tools, each once. */
export function appsAmong(tools: readonly Pick<ToolDefinition, "connectionId" | "workspaceApp">[]): AppMark[] {
  const byId = new Map(tools.flatMap((t) => (t.workspaceApp ? [[t.connectionId, t.workspaceApp] as const] : [])));
  return [...byId.values()];
}

/** An app in a line: its name and its own description, since a name alone says too little of it. */
export const appLine = ({ name, description, language }: AppMark) =>
  `${oneLine(name, APP_NAME_CHARS)} (a Workspace app, which speaks ${language}): ${oneLine(description, APP_LINE_CHARS)}`;

/** `<handle>/<name>`: no skill of the workspace's has a slash. */
export const agentSkillName = (handle: string, name: string) => `${handle}/${name}`;
export const isAppSkill = (name: string) => name.includes("/");

/** An app's skills as an agent is told of them. */
export const appSkillLines = ({ handle, skills }: AppMark): { name: string; description: string }[] =>
  skills.map(({ name, description }) => ({
    name: agentSkillName(handle, name),
    description: oneLine(description, APP_LINE_CHARS),
  }));

/** What the tools that change or run a skill say of one of these. */
export const APP_SKILL_FIXED =
  "That skill comes with a Workspace app: it changes only with a new Version of the app, and none of its files runs. You can only read it.";
