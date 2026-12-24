/**
 * The small pictures of a page's files (ADR 0415 §5). The frame reaches no address of the product's: the host hands over
 * a picture's bytes, and the page draws them from an address made of them.
 */
import { useEffect, useRef, useState } from "react";
import type { PageHost } from "./host";
import { usePage } from "./page";
import type { PictureWidth } from "./wire";

/** Asked for at a time: a list of hundreds stays under what a page may say in a second. */
const AT_ONCE = 6;
/** Kept as they are, so that one scrolled past comes back at once. */
const KEPT = 200;

class Pictures {
  private readonly kept = new Map<string, Promise<string | null>>();
  private readonly line: (() => void)[] = [];
  private going = 0;
  constructor(private readonly host: PageHost) {}

  of(ref: string, width: PictureWidth): Promise<string | null> {
    const key = `${width} ${ref}`;
    const known = this.kept.get(key);
    if (known) return known;
    const mine = this.turn().then(() =>
      this.host
        .files({ type: "picture", ref, width })
        .then((answer) => {
          if (answer.ok) return typeof answer.value === "string" ? `data:image/webp;base64,${answer.value}` : null;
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

const ofHost = new WeakMap<PageHost, Pictures>();

/**
 * A file's small picture as an address, once its box comes near the screen. `undefined` while it is on its way, null
 * where there is none. A new `ref` of the same file keeps the picture there until its own came.
 */
export function usePicture(ref: string | null, width: PictureWidth) {
  const { host } = usePage();
  const box = useRef<HTMLButtonElement>(null);
  const [near, setNear] = useState(typeof IntersectionObserver === "undefined");
  const [picture, setPicture] = useState<string | null | undefined>(undefined);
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
    if (ref === null) return setPicture(null);
    const all = ofHost.get(host) ?? new Pictures(host);
    ofHost.set(host, all);
    let left = false;
    void all.of(ref, width).then((now) => {
      if (!left) setPicture((was) => now ?? was ?? null);
    });
    return () => {
      left = true;
    };
  }, [near, ref, width, host]);
  return { box, picture };
}
