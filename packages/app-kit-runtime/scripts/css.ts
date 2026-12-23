/**
 * Cuts a stylesheet to what a script can put on screen. A class a script writes stands in it whole ("ac-btn") or as the
 * start of one it completes (`ac-btn--${variant}`); a rule that names any other class can never match, and goes.
 */

export interface Rule {
  /** A selector, or an at-rule's head: "@media (max-width: 640px)". */
  head: string;
  /** Its declarations, or an at-rule's own text. Null: it holds `rules`. */
  body: string | null;
  rules: Rule[];
}

/** At-rules that hold rules. Every other holds declarations (`@font-face`) or frames (`@keyframes`), kept as text. */
const HOLDS_RULES = /^@(media|supports|container|layer)\b/;

/** Without comments and spare white space, strings left as they are. */
const squeeze = (css: string) =>
  css
    .replace(/("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|\/\*[\s\S]*?\*\//g, (_, text) => text ?? "")
    .replace(/("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|\s+/g, (_, text) => text ?? " ");

/** Past the string that starts at `at`, or `at` itself. */
function pastString(css: string, at: number): number {
  const quote = css[at];
  if (quote !== '"' && quote !== "'") return at;
  let i = at + 1;
  while (i < css.length && css[i] !== quote) i += css[i] === "\\" ? 2 : 1;
  return i;
}

/** The index of the brace that closes the one at `open`. */
function closing(css: string, open: number): number {
  let depth = 0;
  for (let i = open; i < css.length; i++) {
    i = pastString(css, i);
    if (css[i] === "{") depth++;
    else if (css[i] === "}" && --depth === 0) return i;
  }
  throw new Error(`A brace is never closed: ${css.slice(open, open + 80)}`);
}

function rulesOf(css: string): Rule[] {
  const rules: Rule[] = [];
  for (let at = 0; at < css.length; ) {
    // A statement (`@layer a, b;`) ends at its semicolon, a rule at its brace.
    let end = pastString(css, at);
    while (end < css.length && css[end] !== "{" && css[end] !== ";") end = pastString(css, end + 1);
    if (end >= css.length) break;
    const head = css.slice(at, end).trim();
    if (css[end] === ";") {
      if (head) rules.push({ head: `${head};`, body: null, rules: [] });
      at = end + 1;
      continue;
    }
    const close = closing(css, end);
    const inside = css.slice(end + 1, close);
    rules.push(
      HOLDS_RULES.test(head)
        ? { head, body: null, rules: rulesOf(inside) }
        : { head, body: inside.trim().replace(/;$/, ""), rules: [] },
    );
    at = close + 1;
  }
  return rules;
}

export const parseCss = (css: string): Rule[] => rulesOf(squeeze(css));

/** Splits at commas that stand outside brackets. */
function listed(selector: string): string[] {
  const out = [""];
  let depth = 0;
  for (const c of selector) {
    if (c === "(" || c === "[") depth++;
    if (c === ")" || c === "]") depth--;
    if (c === "," && depth === 0) out.push("");
    else out[out.length - 1] += c;
  }
  return out.map((s) => s.trim());
}

/** The classes a script can write: whole words of its texts (never its own names), and the starts of those it completes. */
export function classesIn(script: string): (name: string) => boolean {
  const words = new Set(script.match(/(?<=["'`\s}])[A-Za-z][\w-]*(?=["'`\s$])/g));
  const starts = [...new Set(script.match(/\b(?:ac|app|wk|wg)[\w-]*(?=\$\{|["'`]\s*\+)/g))];
  return (name) => words.has(name) || starts.some((s) => name.length > s.length && name.startsWith(s));
}

/** Whether a selector can match, by its classes. One inside `:not(…)` asks for nothing, one of an `:is(…)` is enough. */
function canMatch(selector: string, written: (name: string) => boolean): boolean {
  const open = selector.search(/:(?:not|is|where|has)\(/);
  if (open === -1) return (selector.match(/\.[A-Za-z][\w-]*/g) ?? []).every((c) => written(c.slice(1)));
  const paren = selector.indexOf("(", open);
  let end = paren;
  for (let depth = 0; end < selector.length; end++) {
    if (selector[end] === "(") depth++;
    if (selector[end] === ")" && --depth === 0) break;
  }
  const name = selector.slice(open + 1, paren);
  return (
    (name === "not" || listed(selector.slice(paren + 1, end)).some((s) => canMatch(s, written))) &&
    canMatch(`${selector.slice(0, open)} ${selector.slice(end + 1)}`, written)
  );
}

/** The rules that can match, without the selectors that can't. */
export function cutCss(rules: readonly Rule[], written: (name: string) => boolean): Rule[] {
  const kept = rules.flatMap((rule): Rule[] => {
    if (rule.head.endsWith(";")) return [rule];
    if (rule.body === null) {
      const inside = cutCss(rule.rules, written);
      return inside.length > 0 ? [{ ...rule, rules: inside }] : [];
    }
    if (rule.head.startsWith("@")) return [rule];
    const matching = listed(rule.head).filter((s) => canMatch(s, written));
    return matching.length > 0 ? [{ ...rule, head: matching.join(",") }] : [];
  });
  return kept;
}

/** Without the animations nothing kept plays. */
export function dropUnplayed(rules: readonly Rule[]): Rule[] {
  const played = printCss(rules.filter((r) => !r.head.startsWith("@keyframes")));
  return rules.filter((r) => {
    const name = r.head.match(/^@keyframes ([\w-]+)/)?.[1];
    return !name || new RegExp(`(?<![\\w-])${name}(?![\\w-])`).test(played);
  });
}

/** `rules` without those `held` already has, word for word: what a piece adds to the core. */
export function without(rules: readonly Rule[], held: readonly Rule[]): Rule[] {
  const has = new Map(held.map((r) => [printCss([r]), true]));
  const groups = new Map<string, Rule[]>();
  for (const r of held)
    if (r.body === null && r.rules.length) groups.set(r.head, [...(groups.get(r.head) ?? []), ...r.rules]);
  return rules.flatMap((r): Rule[] => {
    if (has.has(printCss([r]))) return [];
    if (r.body !== null || r.rules.length === 0) return [r];
    const inside = without(r.rules, groups.get(r.head) ?? []);
    return inside.length > 0 ? [{ ...r, rules: inside }] : [];
  });
}

const tight = (css: string) =>
  css.replace(
    /("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|\s*([,;{}])\s*|:\s+/g,
    (all, text, mark) => text ?? mark ?? (all[0] === ":" ? ":" : all),
  );

export const printCss = (rules: readonly Rule[]): string =>
  rules
    .map((r) =>
      r.head.endsWith(";")
        ? r.head
        : r.body !== null
          ? `${r.head.replace(/\s*([,>])\s*/g, "$1")}{${tight(r.body)}}`
          : `${r.head}{${printCss(r.rules)}}`,
    )
    .join("");
