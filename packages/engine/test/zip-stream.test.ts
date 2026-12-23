/** An archive past 4 GiB is told of in zip64's records, which a reader follows from the end; here the limit is lower. */
import { expect, test } from "bun:test";
import { inflateRawSync } from "node:zlib";
import { zipStream } from "../src/zip";

test("a file and an archive past the classic format's limit are found by their zip64 records", async () => {
  const pieces: Uint8Array[] = [];
  const zip = zipStream(async (piece) => void pieces.push(new Uint8Array(piece)), { max32: 50 });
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
