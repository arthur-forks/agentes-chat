import { APP_REACH_LOOK_MS } from "@agenteschat/adapters";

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
  let isLooking = false;
  const look = async () => {
    if (isLooking) return;
    isLooking = true;
    try {
      const why = await refused();
      if (why) cut.abort(why);
    } catch {
      // It couldn't be asked: the next look does.
    } finally {
      isLooking = false;
    }
  };
  const looking = setInterval(() => void look(), APP_REACH_LOOK_MS);
  looking.unref?.();
  try {
    return await call(signal ? AbortSignal.any([signal, cut.signal]) : cut.signal);
  } finally {
    clearInterval(looking);
  }
}
