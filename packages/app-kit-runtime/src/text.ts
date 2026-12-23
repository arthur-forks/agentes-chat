/**
 * The kit's own words (ADR 0410 §8). The host picks them from the product's strings in the viewer's language
 * (`kitText`) and hands them over as the page starts, so a frame carries one language and never fourteen.
 */
import type { KitWordsValue } from "@agenteschat/ui";

/** Each word's place among the product's strings. */
const PLACES = {
  close: "common.close",
  more: "common.more",
  discardChanges: "common.discardChanges",
  discard: "common.discard",
  keepEditing: "common.keepEditing",
  about: "common.about",
  cancel: "common.cancel",
  retry: "common.retry",
  loading: "common.loading",
  remove: "common.removeName",
  previousMonth: "common.previousMonth",
  nextMonth: "common.nextMonth",
  chooseDate: "common.chooseDate",
  clearDate: "approvalCover.clearDate",
  sortBy: "common.tableWords.sortBy",
  order: "common.tableWords.order",
  ascending: "common.tableWords.ascending",
  descending: "common.tableWords.descending",
  inside: "common.tableWords.inside",
  showMore: "common.tableWords.more",
  pick: "common.tableWords.pick",
  pickAll: "common.tableWords.pickAll",
  picked: "common.tableWords.picked",
  clearPicked: "common.tableWords.clear",
  search: "filters.search",
  clearSearch: "filters.clearSearch",
  moreSteps: "chat.work.steps",
  noMatch: "vault.list.noMatch",
  backTo: "threads.view.backTo",
  went: "widgets.kindWords.went",
  fewer: "widgets.kindWords.fewer",
  most: "widgets.kindWords.more",
  choose: "appKit.choose",
  stillLoading: "appKit.stillLoading",
  notShown: "appKit.notShown",
  review: "appKit.review",
  paused: "appKit.paused",
  crashed: "appKit.crashed",
  running: "appKit.execution.running",
  sleeping: "appKit.execution.sleeping",
  waiting: "appKit.execution.waiting",
  halted: "appKit.execution.halted",
  done: "appKit.execution.done",
  cancelled: "appKit.execution.cancelled",
} as const;

export type KitWord = keyof typeof PLACES;
/** By word, and by word and plural form ("inside_one") where the words change with a count. */
export type KitText = Record<string, string>;

const FORMS = ["zero", "one", "two", "few", "many", "other"] as const;

type Strings = { [key: string]: string | Strings | undefined };
const leaf = (tree: Strings, path: string): string | undefined => {
  let at: string | Strings | undefined = tree;
  for (const step of path.split(".")) at = typeof at === "object" ? at[step] : undefined;
  return typeof at === "string" ? at : undefined;
};

/** The kit's words out of one language's strings, from `fallback` (English) where that language has none. */
export function kitText(strings: object, fallback: object): KitText {
  const out: KitText = {};
  for (const [word, place] of Object.entries(PLACES)) {
    const own = [strings, fallback].find((s) => leaf(s as Strings, place) ?? leaf(s as Strings, `${place}_other`));
    if (!own) continue;
    const plain = leaf(own as Strings, place);
    if (plain !== undefined) out[word] = plain;
    for (const form of FORMS) {
      const text = leaf(own as Strings, `${place}_${form}`);
      if (text !== undefined) out[`${word}_${form}`] = text;
    }
  }
  return out;
}

export type Say = (word: KitWord, vars?: Record<string, string | number>) => string;

/** Says the kit's words: `{{name}}` filled in, and the plural form `count` takes in that language. */
export function sayIn(language: string, text: KitText): Say {
  const plurals = new Intl.PluralRules(language);
  const digits = new Intl.NumberFormat(language);
  return (word, vars = {}) => {
    const { count } = vars;
    const form = typeof count === "number" ? text[`${word}_${plurals.select(count)}`] : undefined;
    const words = form ?? text[word] ?? text[`${word}_other`] ?? "";
    return words.replace(/\{\{\s*(\w+)\s*\}\}/g, (all, name: string) => {
      const value = vars[name];
      return typeof value === "number" ? digits.format(value) : (value ?? all);
    });
  };
}

/**
 * Each of the kit's words apart from the direction of the page around them: on a page that reads right to left, a
 * viewer's "1 selected" would show as "selected 1".
 */
export const apart =
  (say: Say): Say =>
  (word, vars) =>
    `\u2068${say(word, vars)}\u2069`;

/** What the product's own kit says by itself (`KitWords`), in the same words. */
export const productWords = (say: Say): KitWordsValue => ({
  close: say("close"),
  more: say("more"),
  discardChanges: say("discardChanges"),
  discard: say("discard"),
  keepEditing: say("keepEditing"),
  about: (label) => say("about", { label }),
  table: {
    sortBy: say("sortBy"),
    order: say("order"),
    ascending: say("ascending"),
    descending: say("descending"),
    inside: (count) => say("inside", { count }),
    more: say("showMore"),
    pick: (name) => say("pick", { name }),
    pickAll: say("pickAll"),
    picked: (count) => say("picked", { count }),
    clear: say("clearPicked"),
  },
});
