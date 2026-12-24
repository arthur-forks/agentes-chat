/**
 * What a page asks of its files as they come near the screen (ADR 0415 §5): small pictures, and how long a sound plays.
 * The frame reaches no address of the product's: the host hands over a picture's bytes, and the page draws them from an
 * address made of them.
 */
import { useEffect, useRef, useState } from "react";
import type { PageHost } from "./host";
import { usePage } from "./page";
import type { FileAsk, PictureWidth } from "./wire";

/** Asked for at a time: a list of hundreds stays under what a page may say in a second. */
const AT_ONCE = 6;
/** Kept as they are, so that one scrolled past comes back at once. */
const KEPT = 200;

class Asked {
  private readonly kept = new Map<string, Promise<unknown>>();
  private readonly line: (() => void)[] = [];
  private going = 0;
  constructor(private readonly host: PageHost) {}

  /** What the host answers, or null. `key` says the ask in a word. */
  of(ask: FileAsk, key: string): Promise<unknown> {
    const known = this.kept.get(key);
    if (known) return known;
    const mine = this.turn().then(() =>
      this.host
        .files(ask)
        .then((answer) => {
          if (answer.ok) return answer.value ?? null;
          this.kept.delete(key);
          return null;
        })
        .finally(() => {
          this.going--;
          this.line.shift()?.();
        }),
    );
    this.kept.set(key, mine);
    const [oldest] = this.kept.keys();
    if (this.kept.size > KEPT && oldest !== undefined) this.kept.delete(oldest);
    return mine;
  }
  private turn(): Promise<void> {
    const go = () => void this.going++;
    if (this.going < AT_ONCE) return Promise.resolve(go());
    return new Promise((done) => this.line.push(() => done(go())));
  }
}

const ofHost = new WeakMap<PageHost, Asked>();

/**
 * What the host says of a file, once its box comes near the screen. `undefined` while it is on its way, null where there
 * is nothing to say. A new `ref` of the same file keeps what was said until its own came.
 */
function useAsked<T, Box extends Element>(ask: FileAsk | null) {
  const { host } = usePage();
  const box = useRef<Box>(null);
  const [near, setNear] = useState(typeof IntersectionObserver === "undefined");
  const [said, setSaid] = useState<T | null | undefined>(undefined);
  const key = ask && JSON.stringify(ask);
  useEffect(() => {
    if (near || !box.current) return;
    const seen = new IntersectionObserver((now) => now.some((one) => one.isIntersecting) && setNear(true), {
      rootMargin: "300px",
    });
    seen.observe(box.current);
    return () => seen.disconnect();
  }, [near]);
  useEffect(() => {
    if (!near) return;
    if (key === null) return setSaid(null);
    const all = ofHost.get(host) ?? new Asked(host);
    ofHost.set(host, all);
    let left = false;
    void all.of(JSON.parse(key), key).then((now) => {
      if (!left) setSaid((was) => (now as T | null) ?? was ?? null);
    });
    return () => {
      left = true;
    };
  }, [near, key, host]);
  return { box, said };
}

/** A file's small picture as an address. */
export function usePicture(ref: string | null, width: PictureWidth) {
  const { box, said } = useAsked<string, HTMLButtonElement>(ref === null ? null : { type: "picture", ref, width });
  return { box, picture: said && `data:image/webp;base64,${said}` };
}

/** How long a sound plays, in seconds, by its own bytes. */
export function useSoundLength(ref: string | null) {
  const { box, said } = useAsked<number, HTMLDivElement>(ref === null ? null : { type: "length", ref });
  return { box, length: said ? said / 1000 : null };
}
