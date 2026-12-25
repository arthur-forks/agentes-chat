/**
 * What the things a page holds the ids of are called (ADR 0410 §6), as the host says it: it answers what the app may
 * read, and nothing of the rest. A list of a hundred people asks twice and not a hundred times.
 */
import { useEffect, useSyncExternalStore } from "react";
import type { PageHost } from "./host";
import { useLive, usePage } from "./page";
import type { NamedAs, NamedThing } from "./wire";

/** What one question takes at most, as the host does. */
const AT_ONCE = 50;
const QUESTIONS = 2;
/** After so long a name is asked for again, the next time something shows it. */
const FRESH_MS = 60_000;
/** Where the host could not say: after so long, each time in a row. */
const AGAIN_MS = [2_000, 10_000, 60_000];

interface Known {
  thing: NamedThing;
  /** Undefined while nobody has said. Null: the app may not read it. */
  said?: NamedAs | null;
  /** When it was asked for, and how the app stood then: one that resumes reads what it couldn't. */
  at: number;
  under: string;
}

class Names {
  private readonly known = new Map<string, Known>();
  private readonly hearing = new Set<() => void>();
  private due: Known[] = [];
  private asking = 0;
  private failed = 0;
  constructor(private readonly host: PageHost) {}

  subscribe = (hear: () => void) => {
    this.hearing.add(hear);
    return () => void this.hearing.delete(hear);
  };
  of = (key: string) => this.known.get(key)?.said;

  want(thing: NamedThing, under: string) {
    const key = keyOf(thing);
    const was = this.known.get(key);
    if (was && was.under === under && Date.now() - was.at < FRESH_MS) return;
    const one: Known = { thing, said: was?.said, at: Date.now(), under };
    this.known.set(key, one);
    // All that draws together is asked for together.
    if (this.due.push(one) === 1) queueMicrotask(() => this.ask());
  }

  private ask() {
    while (this.due.length > 0 && this.asking < QUESTIONS) {
      const some = this.due.splice(0, AT_ONCE);
      this.asking++;
      void this.host.ask({ type: "lookup", things: some.map(({ thing }) => thing) }).then((answer) => {
        this.asking--;
        const names = answer.ok ? (answer.value as (NamedAs | null)[] | null) : null;
        some.forEach((one, i) => {
          // Nobody could say: what was said before stands, and the next that shows it asks again.
          if (!names) one.at = 0;
          one.said = names ? (names[i] ?? null) : (one.said ?? null);
        });
        for (const hear of [...this.hearing]) hear();
        const later = names ? undefined : AGAIN_MS[this.failed];
        this.failed = names ? 0 : this.failed + 1;
        if (later)
          setTimeout(() => {
            for (const one of some) if (this.known.get(keyOf(one.thing)) === one) this.want(one.thing, one.under);
          }, later);
        this.ask();
      });
    }
  }
}
const keyOf = ({ kind, id }: NamedThing) => `${kind} ${id}`;

const ofHost = new WeakMap<PageHost, Names>();
function namesOf(host: PageHost) {
  const names = ofHost.get(host) ?? new Names(host);
  ofHost.set(host, names);
  return names;
}

/** What it is called, null where the app may not read it, and undefined until the host said. */
export function useNamed(kind: NamedThing["kind"], id: string | null): NamedAs | null | undefined {
  const { host } = usePage();
  const { state } = useLive("standing");
  const names = namesOf(host);
  useEffect(() => {
    if (id !== null) names.want({ kind, id }, state);
  }, [names, kind, id, state]);
  return useSyncExternalStore(names.subscribe, () => (id === null ? null : names.of(keyOf({ kind, id }))));
}
