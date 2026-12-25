/**
 * What apps used of the App sandbox (ADR 0413 §3): handed to the servers in numbered batches, each again and again until
 * one says that it is kept. So whichever servers ask, and whatever breaks between here and their database, no second is
 * counted twice and none is lost but those of an App sandbox that ended before it was asked.
 */
import type { AppKillReason, AppUsed, UsedBatch, UsedKept } from "./protocol";

type Whose = Pick<AppUsed, "appId" | "orgId">;

export class Used {
  /** Another start of the App sandbox is another count: its batches begin at 1 again. */
  private readonly boot = crypto.randomUUID();
  private given: UsedBatch = { boot: this.boot, batch: 0, apps: [] };
  /** What the next batch will say, by app. */
  private readonly next = new Map<string, AppUsed>();

  add(
    { appId, orgId }: Whose,
    {
      cpuMs = 0,
      starts = 0,
      kill,
      memoryBytes = 0,
    }: { cpuMs?: number; starts?: number; kill?: AppKillReason; memoryBytes?: number },
  ) {
    const one = this.next.get(appId) ?? { appId, orgId, cpuMs: 0, starts: 0, kills: {}, memoryBytes: 0 };
    one.memoryBytes = Math.max(one.memoryBytes, memoryBytes);
    one.cpuMs += cpuMs;
    one.starts += starts;
    if (kill) one.kills[kill] = (one.kills[kill] ?? 0) + 1;
    this.next.set(appId, one);
  }

  /** `kept`: the last batch that whoever asks knows to be kept. Empty: nothing was used since that one. */
  take(kept: UsedKept | null): UsedBatch {
    const isKept = kept?.boot === this.boot && kept.batch >= this.given.batch;
    if (this.given.apps.length > 0 && !isKept) return this.given;
    const apps: AppUsed[] = [];
    for (const [id, one] of this.next) {
      // In whole milliseconds: what is short of one waits for the rest of it. What it held alone is no news: it only waited.
      const cpuMs = Math.floor(one.cpuMs);
      if (cpuMs === 0 && one.starts === 0 && Object.keys(one.kills).length === 0) continue;
      apps.push({ ...one, cpuMs });
      this.next.set(id, { ...one, cpuMs: one.cpuMs - cpuMs, starts: 0, kills: {}, memoryBytes: 0 });
      if (one.cpuMs === cpuMs) this.next.delete(id);
    }
    this.given = { boot: this.boot, batch: this.given.batch + (apps.length > 0 ? 1 : 0), apps };
    return this.given;
  }
}
