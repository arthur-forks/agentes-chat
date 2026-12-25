import { APP_VISIT_READ_BYTES, APP_VISIT_SCREEN_LINES } from "@agenteschat/adapters/app-guards";
import { isObject } from "@agenteschat/adapters/machine-protocol";

/**
 * A page in lines, for an agent that has a Visit (ADR 0411 §10): what Chrome tells a screen reader of it, written as
 * `agent-browser` writes an agent's own, with a number on each thing that can be pressed, written in or named.
 */

/** Its nodes as Chrome lists them, of one document. `within`: the frame it is in; null for the page itself. */
export interface SeenDocument {
  nodes: unknown;
  within: number | null;
}
export interface SeenBy {
  /** What the platform typed is in it, over several elements or as a field's value: no part of it is told. */
  veiled: ReadonlySet<number>;
  /** It has no role of its own and is pressed all the same. */
  pointers: ReadonlySet<number>;
  /** With dots where a typed value would be. */
  mask: (text: string) => string;
}

/** The numbers an agent knows elements by: one keeps its own while its page is there, and none is ever given twice. */
export class SpotNumbers {
  private last = 0;
  private page = "";
  private readonly byNode = new Map<number, string>();
  private readonly nodes = new Map<string, number>();

  /** `page`: the document that shows now. The numbers of the one before name nothing any more. */
  on(page: string) {
    if (page === this.page) return;
    this.page = page;
    this.byNode.clear();
    this.nodes.clear();
  }
  of(node: number): string {
    const known = this.byNode.get(node) ?? `e${++this.last}`;
    this.byNode.set(node, known);
    this.nodes.set(known, node);
    return known;
  }
  nodeOf = (spot: string, page: string) => (page === this.page ? this.nodes.get(spot) : undefined);
}

/** They say nothing themselves: what is in them stands in their place. */
const PLAIN = /^(RootWebArea|generic|none|presentation|LabelText|paragraph|MenuListPopup|strong|emphasis|Layout\w*)$/;
const LEFT_OUT = /^(InlineTextBox|LineBreak|ListMarker)$/;
const ACTED_ON =
  /^(button|link|textbox|searchbox|combobox|listbox|checkbox|radio|switch|slider|spinbutton|tab|option|treeitem|menuitem\w*|DisclosureTriangle|heading|cell|gridcell|columnheader|rowheader)$/;
/** They have a number once they have a name. */
const NAMED = /^(image|img|figure|canvas|Canvas|video|Video)$/;
const STATES = ["checked", "pressed", "expanded", "selected", "disabled", "required", "readonly", "invalid"];
/** Of one name or text. */
const WORDS = 5000;

const saidOf = (one: unknown) => (isObject(one) ? one.value : undefined);
const flat = (text: unknown) =>
  String(text ?? "")
    .replace(/\s+/g, " ")
    .trim();
interface Line {
  depth: number;
  text: string;
  /** Of a line that is only words. */
  words?: string;
}

/** Its lines, and whether there were more. */
export function pageInLines(
  documents: readonly SeenDocument[],
  numbers: SpotNumbers,
  { veiled, pointers, mask }: SeenBy,
): { text: string; cut?: true } {
  const read = documents.map(({ nodes, within }) => {
    const all = (Array.isArray(nodes) ? nodes : []).filter(isObject);
    return { within, first: all[0], byId: new Map(all.map((one) => [String(one.nodeId), one])) };
  });
  const frames = new Map(read.map((one) => [one.within, one]));
  let left = APP_VISIT_SCREEN_LINES;
  let isCut = false;

  type Node = Record<string, unknown>;
  const write = (node: Node, byId: Map<string, Node>, depth: number, isListed = false): Line[] => {
    const role = String(saidOf(node.role) ?? "");
    const its = typeof node.backendDOMNodeId === "number" ? node.backendDOMNodeId : -1;
    if (LEFT_OUT.test(role) || depth > 100) return [];
    const isVeiled = veiled.has(its);
    const inside = (at: number) => {
      const lines: Line[] = [];
      for (const id of Array.isArray(node.childIds) ? node.childIds : []) {
        const child = byId.get(String(id));
        if (child) lines.push(...write(child, byId, at, role === "MenuListPopup"));
      }
      const frame = its < 0 ? undefined : frames.get(its);
      if (frame?.first) lines.push(...write(frame.first, frame.byId, at));
      return lines;
    };
    const line = (text: string, words?: string): Line[] => {
      if (left <= 0) {
        isCut = true;
        return [];
      }
      left--;
      return [{ depth, text: `- ${text}`, ...(words === undefined ? {} : { words }) }];
    };
    const states = new Map(
      (Array.isArray(node.properties) ? node.properties : [])
        .filter(isObject)
        .map((one) => [String(one.name), saidOf(one.value)]),
    );
    if (node.ignored === true && !pointers.has(its)) return isVeiled ? line("text: •••", "•••") : inside(depth);
    const words = (text: unknown) => mask(flat(text)).slice(0, WORDS);
    if (role === "StaticText") {
      const text = words(saidOf(node.name));
      return text ? line(`text: ${text}`, text) : [];
    }
    const isPlain = PLAIN.test(role) || node.ignored === true;
    // A choice of a closed list is chosen on the list itself.
    const canAct = !isListed && (pointers.has(its) || (states.get("focusable") === true && role !== "RootWebArea"));
    if (isPlain && !canAct) return isVeiled ? line("text: •••", "•••") : inside(depth);

    // The line itself comes first, so it takes its place before what is in it does.
    const [head] = line("");
    if (!head) return [];
    let below = isVeiled ? [] : inside(depth + 1);
    const said = below.every((one) => one.words !== undefined) ? below.map((one) => one.words).join(" ") : null;
    let name = words(saidOf(node.name));
    // Pressed as one thing, it is called what stands in it.
    if (!name && isPlain && said) name = said.slice(0, WORDS);
    if (said !== null && below.every((one) => name.includes(one.words ?? ""))) {
      left += below.length;
      below = [];
    }
    const marks = [
      ...(role === "heading" && states.has("level") ? [`level=${Number(states.get("level"))}`] : []),
      ...STATES.flatMap((state) => {
        const is = states.get(state);
        const isTold = state === "checked" || state === "pressed" || state === "expanded";
        if (is === undefined || (!isTold && (is === false || is === "false"))) return [];
        return [`${state}=${flat(is).replace(/[^\w-]/g, "")}`];
      }),
      ...(canAct || (!isListed && ACTED_ON.test(role)) || (name && NAMED.test(role)) ? [`ref=${numbers.of(its)}`] : []),
    ];
    const value = isVeiled ? "•••" : words(saidOf(node.value));
    head.text = [
      `- ${isPlain ? "generic" : role}`,
      ...(name ? [` "${name.replace(/[\\"]/g, "\\$&")}"`] : []),
      ...(marks.length > 0 ? [` [${marks.join(", ")}]`] : []),
      ...(value && value !== name ? [`: ${value}`] : []),
    ].join("");
    return [head, ...below];
  };

  const page = frames.get(null);
  const lines = page?.first ? write(page.first, page.byId, 0) : [];
  let bytes = 0;
  const kept: string[] = [];
  for (const { depth, text } of lines) {
    const one = `${"  ".repeat(depth)}${text}`;
    bytes += Buffer.byteLength(one) + 1;
    if (bytes > APP_VISIT_READ_BYTES) {
      isCut = true;
      break;
    }
    kept.push(one);
  }
  return { text: kept.join("\n"), ...(isCut ? { cut: true } : {}) };
}
