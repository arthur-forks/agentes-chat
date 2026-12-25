import { rm } from "node:fs/promises";
import path from "node:path";
import type { VisitRefusal } from "@agenteschat/adapters/visits";

/** Why a command of a Visit didn't come to be, as its app's code hears it. */
export class Refused extends Error {
  constructor(readonly refusal: VisitRefusal) {
    super(refusal.code);
  }
}

/** For Chrome to say that one it was told to stop is stopped, and has let go of its file. */
const STOPS_MS = 2000;

/** The download a command waits for, from before the press that asks for it. */
export interface Coming {
  hasBegun: boolean;
  /** Its file's name in the folder, and the site's own for it. */
  done: Promise<{ file: string; name: string }>;
  /** Nobody waits for it any more: it is stopped if it goes on. */
  drop(refusal?: VisitRefusal): void;
}
interface Wanted extends Coming {
  most: number;
  guid?: string;
  name: string;
  /** Why it was stopped by us. */
  why?: VisitRefusal;
  /** The look at its address, which a small file is faster than. */
  looked?: Promise<unknown>;
  got: ReturnType<typeof Promise.withResolvers<{ file: string; name: string }>>;
}

/**
 * What a Visit's Chrome says of its downloads. One is let through at a time, the first that begins while a command waits for
 * one: any other is stopped as it begins, and what came of it goes.
 */
export class Downloads {
  private wanted: Wanted | null = null;

  constructor(
    private readonly opts: {
      folder: string;
      cancel: (guid: string) => void;
      /** Why nothing may come from this address, or null. */
      whyNot: (url: string) => Promise<VisitRefusal | null>;
    },
  ) {}

  next(most: number): Coming {
    const got = Promise.withResolvers<{ file: string; name: string }>();
    got.promise.catch(() => {});
    const wanted: Wanted = {
      ...{ most, got, name: "", hasBegun: false, done: got.promise },
      drop: (refusal) => {
        if (wanted.guid && refusal) return this.stop(wanted, refusal);
        if (wanted.guid) this.opts.cancel(wanted.guid);
        if (this.wanted === wanted) this.wanted = null;
      },
    };
    this.wanted = wanted;
    return wanted;
  }

  /** `Browser.downloadWillBegin`. */
  begins({ guid, url, suggestedFilename }: Record<string, unknown>) {
    const its = this.wanted;
    if (!its || its.guid) return this.opts.cancel(String(guid));
    Object.assign(its, { guid: String(guid), name: String(suggestedFilename), hasBegun: true });
    its.looked = this.opts.whyNot(String(url)).then(
      (why) => why && this.stop(its, why),
      () => this.stop(its, STOPPED),
    );
  }

  /** `Browser.downloadProgress`. */
  goesOn({ guid, state, totalBytes, receivedBytes }: Record<string, unknown>) {
    const its = this.wanted?.guid === guid ? this.wanted : null;
    if (!its) {
      // It ended before it could be stopped.
      if (state === "completed") this.remove(guid);
      return;
    }
    if (state === "canceled") return this.settle(its, its.why ?? { ...STOPPED, what: its.name });
    if (Number(totalBytes) > its.most || Number(receivedBytes) > its.most)
      this.stop(its, { code: "message_too_large", what: its.name });
    if (state !== "completed") return;
    void its.looked?.then(() => {
      if (its.why) return this.settle(its, its.why);
      its.got.resolve({ file: String(guid), name: its.name });
      if (this.wanted === its) this.wanted = null;
    });
  }

  private remove(guid: unknown) {
    void rm(path.join(this.opts.folder, String(guid)), { force: true }).catch(() => {});
  }
  private stop(its: Wanted, why: VisitRefusal) {
    if (its.why) return;
    its.why = why;
    this.opts.cancel(String(its.guid));
    setTimeout(() => this.settle(its, why), STOPS_MS);
  }
  private settle(its: Wanted, why: VisitRefusal) {
    this.remove(its.guid);
    its.got.reject(new Refused(why));
    if (this.wanted === its) this.wanted = null;
  }
}
const STOPPED: VisitRefusal = { code: "navigation_stalled", reason: "download_failed" };
