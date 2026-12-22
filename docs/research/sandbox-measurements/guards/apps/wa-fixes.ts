// Two of the gaps the platform's build closes (ADR 0402 section 12), or the client never dials.
import { Buffer as NodeBuffer } from "node:buffer";
import { generateKeyPair, generateKeyPairSync } from "node:crypto";
import { promisify } from "node:util";
(generateKeyPair as any)[promisify.custom] = (type: string, options?: object) => new Promise((ok, no) => { try { ok(generateKeyPairSync(type as never, (options ?? {}) as never)); } catch (e) { no(e); } });
const write = (NodeBuffer.prototype as any).utf8Write;
(NodeBuffer.prototype as any).utf8Write = function (this: Uint8Array, text: string, offset = 0, length?: number) { return write.call(this, text, offset, length ?? this.length - offset); };
