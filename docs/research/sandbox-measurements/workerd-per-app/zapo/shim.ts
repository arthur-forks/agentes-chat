import { generateKeyPair, generateKeyPairSync } from "node:crypto";
import { promisify } from "node:util";
(generateKeyPair as any)[promisify.custom] = (type: string, options?: object) => new Promise((ok, no) => { try { ok(generateKeyPairSync(type as never, (options ?? {}) as never)); } catch (e) { no(e); } });
