/**
 * What the App kit promises to every page ever written with it (ADR 0410 §9): the names it exports, each part's
 * props and what they take, what each hook answers, the icons, the tokens and the error codes. And what the Authoring
 * package promises to every app's code (ADR 0403 §10). The lists are the `promised.txt` of `packages/app-kit` and of
 * `packages/app`, one fact a line, and are only ever added to:
 *
 *   bun packages/app-kit-runtime/scripts/promise.ts            fails when a promise is gone, or a new one isn't listed
 *   bun packages/app-kit-runtime/scripts/promise.ts --write    lists what is new; it refuses to drop anything
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  API,
  type Checker,
  type Signature,
  SignatureKind,
  type Type,
  type Symbol as TypeSymbol,
} from "typescript/unstable/async";
import { frozenWrong } from "./frozen";

/** Whether a page hands something over (`in`: a prop) or is handed it (`out`: a hook's answer). */
type Way = "in" | "out";
const turned = (way: Way): Way => (way === "in" ? "out" : "in");

export interface Promised {
  /** One a line: `ButtonProps.variant: "main"`, `ButtonProps.variant is "quiet" when left out`. */
  facts: Set<string>;
  /** What a page has to hand over: a new one of these breaks the pages that don't. */
  asks: Set<string>;
}

const TYPES = (entry: string) => entry !== "./package.json";

/** Reads the promises off the types of the package in `dir`. `entries`: which of its exports people write with. */
export async function promisesOf(dir: string, entries = TYPES): Promise<Promised> {
  const config = join(resolve(dir), "tsconfig.json");
  const api = new API({ cwd: resolve(dir) });
  try {
    const project = (await api.updateSnapshot({ openProjects: [config] })).getProject(config);
    if (!project) throw new Error(`No TypeScript project at ${config}`);
    const { checker, program } = project;
    const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as {
      name: string;
      exports: Record<string, string | { types: string }>;
    };
    const facts = new Set<string>();
    const asks = new Set<string>();
    const walk = new Walk(checker, facts, asks);
    const functions = new Map<string, Type>();
    for (const [entry, at] of Object.entries(pkg.exports)) {
      if (!entries(entry)) continue;
      const types = typeof at === "string" ? at : at.types;
      const source = await program.getSourceFile(join(resolve(dir), types));
      const module = source && (await checker.getSymbolAtLocation(source));
      if (!module) throw new Error(`${types} is no module of the project`);
      for (const symbol of await checker.getExportsOfModule(module)) {
        const { name } = symbol;
        facts.add(`${pkg.name}${entry.slice(1)} has ${name}`);
        const type = await checker.getTypeOfSymbol(symbol);
        if (type && (await checker.getSignaturesOfType(type, SignatureKind.Call)).length > 0) functions.set(name, type);
        else walk.own.set(name, symbol);
      }
    }
    for (const [name, type] of functions)
      await walk.calls(name, await checker.getSignaturesOfType(type, SignatureKind.Call), "out");
    await walk.follow();
    return { facts, asks };
  } finally {
    await api.close();
  }
}

/** The app's own tools, which each app's build fills in: here they are the ones of this package's type tests. */
const APPS_OWN = new Set(["Tools", "ToolName", "ReadToolName"]);

class Walk {
  /** The package's own types, by name. */
  readonly own = new Map<string, TypeSymbol>();
  private readonly met = new Map<string, Set<Way>>();
  private readonly todo: [name: string, way: Way][] = [];

  constructor(
    private readonly checker: Checker,
    private readonly facts: Set<string>,
    private readonly asks: Set<string>,
  ) {}

  /** Every type of the package, in each way the parts and hooks use it. One that none uses is a name a page may write. */
  async follow() {
    await this.open();
    for (const name of this.own.keys()) if (!this.met.has(name)) this.meet(name, "out");
    await this.open();
  }

  private async open() {
    for (let next = this.todo.pop(); next; next = this.todo.pop()) {
      const [name, way] = next;
      const symbol = this.own.get(name);
      if (symbol && !APPS_OWN.has(name))
        await this.type(name, await this.checker.getDeclaredTypeOfSymbol(symbol), way, true);
    }
  }

  private meet(name: string, way: Way) {
    const ways = this.met.get(name) ?? new Set();
    if (ways.has(way)) return;
    this.met.set(name, ways.add(way));
    this.todo.push([name, way]);
  }

  async calls(at: string, signatures: readonly Signature[], way: Way) {
    for (const signature of signatures) {
      for (const [i, parameter] of (await signature.getParameters()).entries()) {
        const type = await this.checker.getTypeOfSymbol(parameter);
        if (type) await this.member(`${at}(${i})`, type, turned(way));
      }
      const result = await this.checker.getReturnTypeOfSignature(signature);
      if (result) await this.type(`${at}()`, result, way);
    }
  }

  private async member(at: string, type: Type, way: Way, prop?: TypeSymbol) {
    const can = await this.words(type.isUnionType() ? await type.getTypes() : [type]);
    const optional = can.includes("undefined") || can.includes("unknown");
    if (way === "in" && optional) this.facts.add(`${at} may be left out`);
    if (way === "in" && !optional) this.asks.add(at);
    if (way === "out" && !optional) this.facts.add(`${at} is always there`);
    if (way === "out" && !can.includes("null") && !can.includes("unknown")) this.facts.add(`${at} is never null`);
    const tags = prop && way === "in" ? await this.checker.getJsDocTagsOfSymbol(prop) : [];
    for (const { name, text } of tags) if (name === "default") this.facts.add(`${at} is ${text?.trim()} when left out`);
    await this.type(at, type, way);
  }

  private words = (types: readonly Type[]) => Promise.all(types.map((t) => this.checker.typeToString(t)));

  /** What `at` takes, or is: one fact for each thing it can be. `open`: a named type, told by what is in it. */
  private async type(at: string, type: Type, way: Way, open = false): Promise<void> {
    const says = (what: string) => this.facts.add(`${at}: ${what}`);
    const alias = (await type.getAliasSymbol())?.name;
    const name = alias ?? (await type.getSymbol())?.name;
    if (!open && name && this.own.has(name)) {
      says(name);
      this.meet(name, way);
      return;
    }
    if (!open && alias) {
      says(alias);
      return;
    }
    if (type.isUnionType()) {
      const parts = await type.getTypes();
      const words = await this.words(parts);
      if (words.includes("undefined") || words.includes("null")) {
        if (words.includes("null")) says("null");
        const bare = await this.checker.getNonNullableType(type);
        if (bare) await this.type(at, bare, way);
        return;
      }
      const boolean = words.includes("true") && words.includes("false");
      if (boolean) says("boolean");
      for (const [i, part] of parts.entries()) {
        if (boolean && (words[i] === "true" || words[i] === "false")) continue;
        const plain = await this.isPlainObject(part);
        await this.type(plain ? `${at}[${(await this.kindOf(part)) ?? i}]` : at, part, way);
      }
      return;
    }
    if (type.isTypeReference() && (await this.checker.isArrayType(type))) {
      // Taken, a list the kit may not change lets a page hand over one it may not either. Handed over, the other way round.
      const readonly = (await this.checker.typeToString(type)).startsWith("readonly ");
      says("a list");
      if (readonly === (way === "in")) says(readonly ? "a list that may be read-only" : "a list it may change");
      const [item] = await this.checker.getTypeArguments(type);
      if (item) await this.type(`${at}[]`, item, way);
      return;
    }
    const calls = type.isObjectType() ? await this.checker.getSignaturesOfType(type, SignatureKind.Call) : [];
    if (calls.length > 0) {
      says("a function");
      await this.calls(at, calls, way);
      return;
    }
    if ((await this.isPlainObject(type)) || (open && type.isObjectType())) {
      says("an object");
      for (const prop of await this.checker.getPropertiesOfType(type)) {
        const of = await this.checker.getTypeOfSymbol(prop);
        if (of) await this.member(`${at}.${prop.name}`, of, way, prop);
      }
      return;
    }
    says(await this.checker.typeToString(type));
    if (type.isTypeParameter()) {
      const holds = await this.checker.getConstraintOfTypeParameter(type);
      if (holds) says(`any ${await this.checker.typeToString(holds)}`);
    }
  }

  private isPlainObject = async (type: Type) => type.isObjectType() && (await type.getSymbol())?.name === "__type";

  /** An object among others, by the word that tells it from them: `kind: "bars"`. */
  private async kindOf(type: Type) {
    for (const key of ["kind", "status"]) {
      const prop = await this.checker.getPropertyOfType(type, key);
      const of = prop && (await this.checker.getTypeOfSymbol(prop));
      const one = of?.isUnionType() ? (await of.getTypes())[0] : of;
      if (one?.isStringLiteralType()) return one.value;
    }
  }
}

const placeOf = (fact: string) => fact.split(/(?::| may be| is| has) /, 1)[0] as string;
/** The place a place is in: `ButtonProps` of `ButtonProps.variant`. */
const around = (place: string) => place.replace(/(\.[^.()[\]]+|\(\d*\)|\[[^\]]*\])$/, "");

/** What a page written against `before` can no longer count on. */
export function broken(before: ReadonlySet<string>, now: Promised): string[] {
  const known = new Set<string>();
  // One that is several kinds of object is told by them alone, and is as known as they are.
  for (const fact of before) for (let at = placeOf(fact); at && !known.has(at); at = around(at)) known.add(at);
  return [
    ...[...before].filter((fact) => !now.facts.has(fact)).map((fact) => `gone: ${fact}`),
    ...[...now.asks]
      .filter((place) => !known.has(place) && known.has(around(place)))
      .map((place) => `now asked of every page: ${place}`),
  ];
}

export const added = (before: ReadonlySet<string>, now: Promised) => [...now.facts].filter((f) => !before.has(f));

const PACKAGES = join(import.meta.dir, "../..");
/** What apps are written with. `entries`: which exports of the package an app may import; the build answers for the rest. */
export const PROMISING = [
  { name: "The App kit", dir: join(PACKAGES, "app-kit"), entries: TYPES },
  { name: "The Authoring package", dir: join(PACKAGES, "app"), entries: (entry: string) => entry === "." },
];
export const listed = (dir: string) =>
  new Set(readFileSync(join(dir, "promised.txt"), "utf8").split("\n").filter(Boolean));

/** Compares a package with its list, or adds to the list what is new. Whether every promise is kept, and listed. */
async function holds({ name, dir, entries }: (typeof PROMISING)[number], write: boolean): Promise<boolean> {
  const list = join(dir, "promised.txt");
  const now = await promisesOf(dir, entries);
  const before = write && !existsSync(list) ? new Set<string>() : listed(dir);
  const gone = broken(before, now);
  const more = added(before, now);
  if (gone.length > 0) {
    console.error(`${name} no longer keeps ${gone.length} of its promises (ADR 0403 §10, ADR 0410 §9):`);
    for (const line of gone) console.error(`  ${line}`);
    console.error("Apps in use were written against them. Keep the name, and add the new one beside it.");
    return false;
  }
  if (write) {
    writeFileSync(list, `${[...now.facts].sort().join("\n")}\n`);
    console.log(`${list}: ${now.facts.size} promises, ${more.length} of them new`);
  } else if (more.length > 0) {
    console.error(`${name} has ${more.length} names that are not in its promised.txt yet:`);
    for (const line of more.slice(0, 40)) console.error(`  ${line}`);
    console.error("Once merged they are promised for good. To list them: bun run check:app-kit --write");
    return false;
  } else console.log(`${name} keeps its ${before.size} promises.`);
  return true;
}

if (import.meta.main) {
  const write = process.argv.includes("--write");
  const kept = await Promise.all(PROMISING.map((one) => holds(one, write)));
  const wrong = frozenWrong();
  for (const line of wrong) console.error(line);
  if (kept.includes(false) || wrong.length > 0) process.exit(1);
}
