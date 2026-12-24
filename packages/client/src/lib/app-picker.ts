/**
 * The files a person adds on an app's page (ADR 0415 §5), the same behind the web's dialog and the phone's screen. The
 * server takes every one of them as the person presses Add, while what stands for the folder still opens it. Then their
 * bytes go up, one file after another, and are only then put in the app's files, so that a Cancel before the end leaves
 * nothing there. The page hears the paths, once, at the end.
 */
import { APP_FILE_BYTES } from "@agenteschat/adapters/app-guards";
import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { useApi } from "../api/context";
import { useMaxFileBytes } from "../api/queries";
import type { WorkspaceAppAddedFile } from "../api/types";
import type { PartUploadOptions } from "../api/upload";
import { byPercent } from "./files";
import type { AppPick } from "./workspace-app-bridge";

export interface PickedItem {
  id: number;
  file: File;
  /** `chosen`: also while it waits for its turn. `sent`: its bytes are there and wait for the others'. */
  status: "chosen" | "sending" | "sent" | "added" | "failed";
  /** The share sent so far, 0 to 1. */
  progress: number;
  /** Why it failed. */
  error?: unknown;
}

export interface Picks {
  items: readonly PickedItem[];
  /** `adding`: past the point where a Cancel takes everything back. */
  stage: "choosing" | "sending" | "adding";
  /** What was refused of what the person chose last. */
  refused: { larger: string[]; more: boolean };
}

type Send = (file: File, options: PartUploadOptions) => Promise<WorkspaceAppAddedFile>;
interface Going extends PickedItem {
  stop?: AbortController;
  /** What it waits for: its turn to go up, or for the others to be there before it is put in the app's files. */
  release?: () => void;
  added?: WorkspaceAppAddedFile;
}

const NONE: Picks["refused"] = { larger: [], more: false };
const GONE = () => Object.assign(new Error("Canceled"), { name: "AbortError" });

export class AppPicks {
  private items: Going[] = [];
  private started = false;
  private refused = NONE;
  private last = 0;
  private over = false;
  private now: Picks = { items: [], stage: "choosing", refused: NONE };
  private readonly hearing = new Set<() => void>();

  constructor(
    private readonly send: Send,
    private readonly most: number,
    private readonly maxBytes: number,
    private readonly done: (files: WorkspaceAppAddedFile[] | null, isCanceled: boolean) => void,
  ) {}

  subscribe = (hear: () => void) => {
    this.hearing.add(hear);
    return () => void this.hearing.delete(hear);
  };
  read = () => this.now;

  private tell(): void {
    const isAdding = this.started && this.items.length > 0 && this.items.every(({ status }) => inPlace(status));
    this.now = {
      items: this.items.map(({ id, file, status, progress, error }) => ({ id, file, status, progress, error })),
      stage: !this.started ? "choosing" : isAdding ? "adding" : "sending",
      refused: this.refused,
    };
    for (const hear of [...this.hearing]) hear();
  }

  /** Chooses these too: what is too large or one too many stays out, and is said. */
  choose(files: readonly File[]): void {
    if (this.started || this.over) return;
    const fit = files.filter(({ size }) => size <= this.maxBytes);
    const room = this.most - this.items.length;
    this.refused = {
      larger: files.filter(({ size }) => size > this.maxBytes).map(({ name }) => name),
      more: fit.length > room,
    };
    for (const file of fit.slice(0, room)) this.items.push({ id: ++this.last, file, status: "chosen", progress: 0 });
    this.tell();
  }

  /** Takes one out, chosen or failed. */
  remove(id: number): void {
    const out = this.items.find((one) => one.id === id && (one.status === "chosen" || one.status === "failed"));
    out?.stop?.abort();
    this.items = this.items.filter((one) => one !== out);
    this.refused = NONE;
    if (this.items.length === 0) this.started = false;
    this.tell();
    this.next();
  }

  /** Sends what is chosen, and again what failed. */
  start(): void {
    if (this.items.length === 0 || this.over) return;
    const going = this.items.filter(({ status }) => status === "failed" || (status === "chosen" && !this.started));
    this.started = true;
    this.refused = NONE;
    for (const one of going) void this.upload(one);
    this.tell();
  }

  /** One at a time: each goes in several parts at once already. */
  private next(): void {
    if (!this.started || this.over || this.items.some(({ status }) => status === "sending")) return;
    const waiting = this.items.filter(({ status }) => status === "chosen");
    const one = waiting.find(({ release }) => release);
    if (one) {
      one.status = "sending";
      one.release?.();
      this.tell();
      return;
    }
    if (waiting.length > 0 || this.items.some(({ status }) => status === "failed")) return;
    // Every byte is there: from here on they are the app's.
    if (this.items.every(({ status }) => status === "added")) this.end();
    else for (const { release } of this.items) release?.();
  }

  private async upload(one: Going): Promise<void> {
    const stop = new AbortController();
    Object.assign(one, { status: "chosen", progress: 0, error: undefined, stop });
    const held = () =>
      new Promise<void>((go, end) => {
        stop.signal.addEventListener("abort", () => end(GONE()), { once: true });
        one.release = () => {
          one.release = undefined;
          go();
        };
        this.next();
      });
    try {
      one.added = await this.send(one.file, {
        signal: stop.signal,
        onProgress: byPercent((progress) => {
          one.progress = progress;
          this.tell();
        }),
        onceBegun: held,
        onceSent: () => {
          Object.assign(one, { status: "sent", progress: 1 });
          this.tell();
          return held();
        },
      });
      one.status = "added";
    } catch (error) {
      if (stop.signal.aborted) return;
      Object.assign(one, { status: "failed", progress: 0, error });
    }
    one.release = undefined;
    this.tell();
    this.next();
  }

  /** Stops. What the app already has by then, after one that failed at the very end, the page hears of. */
  cancel(): void {
    if (this.over) return;
    for (const { stop, status } of this.items) if (status !== "added") stop?.abort();
    this.end(true);
  }

  private end(isCanceled = false): void {
    this.over = true;
    const added = this.items.flatMap((one) => one.added ?? []);
    this.done(added.length > 0 ? added : null, isCanceled);
  }
}
const inPlace = (status: PickedItem["status"]) => status === "sent" || status === "added";

/**
 * One asking of a page's, from the files that came with it to `done`. A dialog that goes away while files are on their
 * way cancels them.
 */
export function useAppPicks(
  orgId: string,
  app: string,
  ask: AppPick,
  /** `isCanceled`: by `cancel`, or as the dialog went away. There may be files even so. */
  done: (files: WorkspaceAppAddedFile[] | null, isCanceled: boolean) => void,
) {
  const api = useApi();
  const maxBytes = Math.min(APP_FILE_BYTES, useMaxFileBytes());
  const last = useRef(done);
  last.current = done;
  // biome-ignore lint/correctness/useExhaustiveDependencies: one for each asking
  const picks = useMemo(() => {
    const mine = new AppPicks(
      (file, options) => api.workspaceApps.addFile(orgId, app, ask.to, file, options),
      ask.most,
      maxBytes,
      (files, isCanceled) => last.current(files, isCanceled),
    );
    if (ask.files.length > 0) mine.choose(ask.files);
    return mine;
  }, [ask]);
  const left = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    clearTimeout(left.current);
    // Not at once: React's development mode takes an effect down and puts it back.
    return () => {
      left.current = setTimeout(() => picks.cancel());
    };
  }, [picks]);
  const now = useSyncExternalStore(picks.subscribe, picks.read, picks.read);
  return {
    ...now,
    maxBytes,
    choose: useCallback((files: readonly File[]) => picks.choose(files), [picks]),
    remove: useCallback((id: number) => picks.remove(id), [picks]),
    start: useCallback(() => picks.start(), [picks]),
    cancel: useCallback(() => picks.cancel(), [picks]),
  };
}
