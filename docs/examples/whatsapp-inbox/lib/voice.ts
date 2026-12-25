/**
 * WhatsApp plays a recording as a voice message only from an Ogg file with Opus in one channel. Some browsers put the same
 * Opus in an MP4 or a WebM: here it changes its wrapping, and no sound is decoded or made anew.
 */

/** The sound of a recording: what a player has to know of it, and its packets in order. */
interface Opus {
  /** Samples to leave out at the start. */
  skip: number;
  rate: number;
  packets: Uint8Array[];
}

/** The recording as a voice message. Null: it holds something else than Opus, such as an iPhone's AAC. */
export function asVoice(bytes: Uint8Array): Uint8Array | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (ascii(bytes, 0, 4) === "OggS") return inOneChannel(bytes);
  const sound = ascii(bytes, 4, 8) === "ftyp" ? ofMp4(bytes, view) : ofWebm(bytes, view);
  return sound && sound.packets.length > 0 ? inOgg(sound) : null;
}

/** How many seconds such a voice message plays: its last page says how many samples came before its end. */
export function lengthOf(ogg: Uint8Array): number {
  const last = Buffer.from(ogg.buffer, ogg.byteOffset, ogg.byteLength).lastIndexOf("OggS");
  if (last < 0 || last + 14 > ogg.length) return 0;
  return Math.max(
    1,
    Math.round(Number(new DataView(ogg.buffer, ogg.byteOffset).getBigUint64(last + 6, true)) / SECOND),
  );
}

const ascii = (bytes: Uint8Array, from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));

/** The boxes that hold others on the way to what is looked for. */
const HOLDS = new Set(["moov", "trak", "mdia", "minf", "stbl", "mvex", "moof", "traf"]);

/** As browsers write one while they record: in fragments, each with the sizes of its packets. */
function ofMp4(bytes: Uint8Array, view: DataView): Opus | null {
  let head: Pick<Opus, "skip" | "rate"> | null = null;
  const packets: Uint8Array[] = [];
  let usual = 0;
  let inFragment = 0;
  let base = 0;
  const u32 = (at: number) => (at + 4 <= bytes.length ? view.getUint32(at) : 0);
  for (let at = 0; at + 8 <= bytes.length; ) {
    const type = ascii(bytes, at + 4, at + 8);
    if (type === "moof") base = at;
    if (HOLDS.has(type)) {
      at += 8;
      continue;
    }
    const size = u32(at) || bytes.length - at;
    if (size < 8) break;
    const body = at + 8;
    // A file that says a box is larger than the file itself is read to its own end.
    const end = Math.min(at + size, bytes.length);
    const flags = u32(body) & 0xffffff;
    // One entry: its own 36 bytes, and then what Opus says of itself.
    if (type === "stsd" && ascii(bytes, body + 12, body + 16) === "Opus")
      for (let box = body + 44; box + 19 <= end; box += Math.max(8, u32(box)))
        if (ascii(bytes, box + 4, box + 8) === "dOps") head = { skip: view.getUint16(box + 10), rate: u32(box + 12) };
    if (type === "trex") usual = u32(body + 16);
    if (type === "tfhd") {
      const before = (flags & 1 ? 8 : 0) + (flags & 2 ? 4 : 0) + (flags & 8 ? 4 : 0);
      inFragment = flags & 0x10 ? u32(body + 8 + before) : usual;
    }
    if (type === "trun" && flags & 1) {
      const each = [0x100, 0x200, 0x400, 0x800].filter((one) => flags & one).length * 4;
      let its = body + 12 + (flags & 4 ? 4 : 0);
      let from = base + u32(body + 8);
      for (let left = u32(body + 4); left > 0 && from < bytes.length; left--, its += each) {
        const long = flags & 0x200 ? u32(its + (flags & 0x100 ? 4 : 0)) : inFragment;
        if (long === 0 || from + long > bytes.length) return null;
        packets.push(bytes.subarray(from, from + long));
        from += long;
      }
    }
    at += size;
  }
  return head && { ...head, packets };
}

const [SEGMENT, TRACKS, TRACK, CLUSTER, GROUP] = [0x18538067, 0x1654ae6b, 0xae, 0x1f43b675, 0xa0];
const [HEAD, SIMPLE_BLOCK, BLOCK] = [0x63a2, 0xa3, 0xa1];
const ENTERED = new Set([SEGMENT, TRACKS, TRACK, CLUSTER, GROUP]);

/** What holds others is entered without asking its size: while recording, a browser doesn't know it yet. */
function ofWebm(bytes: Uint8Array, view: DataView): Opus | null {
  let head: Pick<Opus, "skip" | "rate"> | null = null;
  const packets: Uint8Array[] = [];
  /** How many bytes a number takes is in its first one. */
  const longAt = (at: number) => (at < bytes.length ? Math.clz32(view.getUint8(at)) - 23 : 9);
  const uint = (from: number, to: number) => bytes.subarray(from, to).reduce((n, byte) => n * 256 + byte, 0);
  for (let at = 0; at < bytes.length; ) {
    const sizeAt = at + longAt(at);
    const from = sizeAt + longAt(sizeAt);
    if (longAt(at) > 4 || longAt(sizeAt) > 8 || from > bytes.length) break;
    const id = uint(at, sizeAt);
    if (ENTERED.has(id)) {
      at = from;
      continue;
    }
    const first = view.getUint8(sizeAt) & (0xff >> longAt(sizeAt));
    const to = from + first * 256 ** (from - sizeAt - 1) + uint(sizeAt + 1, from);
    if (to > bytes.length) break;
    if (id === HEAD && ascii(bytes, from, from + 8) === "OpusHead" && to >= from + 19)
      head = { skip: view.getUint16(from + 10, true), rate: view.getUint32(from + 12, true) };
    if (id === SIMPLE_BLOCK || id === BLOCK) {
      const packet = from + longAt(from) + 3;
      // Several packets in one block, which no browser writes.
      if (packet >= to || view.getUint8(packet - 1) & 6) return null;
      packets.push(bytes.subarray(packet, to));
    }
    at = to;
  }
  return head && { ...head, packets };
}

/** How long a packet sounds, in samples of 48 kHz: its first byte says it. */
function samplesOf(packet: Uint8Array): number {
  const [first = 0, second = 0] = packet;
  const kind = first >> 3;
  const frame = kind < 12 ? ([480, 960, 1920, 2880][kind & 3] ?? 0) : kind < 16 ? 480 << (kind & 1) : 120 << (kind & 3);
  const frames = [1, 2, 2, second & 63][first & 3] ?? 1;
  return frame * frames;
}

const SECOND = 48_000;

function inOgg({ skip, rate, packets }: Opus): Uint8Array {
  const text = (words: string) => new TextEncoder().encode(words);
  const head = new Uint8Array(19);
  const fields = new DataView(head.buffer);
  head.set(text("OpusHead"));
  // Version 1, for one channel: whatever was recorded in two is played as one.
  head.set([1, 1], 8);
  fields.setUint16(10, skip, true);
  fields.setUint32(12, rate, true);
  const tags = new Uint8Array(16);
  tags.set(text("OpusTags"));

  const pages: Uint8Array[] = [];
  const add = (some: Uint8Array[], samples: number, isLast = false) =>
    pages.push(pageOf(some, samples, pages.length, (pages.length === 0 ? 2 : 0) | (isLast ? 4 : 0)));
  add([head], 0);
  add([tags], 0);
  let samples = 0;
  let [some, since, lines]: [Uint8Array[], number, number] = [[], 0, 0];
  for (const packet of packets) {
    const more = Math.floor(packet.length / 255) + 1;
    if (since >= SECOND || lines + more > 255) {
      add(some, samples);
      [some, since, lines] = [[], 0, 0];
    }
    some.push(packet);
    samples += samplesOf(packet);
    since += samplesOf(packet);
    lines += more;
  }
  add(some, samples, true);

  const all = new Uint8Array(pages.reduce((sum, { length }) => sum + length, 0));
  let at = 0;
  for (const page of pages) {
    all.set(page, at);
    at += page.length;
  }
  return all;
}

/** One page. `samples`: how many have sounded by its end. */
function pageOf(packets: Uint8Array[], samples: number, nth: number, flags: number): Uint8Array {
  // Each packet's length, in bytes of up to 255 of which the last is less.
  const lengths = packets.flatMap(({ length }) => [...Array(Math.floor(length / 255)).fill(255), length % 255]);
  const page = new Uint8Array(27 + lengths.length + packets.reduce((sum, { length }) => sum + length, 0));
  const its = new DataView(page.buffer);
  page.set(new TextEncoder().encode("OggS"));
  page[5] = flags;
  its.setBigUint64(6, BigInt(samples), true);
  // The number of the one stream there is.
  its.setUint32(14, 1, true);
  its.setUint32(18, nth, true);
  page[26] = lengths.length;
  page.set(lengths, 27);
  let at = 27 + lengths.length;
  for (const packet of packets) {
    page.set(packet, at);
    at += packet.length;
  }
  return summed(page);
}

const TABLE = Uint32Array.from({ length: 256 }, (_, byte) => {
  let sum = byte << 24;
  for (let bit = 0; bit < 8; bit++) sum = sum & 0x80000000 ? (sum << 1) ^ 0x04c11db7 : sum << 1;
  return sum;
});
/** With its checksum, which is of the page with nothing in the checksum's place. */
function summed(page: Uint8Array): Uint8Array {
  const its = new DataView(page.buffer, page.byteOffset, page.byteLength);
  its.setUint32(22, 0, true);
  const sum = page.reduce((sum, byte) => (sum << 8) ^ (TABLE[(sum >>> 24) ^ byte] ?? 0), 0);
  its.setUint32(22, sum >>> 0, true);
  return page;
}

/** An Ogg that is there already. A player makes one channel of two by itself, once the first page says so. */
function inOneChannel(bytes: Uint8Array): Uint8Array | null {
  const channels = 28 + 9;
  if (ascii(bytes, 28, 36) !== "OpusHead" || bytes[28 + 18] !== 0) return null;
  if (bytes[channels] === 1) return bytes;
  const one = bytes.slice();
  one[channels] = 1;
  summed(one.subarray(0, 28 + 19));
  return one;
}
