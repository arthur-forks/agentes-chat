/** What makes a browser's recording a voice message in the WhatsApp inbox, on what browsers really recorded. */
import { expect, test } from "bun:test";
import { join } from "node:path";
import { asVoice } from "../../../docs/examples/whatsapp-inbox/lib/voice";
import { soundLengthMs } from "../src/sound-length";

const recorded = (name: string) => Bun.file(join(import.meta.dir, "fixtures/sounds", name)).bytes();
/** What an Ogg file says of its sound at its start. */
const channelsOf = (ogg: Uint8Array) => ogg[37];

/** The bytes of each packet with sound, and whether every page's checksum is right: as another reader of Ogg has it. */
function readOgg(ogg: Uint8Array) {
  const view = new DataView(ogg.buffer, ogg.byteOffset, ogg.byteLength);
  const packets: number[][] = [];
  let isSound = true;
  let open: number[] = [];
  for (let at = 0; at < ogg.length; ) {
    const lengths = ogg.subarray(at + 27, at + 27 + (ogg[at + 26] as number));
    const end = at + 27 + lengths.length + lengths.reduce((sum, one) => sum + one, 0);
    let sum = 0;
    for (let i = at; i < end; i++) {
      sum ^= (i >= at + 22 && i < at + 26 ? 0 : (ogg[i] as number)) << 24;
      for (let bit = 0; bit < 8; bit++) sum = sum < 0 ? (sum << 1) ^ 0x04c11db7 : sum << 1;
    }
    isSound &&= sum >>> 0 === view.getUint32(at + 22, true);
    let from = at + 27 + lengths.length;
    for (const length of lengths) {
      open.push(...ogg.subarray(from, from + length));
      from += length;
      if (length === 255) continue;
      packets.push(open);
      open = [];
    }
    at = end;
  }
  return { isSound, packets: packets.slice(2) };
}

for (const name of ["chromium.mp4", "chromium.webm", "firefox.webm"])
  test(`${name} becomes Ogg in one channel, as long as it was and with the sound it had`, async () => {
    const bytes = await recorded(name);
    const voice = asVoice(bytes) as Uint8Array;
    expect(channelsOf(voice)).toBe(1);
    expect(Math.abs((soundLengthMs(voice) ?? 0) - (soundLengthMs(bytes) ?? 0))).toBeLessThan(50);
    const { isSound, packets } = readOgg(voice);
    expect(isSound).toBe(true);
    // Each is in the recording as it is here, one after the other.
    let from = 0;
    for (const packet of packets) {
      const at = Buffer.from(bytes).indexOf(Buffer.from(packet), from);
      expect(at).toBeGreaterThanOrEqual(from);
      from = at + packet.length;
    }
    expect(packets.length).toBeGreaterThan(40);
  });

test("an Ogg goes as it is, and one of two channels is said to have one", async () => {
  const ogg = await recorded("firefox.ogg");
  expect(asVoice(ogg)).toEqual(ogg);
  const two = ogg.slice();
  two[37] = 2;
  expect(asVoice(two)).toEqual(ogg);
});

test("what holds no Opus, or ends anywhere, is no voice message and no error", async () => {
  const text = (words: string) => new TextEncoder().encode(words);
  for (const other of [text("not a sound at all"), text("OggS and nothing"), new Uint8Array()])
    expect(asVoice(other)).toBeNull();
  // An iPhone's: the same box, with AAC in it.
  const aac = await recorded("chromium.mp4");
  aac.set(text("mp4a"), Buffer.from(aac).indexOf("Opus"));
  expect(asVoice(aac)).toBeNull();
  // One whose box says it is far larger than the file.
  const vast = await recorded("chromium.mp4");
  vast[Buffer.from(vast).indexOf("stsd") - 4] = 0xff;
  const began = performance.now();
  asVoice(vast);
  expect(performance.now() - began).toBeLessThan(1_000);
  for (const name of ["chromium.mp4", "chromium.webm", "firefox.ogg", "firefox.webm"]) {
    const whole = await recorded(name);
    for (let at = 0; at < whole.length; at += 211) {
      expect(() => asVoice(whole.subarray(0, at))).not.toThrow();
      const bent = whole.slice().fill(0xff, at, at + 8);
      expect(() => asVoice(bent)).not.toThrow();
    }
  }
});
