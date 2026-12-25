import { APP_VISIT_SECRET_LEAST } from "@agenteschat/adapters/app-guards";
import type { VisitValue } from "@agenteschat/adapters/visits";

const MASK = "•••";

/** The ways a page writes a text without changing it: in markup, in an address, in a piece of data. */
const written = (text: string): string[] => {
  const inMarkup = text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  const inAddress = encodeURIComponent(text);
  return [
    ...[text, text.replace(/\s+/g, " "), inMarkup, inMarkup.replaceAll('"', "&quot;").replaceAll("'", "&#39;")],
    ...[inAddress, inAddress.replaceAll("'", "%27"), new URLSearchParams([["", text]]).toString().slice(1)],
    ...[encodeURI(text), JSON.stringify(text).slice(1, -1)],
  ];
};
const escaped = (text: string) => text.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");

/**
 * What the platform typed in a Visit (ADR 0411 §8), masked in all it answers for as long as it lasts, in capitals too, as
 * a page may show it. The exact text and no more: one that a page turns round or takes apart is not found.
 */
export class TypedSecrets {
  /** In small letters, as they are looked for in a page. */
  values: string[] = [];
  private pattern: RegExp | null = null;
  private loose: RegExp | null = null;

  add(value: string) {
    const all = new Set(this.values);
    for (const one of [value, value.trim()])
      for (const text of written(one)) if ([...text].length >= APP_VISIT_SECRET_LEAST) all.add(text.toLowerCase());
    // The longest first: one that is part of another leaves nothing of it.
    this.values = [...all].sort((a, b) => b.length - a.length);
    this.pattern = this.values.length > 0 ? new RegExp(this.values.map(escaped).join("|"), "giu") : null;
    const apart = this.values.map((one) => [...one.replace(/\s+/g, "")].map(escaped).join("\\s*"));
    this.loose = apart.length > 0 ? new RegExp(apart.join("|"), "giu") : null;
  }

  /** Of what an agent reads of a page, where a value over several elements has a space or a line's end in between. */
  maskWords = (text: string) => (this.loose ? text.replace(this.loose, MASK) : text);
  /** Whether a typed value is anywhere in it. */
  isIn = (value: unknown) => {
    const text = JSON.stringify(value) ?? "";
    return this.maskWords(text) !== text;
  };

  mask<T extends VisitValue>(value: T): T;
  mask(value: VisitValue): VisitValue {
    const { pattern } = this;
    if (!pattern || value === null) return value;
    const hide = (text: string) => text.replace(pattern, MASK);
    if (typeof value === "string") return hide(value);
    if ("file" in value) return { ...value, name: hide(value.name) };
    const rows = value.rows.map(({ text, attributes }) => ({
      text: hide(text),
      attributes: Object.fromEntries(
        Object.entries(attributes).map(([name, its]) => [name, its === null ? null : hide(its)]),
      ),
    }));
    return { ...value, rows };
  }
}
