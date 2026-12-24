import { afterEach, expect, test } from "bun:test";
import { setupDom } from "../testing/dom";

setupDom();

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useRef } from "react";
import { useVoiceRecorder } from "../src/components/voice-recorder";
import { fakeMicrophone } from "../testing/microphone";

let restore: () => void = () => {};
afterEach(() => {
  cleanup();
  restore();
});

function Recorder({ onRecording }: { onRecording: () => void }) {
  const wave = useRef<HTMLCanvasElement | null>(null);
  const rec = useVoiceRecorder({ onTake: () => {}, onNotice: () => {}, onRecording }, wave);
  return (
    <div>
      <button type="button" {...rec.micProps}>
        Gravar
      </button>
      <button type="button" onClick={rec.togglePause}>
        Pausar
      </button>
      <output>{rec.phase}</output>
    </div>
  );
}

const wait = (ms: number) => act(() => Bun.sleep(ms));

test("“gravando áudio…”: told when it starts and each second it records, never while paused", async () => {
  restore = fakeMicrophone();
  let told = 0;
  render(<Recorder onRecording={() => told++} />);
  expect(told).toBe(0);
  // A click (no hold) records hands free.
  await act(async () => {
    fireEvent.pointerDown(screen.getByRole("button", { name: "Gravar" }), { button: 0 });
    fireEvent.pointerUp(window);
  });
  await wait(100);
  expect(screen.getByRole("status").textContent).toBe("rec");
  const started = told;
  expect(started).toBeGreaterThan(0);
  await wait(1100);
  expect(told).toBeGreaterThan(started);
  // Paused: nothing, however long.
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Pausar" })));
  expect(screen.getByRole("status").textContent).toBe("paused");
  const paused = told;
  await wait(1200);
  expect(told).toBe(paused);
  // Going on tells it again at once.
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Pausar" })));
  await wait(50);
  expect(told).toBeGreaterThan(paused);
}, 10_000);

/** A take that its caller keeps as it stops (`keepsAt`). */
function Kept({ keepsAt, onTake }: { keepsAt: number; onTake: () => void }) {
  const wave = useRef<HTMLCanvasElement | null>(null);
  const rec = useVoiceRecorder({ onTake, onNotice: () => {}, keepsAt }, wave);
  return (
    <>
      <button type="button" onClick={rec.start}>
        Gravar
      </button>
      <button type="button" onClick={rec.togglePause}>
        Continuar
      </button>
      <button type="button" onClick={() => void rec.send()}>
        Enviar
      </button>
      <output>{`${rec.phase} ${rec.isOver}`}</output>
    </>
  );
}
const click = (name: string) => act(async () => void fireEvent.click(screen.getByRole("button", { name })));
const state = () => screen.getByRole("status").textContent;

test("a take that is kept stops at its longest, sends nothing by itself and doesn't go on", async () => {
  restore = fakeMicrophone();
  let taken = 0;
  render(<Kept keepsAt={900} onTake={() => taken++} />);
  await click("Gravar");
  await wait(100);
  expect(state()).toBe("rec false");
  await wait(1000);
  await click("Continuar");
  expect([state(), taken]).toEqual(["paused true", 0]);
  await click("Enviar");
  expect([state(), taken]).toEqual(["idle false", 1]);
});

test("a microphone that goes away leaves what was said, to be sent", async () => {
  const microphone = fakeMicrophone();
  restore = microphone;
  let taken = 0;
  render(<Kept keepsAt={60_000} onTake={() => taken++} />);
  await click("Gravar");
  await wait(800);
  await act(async () => microphone.lose());
  expect(state()).toBe("paused true");
  await click("Enviar");
  expect(taken).toBe(1);
});
