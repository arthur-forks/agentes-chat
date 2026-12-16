// the buffer fix's replacement and nothing else: no probe, no error
import { Buffer } from "node:buffer";
const proto = Buffer.prototype as unknown as Record<string, (this: Uint8Array, text: string, offset?: number, length?: number) => number>;
const native = proto.utf8Write!;
proto.utf8Write = function utf8Write(text, offset, length) { return length === undefined && typeof offset === "number" && offset > 0 && offset <= this.length ? native.call(this, text, offset, this.length - offset) : native.call(this, text, offset, length); };
