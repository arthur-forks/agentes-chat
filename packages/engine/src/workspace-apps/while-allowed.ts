import { APP_REACH_LOOK_MS } from "@agenteschat/adapters";

/**
 * Looks again and again, one look at a time, until what it answers is called. A look that throws couldn't be had: the next
 * one is.
 */
export function keepLooking(look: () => Promise<void>): () => void {
  let isLooking = false;
  const looking = setInterval(() => {
    if (isLooking) return;
    isLooking = true;
    look()
      .catch(() => {})
      .finally(() => {
        isLooking = false;
      });
  }, APP_REACH_LOOK_MS);
  looking.unref?.();
  return () => clearInterval(looking);
}

/**
 * Runs a call of an app's for as long as what lets it be made stands (ADR 0401 §3: a piece taken back has effect at
 * once). `refused` is asked again and again meanwhile: once it answers why the call may not go on, the call is given up,
 * and that is thrown. One that ends before the first look is as any other.
 */
export async function whileAllowed<T>(
  refused: () => Promise<Error | null>,
  signal: AbortSignal | undefined,
  call: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const cut = new AbortController();
  const end = keepLooking(async () => {
    const why = await refused();
    if (why) cut.abort(why);
  });
  try {
    return await call(signal ? AbortSignal.any([signal, cut.signal]) : cut.signal);
  } finally {
    end();
  }
}

/** The same for bytes on their way: they end where the look finds why they may not go on. */
export async function* piecesWhile(
  refused: () => Promise<Error | null>,
  pieces: AsyncIterable<Uint8Array> | Iterable<Uint8Array>,
): AsyncGenerator<Uint8Array> {
  let stops: Error | null = null;
  const end = keepLooking(async () => {
    stops ??= await refused();
  });
  try {
    for await (const piece of pieces) {
      if (stops) throw stops;
      yield piece;
    }
    if (stops) throw stops;
  } finally {
    end();
  }
}
