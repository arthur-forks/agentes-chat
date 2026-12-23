/**
 * The gap: `buffer.utf8Write(text, offset)`, with no length, throws a RangeError in the runtime whenever the offset is
 * past 0. It takes the whole buffer's length where Node takes what is left after the offset. The same is true of the
 * other write methods named for an encoding; `buffer.write()` is right. protobufjs writes every text of 40 characters or
 * more this way.
 *
 * The probe: one such write of each method. Only the call the runtime gets wrong is given its length here.
 *
 * Upstream: https://github.com/cloudflare/workerd/issues/6875, fixed in releases after 2026-12-17.
 */
import { Buffer } from "node:buffer";

for (const encoding of ["utf8", "latin1", "ascii", "ucs2", "hex", "base64", "base64url"]) {
  const name = `${encoding}Write`;
  const write = Buffer.prototype[name];
  if (typeof write !== "function") continue;
  try {
    write.call(Buffer.alloc(8), encoding === "hex" ? "00" : "A", 4);
    continue;
  } catch {}
  Buffer.prototype[name] = {
    [name](text, offset, length) {
      const isWrong = length === undefined && offset > 0 && offset <= this.length;
      return write.call(this, text, offset, isWrong ? this.length - offset : length);
    },
  }[name];
}
