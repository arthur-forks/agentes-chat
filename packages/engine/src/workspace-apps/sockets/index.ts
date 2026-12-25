/**
 * The WebSockets that apps' code opens to outside services (ADR 0408 §9, §10, §12). `outbound.ts` says whether one may be
 * opened and with which secrets, `dial.ts` opens it, `relay.ts` joins it to the app's end, `room.ts` keeps all of them in
 * the room they have, and `records.ts` writes down what a person reads of them.
 */
import { type AppCallKind, AppRefusal, AppSocketAnswer } from "@agenteschat/adapters";
import type { AppRef } from "../database";
import { appItself } from "../database/records";
import { type DialDeps, type Dialling, dialSocket } from "./dial";
import { createSocketRecords, type SocketRecordDeps } from "./records";
import { type ClosingReason, createRelay, RELAY_LIMITS, type Relay, type RelayLimits } from "./relay";
import { createRoom, ROOM_LIMITS, type RoomLimits, type SocketNumbers } from "./room";

export { type AppSocketLine, type AppSocketsAsked, type AppSocketsPage, appSockets } from "./read";
export { APP_SOCKET_REASONS, type AppSocketReason } from "./relay";
export type { SocketClosing, SocketNumbers } from "./room";

export interface AppSocketsDeps extends SocketRecordDeps, DialDeps {
  /** For tests. */
  limits?: Partial<RelayLimits & RoomLimits>;
}

/** What of the app's code opens one. */
export interface Opener {
  kind: AppCallKind;
  name: string;
  step?: string;
}

export interface AppSockets {
  /**
   * Opens one and joins it to the app's end, or throws an `AppRefusal`. `whileOpen` is told how to end it for what a person
   * took back, and what it answers is called once it is closed.
   */
  connect(
    app: AppRef,
    opener: Opener,
    dialling: Dialling,
    whileOpen: (end: (why: ClosingReason) => void) => () => void,
  ): Promise<AppSocketAnswer>;
  /** How many are open, closed and held here: of a workspace, or of this whole server (ADR 0414). */
  numbers(orgId?: string): SocketNumbers;
  /** The workspaces with any here. */
  orgs(): string[];
  /** Every minute: writes down as closed what a server that is gone left open. */
  sweep(): Promise<void>;
  /** Every hour: forgets what is too old, or too much, of what was written down. */
  prune(): Promise<void>;
  /** This process is to end: every app is told to dial again, once it has what waits for it. */
  stop(): Promise<void>;
  /** Once everything so far is written down. */
  settled(): Promise<void>;
}

export function createAppSockets(deps: AppSocketsDeps): AppSockets {
  const limits = { ...RELAY_LIMITS, ...ROOM_LIMITS, ...deps.limits };
  const clock = () => performance.now();
  const room = createRoom({ clock, limits });
  const records = createSocketRecords(deps);
  const relays = new Set<Relay>();
  const ending = new AbortController();
  const stopping = () => new AppRefusal({ code: "stopping", retryable: true });

  return {
    async connect(app, opener, dialling, whileOpen) {
      if (ending.signal.aborted) throw stopping();
      const place = room.take({ ...app, id: appItself(app).id });
      try {
        const signal = AbortSignal.any([dialling.signal, ending.signal]);
        const dialled = await dialSocket(deps, { ...dialling, signal });
        const record = records.opened(app, opener, dialling.url.hostname);
        let closed = () => {};
        const relay = createRelay(dialled, {
          clock,
          limits,
          onClosed(how) {
            place.free();
            room.closed(app.orgId, how);
            relays.delete(relay);
            record.closed(how, relay);
            closed();
          },
        });
        relays.add(relay);
        place.give(relay);
        record.counts(relay);
        closed = whileOpen(relay.close);
        return new AppSocketAnswer(dialled.protocol, relay.join, relay.drop);
      } catch (error) {
        place.free();
        throw ending.signal.aborted ? stopping() : error;
      }
    },
    numbers: room.numbers,
    orgs: room.orgs,
    sweep: records.sweep,
    prune: records.prune,
    settled: records.settled,
    async stop() {
      ending.abort();
      for (const relay of [...relays]) relay.close("restarting");
      await room.empty(limits.deliverMs + 2 * limits.goodbyeMs);
      room.end();
      await records.stop();
    },
  };
}
