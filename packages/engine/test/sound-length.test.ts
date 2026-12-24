/** How long a recording is, read from its bytes: of what browsers record, each 3 seconds of a tone, and of what comes from elsewhere. */
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { soundLengthMs } from "../src/sound-length";

const recorded = (name: string) => Bun.file(join(import.meta.dir, "fixtures/sounds", name)).bytes();
const text = (words: string) => new TextEncoder().encode(words);
const join8 = (...parts: (Uint8Array | number[])[]) => new Uint8Array(parts.flatMap((part) => [...part]));
const be32 = (n: number) => [n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255];
const le32 = (n: number) => be32(n).reverse();
const box = (type: string, ...parts: (Uint8Array | number[])[]) => {
  const body = join8(...parts);
  return join8(be32(8 + body.length), text(type), body);
};

describe("what browsers record says no length, or a wrong one, in its header", () => {
  // Chromium 161 and Firefox 162, their recorders' own files.
  for (const [file, ms] of Object.entries({
    "chromium.mp4": 2902,
    "chromium.webm": 2998,
    "firefox.ogg": 2995,
    "firefox.webm": 3014,
  }))
    test(file, async () => {
      const read = soundLengthMs(await recorded(file)) ?? 0;
      expect(Math.abs(read - ms)).toBeLessThan(70);
    });
});

test("a phone's M4A, by its table of contents, wherever in the file it is", () => {
  const moov = box("moov", box("mvhd", be32(0), be32(0), be32(0), be32(1000), be32(83_500)));
  const mdat = box("mdat", new Uint8Array(5000));
  expect(soundLengthMs(join8(box("ftyp", text("M4A ")), mdat, moov))).toBe(83_500);
});

test("WAV, by what its bytes come to and not by what they are said to", () => {
  const wav = (said: number, bytes: number) => {
    const format = [1, 0, 1, 0, ...le32(8000), ...le32(16_000), 2, 0, 16, 0];
    const parts = [text("WAVEfmt "), le32(16), format, text("data"), le32(said), new Uint8Array(bytes)];
    return join8(text("RIFF"), le32(0), ...parts);
  };
  expect(soundLengthMs(wav(32_000, 32_000))).toBe(2000);
  // As a recorder that never came back to its header leaves it, and one that says less than there is.
  expect(soundLengthMs(wav(0xffffffff, 32_000))).toBe(2000);
  expect(soundLengthMs(wav(0, 32_000))).toBe(2000);
});

test("MP3, AAC and AMR, by their frames", () => {
  const frames = (head: number[], size: number, many: number) =>
    Array.from({ length: many }, () => join8(head, new Uint8Array(size - head.length)));
  // MPEG-1 layer III, 128 kbit/s, 44.1 kHz: 417 bytes and 1,152 samples a frame. A tag before them is skipped.
  const mp3 = frames([0xff, 0xfb, 0x90, 0x00], 417, 100);
  expect(soundLengthMs(join8(text("ID3"), [4, 0, 0, 0, 0, 0, 10], new Uint8Array(10), ...mp3))).toBe(2612);
  // ADTS, 44.1 kHz: 1,024 samples a frame, whose length is in its header.
  const aac = frames([0xff, 0xf1, 0x50, 0x80, 200 >> 3, (200 & 7) << 5, 0xfc], 200, 100);
  expect(soundLengthMs(join8(...aac))).toBe(2322);
  // The narrow one at 12.2 kbit/s: 20 ms in 32 bytes.
  expect(soundLengthMs(join8(text("#!AMR\n"), ...frames([0x3c], 32, 100)))).toBe(2000);
});

test("a file that ends anywhere, or lies about its sizes, is read to there and no further", async () => {
  for (const name of ["chromium.mp4", "chromium.webm", "firefox.ogg", "firefox.webm"]) {
    const whole = await recorded(name);
    for (let at = 0; at < whole.length; at += 97) {
      expect(soundLengthMs(whole.subarray(0, at)) ?? 0).toBeLessThan(3100);
      const bent = whole.slice();
      bent.fill(0, at, at + 8);
      expect(() => soundLengthMs(bent)).not.toThrow();
      bent.fill(0xff, at, at + 8);
      expect(() => soundLengthMs(bent)).not.toThrow();
    }
  }
  expect(soundLengthMs(text("not a sound at all"))).toBeNull();
  expect(soundLengthMs(new Uint8Array())).toBeNull();
});
