// The gap: `buffer.utf8Write(text, offset)` with no length throws in the Workers runtime whenever the offset is past
// 0 ("The value of "length" is out of range"): it takes the whole buffer's length where Node takes what is left
// after the offset. The same is true of latin1Write, asciiWrite, ucs2Write, hexWrite, base64Write and
// base64urlWrite; `buffer.write()` is not affected. protobufjs writes every text of 40 characters or more this way.
// The probe: one write at offset 4 of an 8-byte buffer, per method. Where it does not throw, nothing is changed.
// Upstream: a difference from Node in workerd's node:buffer, to be reported there.
import { Buffer } from "node:buffer";
import { acted as record } from "./acted";
type Write = (this: Uint8Array, text: string, offset?: number, length?: number) => number;
export const acted: string[] = [];
record["buffer-write"] = acted;
const proto = Buffer.prototype as unknown as Record<string, Write>;
for (const name of ["utf8Write", "latin1Write", "asciiWrite", "ucs2Write", "hexWrite", "base64Write", "base64urlWrite"]) {
  const native = proto[name];
  if (typeof native !== "function") continue;
  try { native.call(Buffer.alloc(8), name === "hexWrite" ? "00" : "A", 4); continue; } catch { /* the gap is here */ }
  acted.push(name);
  // only the one call the runtime gets wrong is answered here; every other goes to the runtime as it came
  proto[name] = { [name](this: Uint8Array, text: string, offset?: number, length?: number) {
    return length === undefined && typeof offset === "number" && offset > 0 && offset <= this.length ? native.call(this, text, offset, this.length - offset) : native.call(this, text, offset, length);
  } }[name]!;
}
