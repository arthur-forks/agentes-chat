/** One piece of work that goes out to a service, done by one caller at a time over every process, and waited for by the rest. */
export interface Leased<T> {
  /** Takes it for a while, in the database: false where someone else has it. */
  take(): Promise<boolean>;
  work(): Promise<T>;
  /** Lets it go. Where the process died instead, it ends by itself. */
  give(): Promise<unknown>;
  /** What came of it, once someone else did it. Null: nothing yet, so it is taken again. */
  done(): Promise<{ value: T } | null>;
}

/** How often whoever waits looks again. */
const LOOK_MS = 200;

export async function underLease<T>({ take, work, give, done }: Leased<T>): Promise<T> {
  for (;;) {
    if (await take()) {
      try {
        return await work();
      } finally {
        await give().catch(() => {});
      }
    }
    const over = await done();
    if (over) return over.value;
    await Bun.sleep(LOOK_MS);
  }
}
