/**
 * Two connections joined as one, byte for byte and both ways, each read only as fast as the other takes it. The end of one
 * is passed on once everything before it was written, or a WebSocket's last messages and its close would be lost.
 */
import type { Socket } from "node:net";
import { APP_SOCKET_DELIVER_MS } from "../app-guards";

export interface Pass {
  /** Bytes that came from the far side. */
  readonly came: number;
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
  let came = 0;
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
