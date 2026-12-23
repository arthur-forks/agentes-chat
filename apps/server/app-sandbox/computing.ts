import { APP_COMPUTING_MS, APP_COMPUTING_SHARE, APP_SMALL_CALL_MS } from "@agenteschat/adapters/app-guards";

/** A process's main thread since its start, in milliseconds: on a processor, and waiting for one. */
export interface ThreadTime {
  ran: number;
  waited: number;
}

/** Computing for less than this share of the time since the last small call, a process is asked none (`due`). */
const BUSY_SHARE = 0.5;

/**
 * The limit on unbroken computing (ADR 0402 §10), for one process. Its clock is the time the supervisor let the process
 * run, `let` in milliseconds, which stands still while the process is stopped.
 */
export class Computing {
  private readonly readings: { let: number; busy: number }[] = [];
  private finishedAt = Number.NEGATIVE_INFINITY;
  private asked = { let: 0, busy: 0 };

  /** A call finished, or the small call was answered. */
  finished(letRun: number) {
    this.finishedAt = letRun;
  }

  /** At each reading. True: it computed for too long on end, and is to be killed. */
  read(letRun: number, { ran, waited }: ThreadTime): boolean {
    const last = { let: letRun, busy: ran + waited };
    this.readings.push(last);
    // The window starts at the latest reading that is far enough back.
    while ((this.readings[1]?.let ?? letRun) <= letRun - APP_COMPUTING_MS) this.readings.shift();
    const [first = last] = this.readings;
    const window = letRun - first.let;
    if (window < APP_COMPUTING_MS || this.finishedAt > first.let) return false;
    return last.busy - first.busy >= APP_COMPUTING_SHARE * window;
  }

  /**
   * Whether the supervisor's small call is due: once a second, to a process that computed for half of it. In a window
   * that ends in a kill at most a tenth of the time is idle, so every second of it is one of those.
   */
  due(letRun: number): boolean {
    const busy = this.readings.at(-1)?.busy ?? 0;
    const since = letRun - this.asked.let;
    if (since < APP_SMALL_CALL_MS) return false;
    const computed = busy - this.asked.busy;
    this.asked = { let: letRun, busy };
    return computed >= BUSY_SHARE * since;
  }
}
