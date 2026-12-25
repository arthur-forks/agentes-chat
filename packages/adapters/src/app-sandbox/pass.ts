/**
 * Two connections joined as one, byte for byte and both ways, each read only as fast as the other takes it. The end of one
 * is passed on once everything before it was written, or a WebSocket's last messages and its close would be lost.
 */
import type { Socket } from "node:net";
import { APP_SOCKET_DELIVER_MS, APP_SOCKET_MESSAGE_BYTES } from "../app-guards";

export interface Pass {
  /** Bytes that came from the far side. */
  readonly came: number;
  /** Bytes for the far side that came out of the near one, past the head of its HTTP message. */
  readonly went: number;
  /** Bytes for the far side that it hasn't taken. */
  readonly waiting: number;
  /** Reads no more of the far side until `resume`. */
  pause(): void;
  resume(): void;
  /** Ends both at once, whatever is still on its way. */
  cut(): void;
}

/** `near` is ours, and `far` what is on the other side of it. `onGone`: once both are closed. */
export function pass(far: Socket, near: Socket, onGone: () => void = () => {}): Pass {
  let [came, went] = [0, 0];
  /** What of the near side's head was looked at. Null: its head is over. */
  let head: Buffer | null = Buffer.alloc(0);
  const countNear = (chunk: Buffer) => {
    if (!head) {
      went += chunk.byteLength;
      return;
    }
    const all = Buffer.concat([head, chunk]);
    const end = all.indexOf("\r\n\r\n");
    if (end < 0) head = all.subarray(-3);
    else [head, went] = [null, all.byteLength - end - 4];
  };
  let [isPaused, isFull] = [false, false];
  const read = () => void (isPaused || isFull ? far.pause() : far.resume());
  const cut = () => {
    far.destroy();
    near.destroy();
  };
  far.on("data", (chunk: Buffer) => {
    came += chunk.byteLength;
    if (near.write(chunk)) return;
    isFull = true;
    read();
  });
  near.on("drain", () => {
    isFull = false;
    read();
  });
  near.on("data", (chunk: Buffer) => {
    countNear(chunk);
    if (!far.write(chunk)) near.pause();
  });
  far.on("drain", () => near.resume());
  // Whoever hands them over may have held them until now.
  read();
  near.resume();

  let open = 2;
  for (const [one, other] of [
    [far, near],
    [near, far],
  ] as const) {
    let isEnded = false;
    one.on("end", () => {
      isEnded = true;
      other.end();
    });
    one.on("error", () => one.destroy());
    one.on("close", () => {
      if (--open === 0) return onGone();
      if (!isEnded) return void other.destroy();
      // It said all it had to: the other is written the rest of it, and nobody is left to hear an answer.
      other.resume();
      setTimeout(() => other.destroy(), APP_SOCKET_DELIVER_MS).unref();
    });
  }
  return {
    get came() {
      return came;
    },
    get went() {
      return went;
    },
    get waiting() {
      return far.writableLength;
    },
    pause() {
      isPaused = true;
      read();
    },
    resume() {
      isPaused = false;
      read();
    },
    cut,
  };
}

/**
 * What a WebSocket whose bytes go through a `Pass` has on its way, by what its frames take. Asking whoever sends them isn't
 * enough: between it and the `Pass` the system alone may hold 32 MiB of a side that takes nothing.
 */
export function countFrames(way: Pass, { isMasked }: { isMasked: boolean }) {
  /** Of ours, and what of the other side's was in whole messages. */
  let [sent, whole] = [0, way.came];
  const frame = (bytes: number, masked: boolean) =>
    bytes + (bytes < 126 ? 2 : bytes < 2 ** 16 ? 4 : 10) + (masked ? 4 : 0);
  return {
    sent(bytes: number) {
      sent += frame(bytes, isMasked);
    },
    /** A ping came, which was answered with as much. */
    pinged(bytes: number) {
      whole += frame(bytes, !isMasked);
      sent += frame(bytes, isMasked);
    },
    ponged(bytes: number) {
      whole += frame(bytes, !isMasked);
    },
    /** A message came whole. */
    heard() {
      whole = way.came;
    },
    /** Bytes sent that the other side hasn't taken. */
    get waiting() {
      return Math.max(sent - way.went, 0) + way.waiting;
    },
    /** Bytes of a message of the other side's that hasn't all come. */
    get unfinished() {
      return Math.min(Math.max(way.came - whole, 0), APP_SOCKET_MESSAGE_BYTES);
    },
  };
}
