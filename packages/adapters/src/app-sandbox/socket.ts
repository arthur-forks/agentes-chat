/**
 * A WebSocket that an app's code opens, as `AppCall.ask` answers it (ADR 0408 §9): with an `AppSocketAnswer` in place of a
 * response. Whoever answers joins the app's end to the service's, and is told why the app's code can use it no longer.
 */

/** Why the app's side is over: its call ended, the call of a Listener's copy was given up, or its process is gone. */
export type AppSocketOver = "call_ended" | "generation_retired" | "app_ended";

/** One end of a socket, its messages whole. Text as a string, anything else as bytes. */
export interface SocketEnd {
  send(message: string | Uint8Array): void;
  /** Bytes of what was sent that the other side hasn't taken. */
  readonly waiting: number;
  /** Bytes of a message of the other side's that hasn't all come. */
  readonly unfinished: number;
  /** Reads no more of the other side. What had come before may still be heard. */
  pause(): void;
  resume(): void;
  /** Sends a close. What waits is lost unless `waiting` is none. */
  close(code?: number, reason?: string): void;
  /** Ends it at once, with no word to the other side. */
  cut(): void;
}
/** What is heard of one. `closed` comes once, and nothing after it. */
export interface SocketHeard {
  message(message: string | Uint8Array): void;
  /** `broken`: the other side sent what no WebSocket may, or a message over the limit, and was hung up on. */
  closed(code: number, reason: string, broken?: "message_too_big" | "protocol"): void;
}
/** What is heard of the app's end. */
export interface AppSocketHeard extends SocketHeard {
  /** The code that opened it is done with it, for good. It may come before `closed` or after it. */
  over(why: AppSocketOver): void;
}

export class AppSocketAnswer extends Response {
  constructor(
    /** The sub-protocol the service chose. */
    readonly protocol: string | null,
    /** Joins the app's end, once it is open. */
    readonly join: (app: SocketEnd) => AppSocketHeard,
    /** In place of `join` where the app was gone by then. */
    readonly drop: () => void,
  ) {
    super(null);
  }
}
