/** What says it is longer lies: speech at its slowest is 10 hours in the 25 MiB that are read. */
const LONGEST_S = 24 * 60 * 60;

/**
 * How long a recording is, read from its own bytes: the server has no decoder (ADR 0100), and what a browser records has
 * no length in its header, or that of its first piece. So what is there is counted: pages, blocks, fragments and frames.
 * Null: a kind that isn't read here, or nothing of a sound. The bytes are anybody's, so no size in them is trusted.
 */
export function soundLengthMs(bytes: Uint8Array): number | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const seconds = secondsOf(bytes, view);
  return seconds !== null && seconds > 0 && seconds <= LONGEST_S ? Math.round(seconds * 1000) : null;
}

const ascii = (bytes: Uint8Array, from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));

function secondsOf(bytes: Uint8Array, view: DataView): number | null {
  if (ascii(bytes, 0, 4) === "OggS") return ofOgg(bytes, view);
  if (ascii(bytes, 4, 8) === "ftyp") return ofMp4(bytes, view);
  if (bytes.length > 4 && view.getUint32(0) === 0x1a45dfa3) return ofWebm(bytes, view);
  if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 12) === "WAVE") return ofWav(bytes, view);
  if (ascii(bytes, 0, 4) === "fLaC") return ofFlac(view);
  if (ascii(bytes, 0, 5) === "#!AMR") return ofAmr(bytes);
  return ofFrames(bytes);
}

/** Every page says how many samples there were by its end. */
function ofOgg(bytes: Uint8Array, view: DataView): number | null {
  let rate = 0;
  let before = 0;
  let last = 0;
  for (let at = 0; at + 27 <= bytes.length && ascii(bytes, at, at + 4) === "OggS"; ) {
    const segments = bytes[at + 26] ?? 0;
    const body = at + 27 + segments;
    let size = 0;
    for (const one of bytes.subarray(at + 27, body)) size += one;
    if (!rate) {
      if (ascii(bytes, body, body + 8) === "OpusHead" && body + 12 <= bytes.length)
        [rate, before] = [48_000, view.getUint16(body + 10, true)];
      else if (ascii(bytes, body + 1, body + 7) === "vorbis" && body + 16 <= bytes.length)
        rate = view.getUint32(body + 12, true);
    }
    const samples = view.getBigInt64(at + 6, true);
    // -1: no packet ends on this page.
    if (samples > 0n) last = Math.max(last, Number(samples));
    at = body + size;
  }
  return rate ? (last - before) / rate : null;
}

/** The boxes that hold others which say something of the time. */
const HOLDS = new Set(["moov", "trak", "mdia", "mvex", "moof", "traf"]);
/** By its header, and by its fragments, where it was written as it was recorded and the header knew nothing yet. */
function ofMp4(bytes: Uint8Array, view: DataView): number | null {
  let said = 0;
  let scale = 0;
  let usual = 0;
  let inFragment = 0;
  let ticks = 0;
  const u32 = (at: number) => (at + 4 <= bytes.length ? view.getUint32(at) : 0);
  const u64 = (at: number) => (at + 8 <= bytes.length ? Number(view.getBigUint64(at)) : 0);
  for (let at = 0; at + 8 <= bytes.length; ) {
    const type = ascii(bytes, at + 4, at + 8);
    if (HOLDS.has(type)) {
      at += 8;
      continue;
    }
    const short = u32(at);
    const size = short === 1 ? u64(at + 8) : short === 0 ? bytes.length - at : short;
    if (size < 8) break;
    const body = at + 8;
    const flags = u32(body) & 0xffffff;
    if (type === "mvhd" || type === "mdhd") {
      const isLong = bytes[body] === 1;
      const its = u32(body + (isLong ? 20 : 12));
      const duration = isLong ? u64(body + 24) : u32(body + 16);
      // All ones: it isn't known.
      if (its && duration < (isLong ? 2 ** 63 : 0xffffffff)) said = Math.max(said, duration / its);
      if (type === "mdhd") scale ||= its;
    }
    if (type === "trex") usual ||= u32(body + 12);
    if (type === "tfhd") {
      const skipped = (flags & 1 ? 8 : 0) + (flags & 2 ? 4 : 0);
      inFragment = flags & 8 ? u32(body + 8 + skipped) : usual;
    }
    if (type === "trun") {
      const samples = u32(body + 4);
      const each = [0x100, 0x200, 0x400, 0x800].filter((one) => flags & one).length * 4;
      let from = body + 8 + (flags & 1 ? 4 : 0) + (flags & 4 ? 4 : 0);
      if (!(flags & 0x100)) ticks += samples * inFragment;
      else for (let i = 0; i < samples && from + 4 <= bytes.length; i++, from += each) ticks += u32(from);
    }
    at += size;
  }
  return Math.max(said, scale ? ticks / scale : 0);
}

const [SEGMENT, INFO, SCALE, DURATION, CLUSTER, TIME, GROUP, SIMPLE_BLOCK, BLOCK] = [
  ...[0x18538067, 0x1549a966, 0x2ad7b1, 0x4489, 0x1f43b675, 0xe7, 0xa0, 0xa3, 0xa1],
];
const ENTERED = new Set<number | undefined>([SEGMENT, INFO, CLUSTER, GROUP]);
/** To the last block and as long again as it came after the one before: a cluster's own size may not be known. */
function ofWebm(bytes: Uint8Array, view: DataView): number | null {
  /** How many bytes a number takes is in its first one. */
  const lengthAt = (at: number) => Math.clz32(bytes[at] ?? 0) - 23;
  const uint = (at: number, length: number) => {
    let n = 0;
    for (const byte of bytes.subarray(at, at + length)) n = n * 256 + byte;
    return n;
  };
  let scale = 1_000_000;
  let said = 0;
  let cluster = 0;
  let last = 0;
  let gap = 0;
  for (let at = 0; at < bytes.length; ) {
    const idLength = lengthAt(at);
    const id = uint(at, idLength);
    const sizeLength = lengthAt(at + idLength);
    if (idLength > 4 || sizeLength > 8) break;
    const from = at + idLength + sizeLength;
    if (ENTERED.has(id)) {
      at = from;
      continue;
    }
    // Its first bits say how long it is, and a number of 8 bytes with them is more than a double holds.
    const size =
      ((bytes[at + idLength] ?? 0) & (0xff >> sizeLength)) * 256 ** (sizeLength - 1) +
      uint(at + idLength + 1, sizeLength - 1);
    if (from + size > bytes.length) break;
    if (id === SCALE) scale = uint(from, size) || scale;
    if (id === DURATION && (size === 4 || size === 8))
      said = size === 4 ? view.getFloat32(from) : view.getFloat64(from);
    if (id === TIME) cluster = uint(from, size);
    if ((id === SIMPLE_BLOCK || id === BLOCK) && size > 4) {
      const time = cluster + view.getInt16(from + lengthAt(from));
      if (time > last) [gap, last] = [time - last, time];
    }
    at = from + size;
  }
  return (Math.max(Number.isFinite(said) ? said : 0, last + Math.min(gap, 1000)) * scale) / 1e9;
}

function ofWav(bytes: Uint8Array, view: DataView): number | null {
  let perSecond = 0;
  for (let at = 12; at + 8 <= bytes.length; ) {
    const [type, size] = [ascii(bytes, at, at + 4), view.getUint32(at + 4, true)];
    if (type === "fmt " && at + 20 <= bytes.length) perSecond = view.getUint32(at + 16, true);
    // The sound is the rest of the file, whatever it says of itself.
    if (type === "data") return perSecond ? (bytes.length - at - 8) / perSecond : null;
    at += 8 + size + (size % 2);
  }
  return null;
}

function ofFlac(view: DataView): number | null {
  if (view.byteLength < 26) return null;
  const rate = view.getUint32(18) >>> 12;
  return rate ? ((view.getUint8(21) & 15) * 2 ** 32 + view.getUint32(22)) / rate : null;
}

/** Bytes of a frame of 20 ms, by its kind. */
const NARROW = [13, 14, 16, 18, 20, 21, 27, 32, 6, 1, 1, 1, 1, 1, 1, 1];
const WIDE = [18, 24, 33, 37, 41, 47, 51, 59, 61, 6, 1, 1, 1, 1, 1, 1];
function ofAmr(bytes: Uint8Array): number {
  const isWide = ascii(bytes, 5, 8) === "-WB";
  let frames = 0;
  for (let at = isWide ? 9 : 6; at < bytes.length; frames++)
    at += (isWide ? WIDE : NARROW)[((bytes[at] ?? 0) >> 3) & 15] ?? 1;
  return frames * 0.02;
}

const AAC_RATES = [96_000, 88_200, 64_000, 48_000, 44_100, 32_000, 24_000, 22_050, 16_000, 12_000, 11_025, 8000, 7350];
/** kbit/s of layer III: of MPEG-1, and of the slower ones. */
const FAST = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const SLOW = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
/** MP3 and AAC as a row of frames, each with its own length in its header. */
function ofFrames(bytes: Uint8Array): number | null {
  const at8 = (at: number) => bytes[at] ?? 0;
  let at = 0;
  // The tag's length, 7 bits a byte.
  if (ascii(bytes, 0, 3) === "ID3") at = 10 + at8(6) * 2 ** 21 + at8(7) * 2 ** 14 + at8(8) * 2 ** 7 + at8(9);
  let seconds = 0;
  while (at + 4 <= bytes.length && at8(at) === 0xff && (at8(at + 1) & 0xe0) === 0xe0) {
    const [second, third] = [at8(at + 1), at8(at + 2)];
    let [samples, rate, size] = [0, 0, 0];
    if ((second & 0xf6) === 0xf0) {
      [samples, rate] = [1024, AAC_RATES[(third >> 2) & 15] ?? 0];
      size = ((at8(at + 3) & 3) << 11) | (at8(at + 4) << 3) | (at8(at + 5) >> 5);
    } else if ((second & 0x06) === 0x02) {
      const version = (second >> 3) & 3;
      const isFirst = version === 3;
      samples = isFirst ? 1152 : 576;
      rate = ([44_100, 48_000, 32_000][(third >> 2) & 3] ?? 0) / (isFirst ? 1 : version === 2 ? 2 : 4);
      const bits = ((isFirst ? FAST : SLOW)[third >> 4] ?? 0) * 1000;
      size = rate ? Math.floor(((samples / 8) * bits) / rate) + ((third >> 1) & 1) : 0;
    }
    if (!rate || size < 7) break;
    seconds += samples / rate;
    at += size;
  }
  return seconds || null;
}
