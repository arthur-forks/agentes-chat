/**
 * What one app has in flight (ADR 0402 §7), kept where its processes run: the App sandbox's supervisor, and the tests'
 * fake.
 */
import { APP_BYTES_IN_FLIGHT, APP_CALLS_IN_FLIGHT } from "../app-guards";
import type { AppFailure, AppLimitInFlight } from "./protocol";

const reached = (what: AppLimitInFlight): AppFailure => ({ code: "limit_reached", what, retryable: true });

export interface CallInFlight {
  /** Why it may be handed no more answer whole, null where it may. */
  nextAnswer(): AppFailure | null;
  /** An answer it was handed whole: it counts for its largest. */
  hand(bytes: number): void;
  leave(): void;
}

export class InFlight {
  private calls = 0;
  private bytes = 0;

  /** Why the app's next call is refused, null where it isn't. */
  nextCall(): AppFailure | null {
    return this.calls >= APP_CALLS_IN_FLIGHT ? reached("calls_in_flight") : this.full();
  }

  /** A call of `input` bytes. A Listener's is not `counted`: it is always in flight, and nothing here holds it back. */
  enter(input: number, counted: boolean): CallInFlight {
    if (!counted) return { nextAnswer: () => null, hand() {}, leave() {} };
    let largest = 0;
    this.calls++;
    this.bytes += input;
    return {
      nextAnswer: () => this.full(),
      hand: (bytes) => {
        this.bytes += Math.max(0, bytes - largest);
        largest = Math.max(largest, bytes);
      },
      leave: () => {
        this.calls--;
        this.bytes -= input + largest;
      },
    };
  }

  private full(): AppFailure | null {
    return this.bytes >= APP_BYTES_IN_FLIGHT ? reached("bytes_in_flight") : null;
  }
}
