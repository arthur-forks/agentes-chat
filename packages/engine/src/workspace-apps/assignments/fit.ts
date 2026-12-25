/**
 * Whether an agent's answer fits the schema its app asked for (ADR 0409 §12), over all that the app's `z` writes as JSON
 * Schema. The schema is the app's own words: what it could have the server do for ever is counted, and its regular
 * expressions run apart (`matchPatterns`).
 */
import { APP_ASSIGNMENT_SCHEMA_BYTES } from "@agenteschat/adapters";
import { isJsonObject } from "../../format";
import { matchPatterns } from "../../routine-scripts/sandbox";
import { NotTaken } from "../app-files/path";

type Schema = Record<string, unknown>;
type Asked = { pattern: string; text: string };

/** Schemas looked at for one answer: far more than any answer of a size that is taken needs. */
const LOOKS = 200_000;
/** Characters matched against patterns for one answer: a text counts for each pattern it is held to. */
const MATCHED = 4_000_000;
/** Lines an agent is told at once. */
const TOLD = 10;

const kindOf = (value: unknown) =>
  value === null
    ? "null"
    : Array.isArray(value)
      ? "array"
      : typeof value === "boolean"
        ? "true or false"
        : typeof value;
const TYPES: Record<string, { is: (value: unknown) => boolean; said: string }> = {
  string: { is: (value) => typeof value === "string", said: "a text" },
  number: { is: (value) => typeof value === "number", said: "a number" },
  integer: { is: Number.isInteger, said: "a whole number" },
  boolean: { is: (value) => typeof value === "boolean", said: "true or false" },
  null: { is: (value) => value === null, said: "null" },
  array: { is: Array.isArray, said: "an array" },
  object: { is: isJsonObject, said: "an object" },
};
/** The app wrote the word, and may have written any. */
const typeOf = (type: string) => (Object.hasOwn(TYPES, type) ? TYPES[type] : undefined);
const same = (one: unknown, other: unknown) => JSON.stringify(one) === JSON.stringify(other);
const shown = (value: unknown) => {
  const text = JSON.stringify(value);
  return text.length > 60 ? `${text.slice(0, 59)}…` : text;
};
const number = (value: unknown) => (typeof value === "number" ? value : null);
const listOf = (value: unknown) => (Array.isArray(value) ? value : null);
/** With what a step and a value are off by as floating numbers. */
const isMultiple = (value: number, step: number) => {
  const times = value / step;
  return Math.abs(times - Math.round(times)) < 1e-9 * Math.max(1, Math.abs(times));
};

class TooMuch extends Error {}

/** What a `$ref` names, in the schema itself. */
const targetOf = (root: Schema, ref: string): unknown =>
  ref === "#"
    ? root
    : ref
        .replace(/^#\//, "")
        .split("/")
        .reduce<unknown>((at, part) => {
          const name = part.replaceAll("~1", "/").replaceAll("~0", "~");
          return isJsonObject(at) && Object.hasOwn(at, name) ? at[name] : undefined;
        }, root);

/** One look over the answer. `matched` says whether a text matches a pattern: the first look only hears which it asks. */
function lookOver(root: Schema, answer: unknown, matched: (asked: Asked) => boolean): string[] {
  let looks = 0;
  const check = (given: unknown, value: unknown, at: string): string[] => {
    if (++looks > LOOKS) throw new TooMuch();
    if (given === false) return [`${at} takes nothing`];
    if (!isJsonObject(given)) return [];
    const schema = given;
    const where = at || "the answer";
    const wrong: string[] = [];
    if (typeof schema.$ref === "string") wrong.push(...check(targetOf(root, schema.$ref), value, at));
    const types = [schema.type].flat().filter((type) => typeof type === "string");
    if (types.length > 0 && !types.some((type) => typeOf(type)?.is(value))) {
      return [`${where} is ${types.map((type) => typeOf(type)?.said ?? type).join(" or ")}, and got ${kindOf(value)}`];
    }
    if ("const" in schema && !same(schema.const, value)) return [`${where} is ${shown(schema.const)}`];
    const choices = listOf(schema.enum);
    if (choices && !choices.some((one) => same(one, value)))
      return [`${where} is one of ${choices.slice(0, 50).map(shown).join(", ")}, and got ${shown(value)}`];
    for (const part of listOf(schema.allOf) ?? []) wrong.push(...check(part, value, at));
    for (const [ways, isOne] of [
      [listOf(schema.anyOf), false],
      [listOf(schema.oneOf), true],
    ] as const) {
      if (!ways) continue;
      const tried = ways.map((way) => check(way, value, at));
      const fits = tried.filter((one) => one.length === 0).length;
      if (fits === 0) {
        // Of the one it came closest to.
        const [closest = []] = [...tried].sort((a, b) => a.length - b.length);
        wrong.push(`${where} fits none of its ${ways.length} forms; by the closest, ${closest[0]}`);
      } else if (isOne && fits > 1) wrong.push(`${where} fits more than one of its forms`);
    }
    if (isJsonObject(schema.not) && check(schema.not, value, at).length === 0) wrong.push(`${where} may not be there`);
    if (typeof value === "string") wrong.push(...ofText(schema, value, where));
    if (typeof value === "number") wrong.push(...ofNumber(schema, value, where));
    if (Array.isArray(value)) wrong.push(...ofList(schema, value, at));
    else if (isJsonObject(value)) wrong.push(...ofObject(schema, value, at));
    return wrong;
  };

  const ofText = (schema: Schema, value: string, where: string): string[] => {
    const [least, most] = [number(schema.minLength), number(schema.maxLength)];
    // As the app's own `z` counts them.
    if (least !== null && value.length < least) return [`${where} has at least ${least} characters`];
    if (most !== null && value.length > most)
      return [`${where} has at most ${most} characters, and got ${value.length}`];
    const said = typeof schema.format === "string" ? ` (${schema.format})` : "";
    if (typeof schema.pattern === "string" && !matched({ pattern: schema.pattern, text: value }))
      return [`${where} doesn't have the form asked for${said || `: ${schema.pattern}`}`];
    if (schema.format === "uri" && !URL.canParse(value)) return [`${where} is no web address`];
    return [];
  };
  const ofNumber = (schema: Schema, value: number, where: string): string[] => {
    const limits: [unknown, (limit: number) => boolean, string][] = [
      [schema.minimum, (limit) => value >= limit, "at least"],
      [schema.maximum, (limit) => value <= limit, "at most"],
      [schema.exclusiveMinimum, (limit) => value > limit, "more than"],
      [schema.exclusiveMaximum, (limit) => value < limit, "less than"],
      [schema.multipleOf, (step) => isMultiple(value, step), "a multiple of"],
    ];
    return limits.flatMap(([limit, holds, said]) =>
      typeof limit === "number" && !holds(limit) ? [`${where} is ${said} ${limit}, and got ${value}`] : [],
    );
  };
  const ofList = (schema: Schema, value: unknown[], at: string): string[] => {
    const where = at || "the answer";
    const [least, most] = [number(schema.minItems), number(schema.maxItems)];
    const wrong: string[] = [];
    if (least !== null && value.length < least) wrong.push(`${where} has at least ${least} items`);
    if (most !== null && value.length > most) wrong.push(`${where} has at most ${most} items, and got ${value.length}`);
    if (schema.uniqueItems === true && new Set(value.map((one) => JSON.stringify(one))).size < value.length)
      wrong.push(`${where} has an item twice`);
    const first = listOf(schema.prefixItems) ?? [];
    for (const [i, one] of value.entries()) {
      const its = i < first.length ? first[i] : schema.items;
      if (its !== undefined) wrong.push(...check(its, one, `${at}[${i}]`));
    }
    return wrong;
  };
  const ofObject = (schema: Schema, value: Record<string, unknown>, at: string): string[] => {
    const under = (name: string) => (at ? `${at}.${name}` : name);
    const properties = isJsonObject(schema.properties) ? schema.properties : {};
    const byPattern = Object.entries(isJsonObject(schema.patternProperties) ? schema.patternProperties : {});
    const wrong: string[] = [];
    for (const name of listOf(schema.required) ?? [])
      if (typeof name === "string" && !Object.hasOwn(value, name)) wrong.push(`${under(name)} is missing`);
    for (const [name, one] of Object.entries(value)) {
      if (schema.propertyNames !== undefined && check(schema.propertyNames, name, "").length > 0)
        wrong.push(`${under(name)}: no such field`);
      const its = byPattern.filter(([pattern]) => matched({ pattern, text: name })).map(([, form]) => form);
      if (Object.hasOwn(properties, name)) its.push(properties[name]);
      for (const form of its) wrong.push(...check(form, one, under(name)));
      if (its.length > 0) continue;
      if (schema.additionalProperties === false) wrong.push(`${under(name)}: no such field`);
      else if (schema.additionalProperties !== undefined)
        wrong.push(...check(schema.additionalProperties, one, under(name)));
    }
    return wrong;
  };
  return check(root, answer, "");
}

/** What of an answer doesn't fit, a line each. Empty: it does. `schema` was weighed before. */
export async function misfitsOf(schema: Schema, answer: unknown): Promise<string[]> {
  try {
    const asked = new Map<string, Map<string, boolean>>();
    let length = 0;
    lookOver(schema, answer, ({ pattern, text }) => {
      const texts = asked.get(pattern) ?? new Map<string, boolean>();
      asked.set(pattern, texts);
      if (!texts.has(text)) length += pattern.length + text.length;
      if (length > MATCHED) throw new TooMuch();
      texts.set(text, false);
      return true;
    });
    const all = [...asked].flatMap(([pattern, texts]) => [...texts.keys()].map((text) => ({ pattern, text })));
    const matched = await matchPatterns(all);
    if (!matched) return ["a text in the answer takes too long to check against its pattern: write it shorter"];
    for (const [i, { pattern, text }] of all.entries()) asked.get(pattern)?.set(text, matched[i] === true);
    return lookOver(schema, answer, ({ pattern, text }) => asked.get(pattern)?.get(text) === true).slice(0, TOLD);
  } catch (error) {
    // Too deep a nest ends as a range error.
    if (error instanceof TooMuch || error instanceof RangeError)
      return ["the answer is too much to check: make it smaller"];
    throw error;
  }
}

/** What JSON Schema can ask of a value and `lookOver` doesn't look at. The app's `z` writes none of them. */
const NOT_CHECKED = new Set([
  ...["if", "then", "else", "contains", "minContains", "maxContains", "minProperties", "maxProperties"],
  ...["dependencies", "dependentRequired", "dependentSchemas", "additionalItems", "unevaluatedItems"],
  ...["unevaluatedProperties", "$dynamicRef", "$recursiveRef"],
]);
/** The first thing in it that an answer would pass unlooked at, so that the app hears of it as it asks. Adds its patterns. */
function unchecked(root: Schema, given: unknown, patterns: Set<string>): string | null {
  if (!isJsonObject(given)) return null;
  const type = [given.type].flat().find((one) => typeof one === "string" && !typeOf(one));
  if (type !== undefined) return `type ${JSON.stringify(type)}`;
  const word = Object.keys(given).find(
    (one) => NOT_CHECKED.has(one) || (one === "items" && Array.isArray(given.items)),
  );
  if (word) return word;
  if (typeof given.$ref === "string" && targetOf(root, given.$ref) === undefined) return `$ref ${given.$ref}`;
  if (typeof given.pattern === "string") patterns.add(given.pattern);
  const named = [given.properties, given.patternProperties, given.$defs, given.definitions].filter(isJsonObject);
  for (const pattern of Object.keys(isJsonObject(given.patternProperties) ? given.patternProperties : {}))
    patterns.add(pattern);
  const under = [
    ...[given.items, given.not, given.additionalProperties, given.propertyNames],
    ...[given.allOf, given.anyOf, given.oneOf, given.prefixItems].flatMap((list) => listOf(list) ?? []),
    ...named.flatMap((of) => Object.values(of)),
  ];
  for (const one of under) {
    const wrong = unchecked(root, one, patterns);
    if (wrong) return wrong;
  }
  return null;
}

/** The schema an app asks an answer by, as it is kept. */
export async function weighSchema(schema: Schema): Promise<string> {
  const text = JSON.stringify(schema);
  if (Buffer.byteLength(text) > APP_ASSIGNMENT_SCHEMA_BYTES)
    throw new NotTaken(`answer: its schema is longer than ${APP_ASSIGNMENT_SCHEMA_BYTES / 1024} KiB`);
  const patterns = new Set<string>();
  const wrong = unchecked(schema, schema, patterns);
  if (wrong) throw new NotTaken(`answer: its schema says ${wrong}, which can't be checked here`);
  if (!(await matchPatterns([...patterns].map((pattern) => ({ pattern, text: "" })))))
    throw new NotTaken("answer: one of its patterns can't be used");
  return text;
}
