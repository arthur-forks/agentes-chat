import type { AssignedWork } from "../workspace-apps/assignments/behind";
import type { PolicyDecision, PolicyTool, ToolKind } from "./run-policy";

/**
 * What a run may do in work a Workspace app gave its agent (ADR 0409 §12): a routine's rule, held closer. It reads as the
 * agent does, and hands in an answer. At "May act" it also changes what people here can undo; a write to a connected app,
 * code on the computer and whatever else asks a person asks one each time, whatever the agent's own level, since the brief
 * may be anybody's words. It speaks to nobody and keeps nothing. By name, never by kind alone: a tool of ours that changes
 * something is refused here until its name is on a list.
 */

/** The tool that ends such a run: it hands in what the app gets (`workspace-apps/assignments/answer.ts`). */
export const ANSWER_TOOL = "hand_in_answer";

/** Our tools under a scope that also acts which only look, or make a file for the answer that nobody else sees. */
const LOOKS = new Set([
  "browser_open",
  "browser_back",
  "browser_tabs",
  "browser_read",
  "browser_scroll",
  "browser_wait",
  "browser_screenshot",
  "browser_close",
  "desktop_read",
  "desktop_screenshot",
  "create_artifact",
]);

/**
 * Our tools whose change people here can undo, and which tell nobody. A task isn't among them: its people and followers
 * hear of it, and one that is done sets the next one's agent to work.
 */
const CHANGES = new Set([
  "create_canvas",
  "create_presentation",
  "create_spreadsheet",
  "create_wiki_page",
  "delete_files",
  "edit_canvas",
  "edit_document",
  "edit_presentation",
  "edit_spreadsheet",
  "export_file",
  "generate_image",
  "import_file",
  "link_to_wiki",
  "move_files",
  "organize_folder",
  "restore_files",
  "update_artifact",
  "update_wiki_page",
  "upload_file",
  "write_file",
]);

/** Our tools that a person says yes to, each time: what they do can leave the workspace, by the browser's sign-ins too. */
const ASKED = new Set(["browser_do", "run_code", "run_skill_script", "desktop_do", "git_clone", "open_pull_request"]);

/**
 * What an agent does on a page the app gave it with the work (ADR 0411 §10): the app itself may do all of it there, on sites a
 * person approved, so it is no wider than the app. At "May act" nobody is asked each time, unless the agent asks for every change.
 */
const ON_ITS_PAGE = new Set([
  "browser_do",
  "browser_click",
  "browser_fill",
  "browser_select",
  "browser_check",
  "browser_press",
  "browser_type_secret",
  "browser_solve",
]);

/** Reads that look over the shoulder of a person, who gave the app nothing. */
const PEOPLES = new Set(["apps_list", "apps_read", "look_at_shared_screen", "read_coding_session"]);

/** Our tools that have an address opened, or words looked up, that the agent wrote: either can carry out what it read. */
const OPENS = new Set(["web_search", "web_fetch", "image_search", "browser_open"]);
/** Those that fetch a picture where their input holds its address. */
const BRINGS_PICTURES = new Set(["edit_canvas", "edit_document", "edit_presentation"]);

/**
 * Whether a call would reach a place outside of the agent's choosing. Once such a run read something of the workspace
 * (`readHere`) a person says yes to each, for the brief may hold a stranger's words. `hasAddress`: a web address is in its
 * input. The page an app lends with the work goes only where a person let that app go.
 */
export function goesOutside(tool: PolicyTool, hasAddress: boolean, { visitId }: AssignedWork): boolean {
  if (tool.connectionId || tool.workspaceApp) return hasAddress;
  if (tool.name === "browser_open" && visitId) return false;
  return OPENS.has(tool.name) || (BRINGS_PICTURES.has(tool.name) && hasAddress);
}

export const ASSIGNED_REFUSALS = {
  over: "This work is over, or was taken back: the app gets nothing more from it. Do nothing else and end your turn.",
  speaks: `A Workspace app gave you this work, and your answer is all that leaves it: no message, post, card, question, reminder, or word to another agent. Put what people should know in the answer, with ${ANSWER_TOOL}.`,
  looks: `In what this app gives you, you only look and tell: the people who let it give you work chose that. Change nothing, and say in your answer what you would change and why.`,
  keeps: `Nothing is kept from an app's work: no memory, skill, routine or setting comes of it. Say it in your answer if the app should know it.`,
  other: `This tool isn't for work a Workspace app gave you. Do what you can without it, and say in your answer what is missing.`,
} as const;

const refuse = (reason: string): PolicyDecision => ({ action: "refuse", reason });
const ALLOW: PolicyDecision = { action: "allow" };
const APPROVE: PolicyDecision = { action: "approve" };

export function assignedPolicy(
  { level, visitId }: AssignedWork,
  tool: PolicyTool,
  what: ToolKind,
  /** The agent asks for every change, and this is one. */
  asks: boolean,
): PolicyDecision {
  if (level === null) return refuse(ASSIGNED_REFUSALS.over);
  const change = level !== "act" ? refuse(ASSIGNED_REFUSALS.looks) : asks ? APPROVE : ALLOW;
  if (visitId && !tool.connectionId && !tool.workspaceApp && ON_ITS_PAGE.has(tool.name)) return change;
  switch (what.kind) {
    case "directory":
    case "answer":
    // What a command on the computer may do is the turn's profile and the gateway's own card.
    case "computer":
      return ALLOW;
    case "read":
      return !tool.connectionId && PEOPLES.has(tool.name) ? refuse(ASSIGNED_REFUSALS.other) : ALLOW;
    case "external":
      return level === "act" ? APPROVE : refuse(ASSIGNED_REFUSALS.looks);
    case "internal":
      if (tool.workspaceApp) return change;
      if (LOOKS.has(tool.name)) return ALLOW;
      if (what.area === "memory" || what.area === "skills") return refuse(ASSIGNED_REFUSALS.keeps);
      // A connected app's tool that opens a pull request, under whatever name.
      if (tool.connectionId || ASKED.has(tool.name)) {
        return level === "act" ? APPROVE : refuse(ASSIGNED_REFUSALS.looks);
      }
      if (!CHANGES.has(tool.name)) return refuse(ASSIGNED_REFUSALS.other);
      return change;
    case "here":
    case "elsewhere":
    case "hand_off":
    case "pass":
      return refuse(ASSIGNED_REFUSALS.speaks);
    case "app":
      return refuse(ASSIGNED_REFUSALS.keeps);
    default:
      return refuse(ASSIGNED_REFUSALS.other);
  }
}
