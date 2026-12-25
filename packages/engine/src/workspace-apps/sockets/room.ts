/**
 * Every socket that this server process relays, and the room they have here (ADR 0408 §12): how many an app, a Listener's
 * copy and a workspace may have open, and how many bytes the relays of one workspace and of all may hold. Past that a
 * workspace's sockets are read no further, both sides of them, until most of it was taken: nothing is lost by it, and no
 * other workspace's wait. What the operator reads of sockets is counted here, by workspace: numbers, and never a host.
 */
import {
  APP_SOCKET_MESSAGE_BYTES,
  APP_SOCKETS_HELD,
  APP_SOCKETS_HELD_PER_ORG,
  APP_SOCKETS_OPEN,
  APP_SOCKETS_OPEN_PER_COPY,
  APP_SOCKETS_OPEN_PER_ORG,
} from "@agenteschat/adapters";
import type { AppRef } from "../database";
import { refusal } from "../database/answers";
import type { AppSocketReason, Relay, SocketClosed } from "./relay";

export interface RoomLimits {
  open: number;
  openPerCopy: number;
  openPerOrg: number;
  held: number;
  heldPerOrg: number;
}
export const ROOM_LIMITS: RoomLimits = {
  open: APP_SOCKETS_OPEN,
  openPerCopy: APP_SOCKETS_OPEN_PER_COPY,
  openPerOrg: APP_SOCKETS_OPEN_PER_ORG,
  held: APP_SOCKETS_HELD,
  heldPerOrg: APP_SOCKETS_HELD_PER_ORG,
};

/** Of what a workspace, or everything here, may hold: where it is read again. */
const RESUMES_AT = 1 / 4;
/** How often it looks while something waits or ends, and while all is quiet. */
const LOOK_MS = 20;
const QUIET_LOOK_MS = 50;
/** One that is read on alone gives way to the next after so long without a byte. */
const STALLED_MS = 1000;

/** What closed one, in a word: the server's own, or whose it was. */
export type SocketClosing = AppSocketReason | "by_app" | "by_service";
export interface SocketNumbers {
  open: number;
  /** Closed for the app's code, and not let go of by the service yet. */
  ending: number;
  /** Bytes the relays hold now. */
  held: number;
  /** Closed since this server started, by why. */
  closed: Partial<Record<SocketClosing, number>>;
}

/** A place that is taken, from before the service is dialled. */
export interface Place {
  /** The workspace's is taken until nothing of the relay is left: a service that won't let go of one holds room here. */
  give(relay: Relay): void;
  /** It is closed, or never opened: its app, and its copy, may open another. */
  free(): void;
}

interface Org {
  places: Set<Relay>;
  /** Being dialled. */
  dialled: number;
  open: number;
  held: number;
  isStopped: boolean;
  /** While it is stopped, the one that may finish a message, or messages that never all come would keep it so. */
  alone: { relay: Relay; unfinished: number; at: number } | null;
  /** What it held as it was stopped. */
  heldThen: number;
}

/** Its places that are taken. */
const taken = ({ dialled, places }: Org) => dialled + [...places].filter(({ isOver }) => !isOver).length;

export interface Room {
  /** Throws `too_many_sockets`. */
  take(app: AppRef): Place;
  /** Counts how one closed. */
  closed(orgId: string, how: SocketClosed): void;
  numbers(orgId?: string): SocketNumbers;
  /** The workspaces that have sockets here, or had. */
  orgs(): string[];
  /** Once none is left, or this long after. */
  empty(ms: number): Promise<void>;
  end(): void;
}

export function createRoom({
  clock = () => performance.now(),
  limits = ROOM_LIMITS,
}: {
  clock?: () => number;
  limits?: RoomLimits;
} = {}): Room {
  const orgs = new Map<string, Org>();
  const counts = new Map<string, number>();
  const closings = new Map<string, Partial<Record<SocketClosing, number>>>();
  /** The server is past what it may hold in all. */
  let isFull = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let wasQuiet = true;

  const count = (name: string, by: 1 | -1) => {
    const now = (counts.get(name) ?? 0) + by;
    if (now === 0) counts.delete(name);
    else counts.set(name, now);
  };

  /** Which of a stopped workspace's sockets may read on. */
  function choose(org: Org, now: number): Relay | null {
    if (org.held > org.heldThen + APP_SOCKET_MESSAGE_BYTES) return null;
    const { alone } = org;
    if (alone?.relay.unfinished) {
      if (alone.relay.unfinished !== alone.unfinished) {
        [alone.unfinished, alone.at] = [alone.relay.unfinished, now];
        return alone.relay;
      }
      if (now - alone.at < STALLED_MS) return alone.relay;
    }
    const waiting = [...org.places].filter(({ unfinished }) => unfinished > 0);
    const after = alone ? waiting.indexOf(alone.relay) + 1 : 0;
    const relay = waiting[after % Math.max(waiting.length, 1)] ?? null;
    org.alone = relay && { relay, unfinished: relay.unfinished, at: now };
    return relay;
  }

  function look() {
    const now = clock();
    let all = 0;
    let withSome = 0;
    for (const org of orgs.values()) {
      org.held = 0;
      for (const relay of org.places) org.held += relay.held;
      all += org.held;
      if (org.held > 0) withSome += 1;
    }
    if (all > limits.held) isFull = true;
    else if (all <= limits.held * RESUMES_AT) isFull = false;
    // Whoever holds more than an even part of it is who makes it full.
    const most = isFull ? Math.min(limits.heldPerOrg, limits.held / Math.max(withSome, 1)) : limits.heldPerOrg;
    wasQuiet = all === 0;
    for (const org of orgs.values()) {
      if (!org.isStopped && org.held > most) [org.isStopped, org.heldThen, org.alone] = [true, org.held, null];
      else if (org.held <= most * RESUMES_AT) org.isStopped = false;
      const alone = org.isStopped ? choose(org, now) : null;
      for (const relay of [...org.places]) relay.look(now, org.isStopped && relay !== alone);
    }
    for (const [id, org] of orgs) {
      for (const relay of org.places) if (relay.isOver) org.places.delete(relay);
      if (org.dialled + org.places.size === 0) orgs.delete(id);
    }
    timer = undefined;
    keepLooking();
  }
  function keepLooking() {
    if (timer || orgs.size === 0) return;
    timer = setTimeout(look, wasQuiet ? QUIET_LOOK_MS : LOOK_MS);
    timer.unref?.();
  }

  return {
    take(app) {
      const org = orgs.get(app.orgId) ?? {
        ...{ places: new Set<Relay>(), dialled: 0, open: 0, held: 0, isStopped: false, alone: null, heldThen: 0 },
      };
      const names = [app.id, ...(app.copy ? [`${app.copy.id} ${app.copy.generation}`] : [])];
      const tooMany = (what: string) => refusal("too_many_sockets", { what, retryable: true });
      if (app.copy && (counts.get(names[1] as string) ?? 0) >= limits.openPerCopy) throw tooMany("listener_key");
      if ((counts.get(app.id) ?? 0) >= limits.open) throw tooMany("app");
      if (taken(org) >= limits.openPerOrg) throw tooMany("workspace");
      orgs.set(app.orgId, org);
      org.dialled += 1;
      org.open += 1;
      for (const name of names) count(name, 1);
      let [isGiven, isFree] = [false, false];
      return {
        give(relay) {
          isGiven = true;
          org.dialled -= 1;
          org.places.add(relay);
          keepLooking();
        },
        free() {
          if (isFree) return;
          isFree = true;
          org.open -= 1;
          if (!isGiven) org.dialled -= 1;
          for (const name of names) count(name, -1);
          keepLooking();
        },
      };
    },
    closed(orgId, { reason, by }) {
      const its = closings.get(orgId) ?? {};
      const word: SocketClosing = reason ?? (by === "app" ? "by_app" : "by_service");
      closings.set(orgId, { ...its, [word]: (its[word] ?? 0) + 1 });
    },
    numbers(orgId) {
      const sum: SocketNumbers = { open: 0, ending: 0, held: 0, closed: {} };
      for (const [id, org] of orgs) {
        if (orgId !== undefined && id !== orgId) continue;
        sum.open += org.open;
        sum.ending += taken(org) - org.open;
        for (const relay of org.places) sum.held += relay.held;
      }
      for (const [id, its] of closings) {
        if (orgId !== undefined && id !== orgId) continue;
        for (const [word, times] of Object.entries(its) as [SocketClosing, number][])
          sum.closed[word] = (sum.closed[word] ?? 0) + times;
      }
      return sum;
    },
    orgs: () => [...new Set([...orgs.keys(), ...closings.keys()])],
    async empty(ms) {
      const until = performance.now() + ms;
      while (orgs.size > 0 && performance.now() < until) await Bun.sleep(LOOK_MS);
    },
    end() {
      clearTimeout(timer);
      timer = undefined;
    },
  };
}
