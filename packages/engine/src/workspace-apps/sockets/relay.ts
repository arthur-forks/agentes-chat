/**
 * One socket of an app's code, joined to the one that was dialled for it (ADR 0408 §9, §10): each message passed on whole
 * and in order, a side read no further while the other has too much waiting, and a closing that lets go of both. It acts
 * as it hears something and as the room looks at it (`room.ts`), and has no clock of its own.
 */
import {
  APP_SOCKET_DELIVER_MS,
  APP_SOCKET_GOODBYE_MS,
  APP_SOCKET_RESUME_BYTES,
  APP_SOCKET_SLOW_MS,
  APP_SOCKET_WAITING_BYTES,
  type AppSocketHeard,
  type AppSocketOver,
  type SocketEnd,
} from "@agenteschat/adapters";
import type { Dialled } from "./dial";

/** What the server closes a socket with, as the app's code reads it. No code: nothing of it reaches the code but a cut. */
const CLOSINGS = {
  host_removed: { code: 4403, waits: true },
  account_removed: { code: 4403, waits: true },
  message_too_big: { code: 1009, waits: true },
  too_slow: { code: 1013, waits: true },
  restarting: { code: 1012, waits: true },
  call_ended: { code: 1001, waits: false },
  generation_retired: { code: 1001, waits: false },
  /** The service sent what no WebSocket may. */
  broken: { code: null, waits: true },
  app_ended: { code: null, waits: false },
} satisfies Record<string, { code: number | null; waits: boolean }>;
/** Why the server closed one: the words of the list, which are all that is kept of a closing but its code. */
export type ClosingReason = keyof typeof CLOSINGS;
/** `server_ended`: the server that relayed it was gone, and with it the socket. Another one wrote that down. */
export type AppSocketReason = ClosingReason | "server_ended";
export const APP_SOCKET_REASONS = [...(Object.keys(CLOSINGS) as ClosingReason[]), "server_ended"] as const;

export interface SocketClosed {
  /** As the app's code reads it, or as it said it. Null: it reads a cut, or nothing at all. */
  code: number | null;
  /** The server's own. */
  reason: AppSocketReason | null;
  by: "app" | "service" | "server";
}

export interface RelayLimits {
  waiting: number;
  resume: number;
  slowMs: number;
  deliverMs: number;
  goodbyeMs: number;
}
export const RELAY_LIMITS: RelayLimits = {
  waiting: APP_SOCKET_WAITING_BYTES,
  resume: APP_SOCKET_RESUME_BYTES,
  slowMs: APP_SOCKET_SLOW_MS,
  deliverMs: APP_SOCKET_DELIVER_MS,
  goodbyeMs: APP_SOCKET_GOODBYE_MS,
};

export interface Passed {
  messages: number;
  bytes: number;
}

export interface Relay {
  join(app: SocketEnd): AppSocketHeard;
  /** The app was gone before its end was open. */
  drop(): void;
  close(why: ClosingReason): void;
  /** Lets it go on, and closes what is late. `isStopped`: it is to read neither side. */
  look(now: number, isStopped: boolean): void;
  /** Bytes that wait here, and of messages that haven't all come. */
  readonly held: number;
  /** Of these the ones of messages that haven't all come, and that it goes on reading for. */
  readonly unfinished: number;
  readonly toApp: Readonly<Passed>;
  readonly toService: Readonly<Passed>;
  /** Nothing of it is left. */
  readonly isOver: boolean;
}

/** How one side is let go of. */
interface Farewell {
  /** Null: it reads a cut. */
  close: { code?: number; reason?: string } | null;
  /** It gets what waits for it first, until then. Null: for as long as it goes on taking it. */
  until: number | null;
  /** What it has to answer the close, once it was sent: from then on, or until this time. */
  goodbyeMs: number;
  cutAt?: number;
  isSent: boolean;
}

interface Side {
  end: SocketEnd | null;
  /** It is read no further, for the other has too much waiting. */
  isHeld: boolean;
  isPaused: boolean;
  isClosed: boolean;
  farewell: Farewell | null;
  passed: Passed;
}
const side = (end: SocketEnd | null): Side => ({
  end,
  isHeld: false,
  isPaused: false,
  isClosed: false,
  farewell: null,
  passed: { messages: 0, bytes: 0 },
});

export function createRelay(
  dialled: Dialled,
  { onClosed, clock, limits }: { onClosed: (closed: SocketClosed) => void; clock: () => number; limits: RelayLimits },
): Relay {
  const service = side(dialled.end);
  const app = side(null);
  let closed: SocketClosed | null = null;
  /** The app's end was cut, and until then somebody may say why. */
  let untold: number | null = null;
  /** Neither side may be read, as the room last said. */
  let isStopped = false;
  /** Of what the service took: how much by when, while the app is held for it. */
  let slow: { taken: number; at: number } | null = null;

  const settle = (how: SocketClosed) => {
    untold = null;
    if (closed) return;
    closed = how;
    onClosed(how);
  };
  const cut = (one: Side) => {
    one.isClosed = true;
    one.end?.cut();
  };
  const bidFarewell = (one: Side, farewell: Omit<Farewell, "isSent">) => {
    if (one.isClosed || one.farewell) return;
    one.farewell = { ...farewell, isSent: false };
  };
  /** The service is told as the server ends it for a reason of its own: behind what waits, and with no word why. */
  const leaveService = (now: number) =>
    bidFarewell(service, { close: { code: 1001 }, until: now + limits.goodbyeMs, goodbyeMs: limits.goodbyeMs });
  /** Neither side is heard any more. */
  const isEnding = () => closed !== null || untold !== null;

  function say(one: Side, now: number) {
    const { end, farewell } = one;
    if (!end || !farewell || one.isClosed) return;
    if (farewell.isSent) {
      if (now >= (farewell.cutAt as number)) cut(one);
      return;
    }
    if (end.waiting > 0 && (farewell.until === null || now < farewell.until)) return;
    if (end.waiting > 0 || !farewell.close) return cut(one);
    farewell.isSent = true;
    farewell.cutAt ??= now + farewell.goodbyeMs;
    const { code, reason } = farewell.close;
    try {
      end.close(code, reason);
    } catch {
      // A code that no program may send: only the end of it is passed on.
      end.close();
    }
    hearGoodbye(one);
  }
  /** Its answer is read, or it would never be heard. But whatever comes before that takes room, which there must be. */
  function hearGoodbye(one: Side) {
    if (one.isClosed || !one.farewell?.isSent) return;
    if (isStopped) one.end?.pause();
    else one.end?.resume();
  }

  /** A service that takes too little for too long, while something is held for it. */
  function isTooSlow(now: number): boolean {
    const end = service.end as SocketEnd;
    const waits = service.farewell?.until === null && !service.farewell.isSent;
    if ((!app.isHeld && !waits) || service.isClosed) {
      slow = null;
      return false;
    }
    const taken = service.passed.bytes - end.waiting;
    if (!slow || taken - slow.taken >= limits.resume) slow = { taken, at: now };
    return now - slow.at >= limits.slowMs;
  }

  function read(one: Side, other: Side) {
    if (!one.end || one.isClosed) return;
    const waiting = other.isClosed ? 0 : (other.end?.waiting ?? 0);
    if (waiting > limits.waiting) one.isHeld = true;
    else if (waiting <= limits.resume) one.isHeld = false;
    const pauses = one.isHeld || isStopped;
    if (pauses === one.isPaused) return;
    one.isPaused = pauses;
    if (pauses) one.end.pause();
    else one.end.resume();
  }

  function pass(from: Side, to: Side, message: string | Uint8Array) {
    if (isEnding() || to.farewell || !to.end) return;
    to.passed.messages += 1;
    to.passed.bytes += Buffer.byteLength(message);
    to.end.send(message);
    // At once, and not as the room looks: the next message may be there already.
    if (!from.isHeld && to.end.waiting > limits.waiting) read(from, to);
  }

  function close(why: ClosingReason) {
    if (isEnding()) return;
    const now = clock();
    const { code, waits } = CLOSINGS[why];
    settle({ code, reason: why, by: "server" });
    for (const one of [app, service]) one.end?.pause();
    if (why === "too_slow" || why === "broken" || why === "message_too_big") cut(service);
    else leaveService(now);
    if (why === "app_ended") cut(app);
    else
      bidFarewell(app, {
        close: code === null ? null : { code, reason: why },
        until: waits ? now + limits.deliverMs : now,
        goodbyeMs: limits.goodbyeMs,
        // One time for all of it: what it was sent may still be on its way as it reads here as taken.
        ...(waits ? { cutAt: now + limits.deliverMs + limits.goodbyeMs } : {}),
      });
    look(now);
  }

  function look(now: number) {
    if (untold !== null && now >= untold) settle({ code: null, reason: "app_ended", by: "server" });
    if (isTooSlow(now)) {
      if (closed) cut(service);
      else return close("too_slow");
    }
    say(app, now);
    say(service, now);
    if (isEnding()) return [app, service].forEach(hearGoodbye);
    read(service, app);
    read(app, service);
  }

  const relay: Relay = {
    join(end) {
      app.end = end;
      dialled.hear({
        message: (message) => pass(service, app, message),
        closed(code, reason, broken) {
          if (service.isClosed) return;
          if (broken) close(broken === "protocol" ? "broken" : broken);
          service.isClosed = true;
          if (isEnding()) return;
          const now = clock();
          const isCut = code === 1006;
          settle({ code: isCut || code === 1005 ? null : code, reason: null, by: "service" });
          bidFarewell(app, {
            close: isCut ? null : code === 1005 ? {} : { code, reason },
            until: now + limits.deliverMs,
            goodbyeMs: limits.goodbyeMs,
            cutAt: now + limits.deliverMs + limits.goodbyeMs,
          });
          look(now);
        },
      });
      return {
        message: (message) => pass(app, service, message),
        closed(code, reason, broken) {
          if (app.isClosed) return;
          app.isClosed = true;
          if (isEnding()) return;
          const now = clock();
          if (broken || code === 1006) {
            leaveService(now);
            if (broken) settle({ code: null, reason: broken === "protocol" ? "broken" : broken, by: "server" });
            else untold = now + limits.goodbyeMs;
          } else {
            settle({ code: code === 1005 ? null : code, reason: null, by: "app" });
            bidFarewell(service, {
              close: code === 1005 ? {} : { code, reason },
              until: null,
              goodbyeMs: limits.deliverMs,
            });
            service.end?.pause();
          }
          look(now);
        },
        over(why: AppSocketOver) {
          if (untold !== null) settle({ code: CLOSINGS[why].code, reason: why, by: "server" });
          else close(why);
        },
      };
    },
    drop() {
      app.isClosed = true;
      if (isEnding()) return;
      settle({ code: null, reason: "call_ended", by: "server" });
      leaveService(clock());
    },
    close,
    look(now, stopped) {
      isStopped = stopped;
      look(now);
    },
    get held() {
      const its = (one: Side) => (one.isClosed || !one.end ? 0 : one.end.waiting + one.end.unfinished);
      return its(app) + its(service);
    },
    get unfinished() {
      const its = (one: Side) => (one.isClosed || !one.end ? 0 : one.end.unfinished);
      return isEnding() ? 0 : its(app) + its(service);
    },
    toApp: app.passed,
    toService: service.passed,
    get isOver() {
      return closed !== null && app.isClosed && service.isClosed;
    },
  };
  return relay;
}
