/** An archive past 4 GiB is told of in zip64's records, which a reader follows from the end; here the limit is lower. */
import { expect, test } from "bun:test";
import { inflateRawSync } from "node:zlib";
import { zipOut } from "../src/workspace-apps/zip-out";
import { readZip } from "../src/zip";

async function* once(bytes: Uint8Array) {
  yield bytes;
}
const textOf = (text: string) => new TextEncoder().encode(text);
const storedOf = (path: string, bytes: Uint8Array) => ({
  ...{ path, size: bytes.length, crc: Bun.hash.crc32(bytes), at: new Date("2026-12-24T10:20:30Z") },
});

test("a file and an archive past the classic format's limit are found by their zip64 records", async () => {
  const pieces: Uint8Array[] = [];
  const zip = zipOut(async (piece) => void pieces.push(new Uint8Array(piece)), { max32: 50 });
  const texts = { "a.jsonl": "short", "b.jsonl": "0123456789".repeat(200) };
  for (const [name, text] of Object.entries(texts))
    await zip.file(
      name,
      (async function* () {
        for (let at = 0; at < text.length; at += 700) yield new TextEncoder().encode(text.slice(at, at + 700));
      })(),
    );
  const size = await zip.end();
  const bytes = Buffer.concat(pieces);
  expect(bytes.length).toBe(size);

  const end = bytes.length - 22;
  expect([bytes.readUInt32LE(end), bytes.readUInt32LE(end + 16)]).toEqual([0x06054b50, 0xffffffff]);
  expect(bytes.readUInt32LE(end - 20)).toBe(0x07064b50);
  const record = Number(bytes.readBigUInt64LE(end - 12));
  expect([bytes.readUInt32LE(record), Number(bytes.readBigUInt64LE(record + 32))]).toEqual([0x06064b50, 2]);
  const found: Record<string, string> = {};
  for (let at = Number(bytes.readBigUInt64LE(record + 48)), n = 0; n < 2; n++) {
    const [nameLength, extraLength] = [bytes.readUInt16LE(at + 28), bytes.readUInt16LE(at + 30)];
    const name = bytes.toString("utf8", at + 46, at + 46 + nameLength);
    let [stored, whole, from] = [bytes.readUInt32LE(at + 20), bytes.readUInt32LE(at + 24), bytes.readUInt32LE(at + 42)];
    if (extraLength > 0)
      [whole, stored, from] = [4, 12, 20].map((n) => Number(bytes.readBigUInt64LE(at + 46 + nameLength + n))) as [
        number,
        number,
        number,
      ];
    const data = from + 30 + bytes.readUInt16LE(from + 26);
    const text = inflateRawSync(bytes.subarray(data, data + stored)).toString();
    expect([bytes.readUInt32LE(from), text.length]).toEqual([0x04034b50, whole]);
    expect(Bun.hash.crc32(text)).toBe(bytes.readUInt32LE(at + 16));
    found[name] = text;
    at += 46 + nameLength + extraLength;
  }
  expect(found).toEqual(texts);
});

test("files kept as they are come back whole, beside one that is deflated, each with its time", async () => {
  const pieces: Uint8Array[] = [];
  const zip = zipOut(async (piece) => void pieces.push(new Uint8Array(piece)));
  await zip.stored(storedOf("contas/plano – é.txt", textOf("hello")), once(textOf("hello")));
  await zip.stored(storedOf("contas/empty", textOf("")), once(textOf("")));
  await zip.file("a.jsonl", once(textOf("{}")));
  await zip.end();
  const bytes = Buffer.concat(pieces);
  const files = readZip(bytes, { maxFiles: 10, maxBytes: 100 });
  expect(files.map(({ path, data }) => [path, new TextDecoder().decode(data)])).toEqual([
    ["contas/plano – é.txt", "hello"],
    ["contas/empty", ""],
    ["a.jsonl", "{}"],
  ]);
  const [time, date] = [bytes.readUInt16LE(10), bytes.readUInt16LE(12)];
  expect([time >> 11, (time >> 5) & 63, (time & 31) * 2]).toEqual([10, 20, 30]);
  expect([(date >> 9) + 1980, (date >> 5) & 15, date & 31]).toEqual([2026, 12, 24]);
});

test("a file that comes shorter than it was said to be ends the archive there", async () => {
  const zip = zipOut(async () => {});
  expect(zip.stored({ ...storedOf("a", textOf("hello")), size: 6 }, once(textOf("hello")))).rejects.toThrow("size");
});

/** What the end of an archive says of it: nothing of the rest is kept. */
async function endOf(fill: (zip: ReturnType<typeof zipOut>) => Promise<void>) {
  let last = Buffer.alloc(0);
  const zip = zipOut(async (piece) => {
    last = Buffer.concat([last.subarray(-200), piece.subarray(-200)]);
  });
  await fill(zip);
  const size = await zip.end();
  const [record, end] = [last.subarray(-98), last.subarray(-22)];
  return {
    size,
    classic: { files: end.readUInt16LE(10), list: end.readUInt32LE(12), from: end.readUInt32LE(16) },
    zip64:
      record.readUInt32LE(0) === 0x06064b50
        ? {
            files: Number(record.readBigUInt64LE(32)),
            list: Number(record.readBigUInt64LE(40)),
            from: Number(record.readBigUInt64LE(48)),
          }
        : null,
  };
}

test("65,534 files are the most the classic format says, and one more is zip64", async () => {
  const none = new Uint8Array();
  const of = (many: number) =>
    endOf(async (zip) => {
      for (let i = 0; i < many; i++) await zip.stored(storedOf(String(i).padStart(6, "0"), none), once(none));
    });
  const [under, over] = await Promise.all([of(65_534), of(65_535)]);
  expect(under).toMatchObject({ classic: { files: 65_534, list: 65_534 * 52, from: 65_534 * 36 }, zip64: null });
  expect(over).toMatchObject({
    classic: { files: 0xffff, list: 0xffffffff, from: 0xffffffff },
    zip64: { files: 65_535, list: 65_535 * 52, from: 65_535 * 36 },
  });
});

test("an archive past 4 GiB says where its list is in zip64", async () => {
  // The same piece again and again, for its bytes are thrown away.
  const piece = new Uint8Array(64 * 1024 * 1024);
  const size = 20 * piece.length;
  async function* large() {
    for (let i = 0; i < 20; i++) yield piece;
  }
  const { zip64 } = await endOf(async (zip) => {
    for (const path of ["a", "b", "c", "d"]) await zip.stored({ path, size, crc: 0, at: new Date() }, large());
  });
  expect(zip64).toEqual({ files: 4, list: 4 * 47, from: 4 * (31 + size) });
});
